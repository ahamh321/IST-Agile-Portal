using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Several Admins: any Admin makes others (Managers can't), every Admin has the Admin role's powers,
/// only Admins manage Admin accounts, nobody changes their own role, and the original Admin account
/// (u-admin) always stays an active Admin. Each test uses people of its own (the database is shared).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class AdminsTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Manager = "islam.tarek@ist.example";
    private const string Phone = "+20 100 000 0000";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> request, HttpStatusCode status) =>
        await (await request).ErrorCode(status);

    /// <summary>A new person with the role (added by the original Admin), who has chosen their password.</summary>
    private async Task<(string Id, string Email)> NewPersonAsync(string email, string role)
    {
        var admin = await api.SignedInAs(Admin);
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return (id, email);
    }

    private static object Person(string email, string role, bool active = true, string? name = null) =>
        new { name = name ?? "Person " + email.Split('@')[0], email, role, active };

    private static object NewTask(string projectId, string assigneeId) => new
    {
        title = "Printer report is blank",
        description = "The weekly report prints an empty page.",
        type = "bug",
        priority = "medium",
        projectId,
        dueDate = (string?)null,
        dueTime = (string?)null,
        location = (string?)null,
        assigneeIds = new[] { assigneeId },
        estimateMinutes = (int?)null,
        followUpOf = (string?)null,
    };

    [Fact]
    public async Task An_Admin_makes_someone_an_Admin_who_then_has_every_Admin_power()
    {
        var (id, email) = await NewPersonAsync("admins.promoted@ist.example", "manager");
        var admin = await api.SignedInAs(Admin);
        var promoted = await Ok(admin.PutAsJsonAsync($"/api/users/{id}", Person(email, "admin")));
        Assert.Equal("admin", promoted.GetProperty("role").GetString());
        var permissions = promoted.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ToList();
        Assert.Contains("rbac.manage", permissions);
        Assert.DoesNotContain("tasks.work", permissions);

        var newAdmin = await api.SignedInAs(email);
        // Roles, the matrix and individual permissions.
        var role = (await Ok(newAdmin.PostAsJsonAsync("/api/roles", new { name = "Admins Test Auditor", nameAr = "" }))).GetProperty("id").GetString()!;
        await Ok(newAdmin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, List<string>> { [role] = ["calendar.view"] }));
        var (workerId, _) = await NewPersonAsync("admins.worker@ist.example", "engineer");
        var access = await Ok(newAdmin.PutAsJsonAsync($"/api/users/{workerId}/access", new { permission = "sprints.manage", state = "allow", reason = (string?)null }));
        Assert.Contains("sprints.manage", access.GetProperty("user").GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));

        // Giving a task to someone outside the project's team: an Admin may, a Manager may not.
        var (outsiderId, _) = await NewPersonAsync("admins.outsider@ist.example", "engineer");
        var manager = await api.SignedInAs(Manager);
        Assert.Equal("assignee-not-on-team", await Refused(manager.PostAsJsonAsync("/api/tasks", NewTask("p-yard-egyco", outsiderId)), HttpStatusCode.BadRequest));
        var created = await Ok(newAdmin.PostAsJsonAsync("/api/tasks", NewTask("p-yard-egyco", outsiderId)));
        Assert.Equal("assigned", created.GetProperty("task").GetProperty("status").GetString());

        // The new Admin can make another Admin too; the database takes several.
        var (thirdId, thirdEmail) = await NewPersonAsync("admins.third@ist.example", "tech-support");
        await Ok(newAdmin.PutAsJsonAsync($"/api/users/{thirdId}", Person(thirdEmail, "admin")));
        var admins = (int)(await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM dbo.Users WHERE RoleCode = 'admin'"))!;
        Assert.True(admins >= 3, $"{admins} Admins");
    }

    [Fact]
    public async Task Managers_cannot_give_the_Admin_role_or_touch_Admin_accounts()
    {
        var (engineerId, engineerEmail) = await NewPersonAsync("admins.not.promoted@ist.example", "engineer");
        var (adminId, adminEmail) = await NewPersonAsync("admins.kept@ist.example", "admin");
        var manager = await api.SignedInAs(Manager);

        Assert.Equal("role-not-allowed", await Refused(manager.PostAsJsonAsync("/api/users",
            new { name = "Would Be Admin", email = "admins.would.be@ist.example", role = "admin", phone = Phone }), HttpStatusCode.BadRequest));
        Assert.Equal("role-not-allowed", await Refused(manager.PutAsJsonAsync($"/api/users/{engineerId}", Person(engineerEmail, "admin")), HttpStatusCode.BadRequest));
        Assert.Equal("admin-account", await Refused(manager.PutAsJsonAsync($"/api/users/{adminId}", Person(adminEmail, "admin", name: "Taken")), HttpStatusCode.Forbidden));
        Assert.Equal("admin-account", await Refused(manager.DeleteAsync($"/api/users/{adminId}"), HttpStatusCode.Forbidden));
        Assert.Equal("admin-account", await Refused(manager.PostAsync($"/api/users/{adminId}/reset-password", null), HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task An_Admin_demotes_deactivates_resets_and_deletes_other_Admins_but_never_changes_their_own_role()
    {
        var (oneId, oneEmail) = await NewPersonAsync("admins.one@ist.example", "admin");
        var (twoId, twoEmail) = await NewPersonAsync("admins.two@ist.example", "admin");
        var (threeId, threeEmail) = await NewPersonAsync("admins.three@ist.example", "admin");
        var (fourId, _) = await NewPersonAsync("admins.four@ist.example", "admin");
        var one = await api.SignedInAs(oneEmail);

        Assert.Equal("own-account", await Refused(one.PutAsJsonAsync($"/api/users/{oneId}", Person(oneEmail, "manager")), HttpStatusCode.Forbidden));
        Assert.Equal("own-account", await Refused(one.PutAsJsonAsync($"/api/users/{oneId}", Person(oneEmail, "admin", active: false)), HttpStatusCode.Forbidden));
        Assert.Equal("own-account", await Refused(one.DeleteAsync($"/api/users/{oneId}"), HttpStatusCode.Forbidden));

        var reset = await Ok(one.PostAsync($"/api/users/{twoId}/reset-password", null));
        Assert.False(string.IsNullOrEmpty(reset.GetProperty("password").GetString()));
        var demoted = await Ok(one.PutAsJsonAsync($"/api/users/{twoId}", Person(twoEmail, "manager")));
        Assert.Equal("manager", demoted.GetProperty("role").GetString());
        var deactivated = await Ok(one.PutAsJsonAsync($"/api/users/{threeId}", Person(threeEmail, "admin", active: false)));
        Assert.False(deactivated.GetProperty("active").GetBoolean());
        await Ok(one.DeleteAsync($"/api/users/{fourId}"));
        Assert.Equal(0, (int)(await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM dbo.Users WHERE Id = '{fourId}'"))!);
    }

    [Fact]
    public async Task The_original_Admin_account_stays_an_active_Admin_even_for_another_Admin()
    {
        var (_, email) = await NewPersonAsync("admins.other@ist.example", "admin");
        var other = await api.SignedInAs(email);
        var original = Person(Admin, "admin", name: "Admin");

        Assert.Equal("original-admin-fixed", await Refused(other.PutAsJsonAsync("/api/users/u-admin", Person(Admin, "manager", name: "Admin")), HttpStatusCode.Forbidden));
        Assert.Equal("original-admin-fixed", await Refused(other.PutAsJsonAsync("/api/users/u-admin", Person(Admin, "admin", active: false, name: "Admin")), HttpStatusCode.Forbidden));
        Assert.Equal("original-admin-fixed", await Refused(other.DeleteAsync("/api/users/u-admin"), HttpStatusCode.Forbidden));
        // Otherwise it's an Admin account like the others.
        var kept = await Ok(other.PutAsJsonAsync("/api/users/u-admin", original));
        Assert.Equal("admin", kept.GetProperty("role").GetString());
        Assert.True(kept.GetProperty("active").GetBoolean());
    }

    [Fact]
    public async Task Nobody_sets_individual_permissions_on_an_Admin()
    {
        var (id, _) = await NewPersonAsync("admins.fixed@ist.example", "admin");
        var admin = await api.SignedInAs(Admin);

        Assert.Equal("override-not-allowed", await Refused(admin.PutAsJsonAsync($"/api/users/{id}/access",
            new { permission = "calendar.view", state = "deny", reason = (string?)null }), HttpStatusCode.Forbidden));
        Assert.Equal("override-not-allowed", await Refused(admin.PostAsJsonAsync($"/api/users/{id}/access/reset",
            new { reason = (string?)null }), HttpStatusCode.Forbidden));

        // A setting stored before someone became an Admin doesn't apply to them.
        await PortalApiFactory.ScalarAsync(
            $"INSERT dbo.UserPermissionOverrides (UserId, PermissionCode, Effect, GrantedById, CreatedAt, UpdatedAt) VALUES ('{id}', 'calendar.view', 'deny', 'u-admin', SYSUTCDATETIME(), SYSUTCDATETIME())");
        var access = await Ok(admin.GetAsync($"/api/users/{id}/access"));
        Assert.Contains("calendar.view", access.GetProperty("user").GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));
    }
}
