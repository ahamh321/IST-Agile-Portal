using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Roles are the Admin's: added, renamed, archived and deleted, with what each may do (the task
/// workflow included) ticked in the matrix. Only the Admin role is fixed.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class RolesTests(PortalApiFactory api)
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

    private static async Task<string> Refused(Task<HttpResponseMessage> request, HttpStatusCode status = HttpStatusCode.BadRequest) =>
        await (await request).ErrorCode(status);

    private static object NewTask(string projectId, string? assigneeId) => new
    {
        title = "Check the release notes", description = "Read them before Thursday.", type = "bug", priority = "medium",
        projectId, dueDate = (string?)null, dueTime = (string?)null, location = (string?)null, assigneeIds = assigneeId is null ? Array.Empty<string>() : new[] { assigneeId },
        estimateMinutes = (int?)null, followUpOf = (string?)null,
    };

    /// <summary>A new person with the role, who has already chosen their password.</summary>
    private async Task<(string Id, HttpClient Browser)> NewPersonAsync(HttpClient admin, string email, string role)
    {
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return (id, await api.SignedInAs(email));
    }

    private static async Task<JsonElement> DataAsync(HttpClient browser) => await browser.GetFromJsonAsync<JsonElement>("/api/data");

    private static IEnumerable<string?> Members(JsonElement data, string projectId) =>
        data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == projectId)
            .GetProperty("memberIds").EnumerateArray().Select(m => m.GetString());

    [Fact]
    public async Task Only_the_Admin_adds_renames_and_deletes_roles_with_valid_unique_names()
    {
        var admin = await api.SignedInAs(Admin);
        var manager = await api.SignedInAs(Manager);

        Assert.Equal("admin-only", await Refused(manager.PostAsJsonAsync("/api/roles", new { name = "Field Lead", nameAr = "" }), HttpStatusCode.Forbidden));
        Assert.Equal("role-exists", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "ENGINEER", nameAr = "" })));
        Assert.Equal("role-exists", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "Site Engineer", nameAr = "مهندس برمجيات" })));
        Assert.Equal("role-exists", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "software engineer", nameAr = "" })));
        Assert.Equal("role-name-invalid", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "x", nameAr = "" })));
        Assert.Equal("role-name-invalid", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "123", nameAr = "" })));

        var created = await Ok(admin.PostAsJsonAsync("/api/roles", new { name = "Field Lead", nameAr = "قائد ميداني" }));
        Assert.Equal("field-lead", created.GetProperty("id").GetString());
        Assert.True(created.GetProperty("active").GetBoolean());
        Assert.Equal("role-exists", await Refused(admin.PostAsJsonAsync("/api/roles", new { name = "field lead", nameAr = "" })));

        // A new role may do nothing until its boxes are ticked.
        var data = await DataAsync(admin);
        Assert.Contains(data.GetProperty("roles").EnumerateArray(), r => r.GetProperty("id").GetString() == "field-lead");
        Assert.Empty(data.GetProperty("rolePermissions").GetProperty("field-lead").EnumerateArray());

        // The Admin role is fixed.
        Assert.Equal("role-fixed", await Refused(admin.PutAsJsonAsync("/api/roles/admin", new { name = "Boss", nameAr = "", active = true })));
        Assert.Equal("role-fixed", await Refused(admin.DeleteAsync("/api/roles/admin")));

        // The Admin has every permission except doing tasks and trips: it can be on a team, but isn't given tasks.
        var me = (await DataAsync(admin)).GetProperty("users").EnumerateArray().Single(u => u.GetProperty("id").GetString() == "u-admin");
        var mine = me.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()).ToList();
        Assert.Contains("rbac.manage", mine);
        Assert.Contains("tasks.manage", mine);
        Assert.DoesNotContain("tasks.work", mine);
        Assert.DoesNotContain("trips.work", mine);
        var adminTeam = await Ok(admin.PostAsJsonAsync("/api/projects", new
        {
            name = "Admin Team", description = "The Admin on a team.", startDate = DateTime.UtcNow.ToString("yyyy-MM-dd"),
            memberIds = new[] { "u-admin" },
        }));
        Assert.Equal(["u-admin"], Members(await DataAsync(admin), adminTeam.GetProperty("id").GetString()!));
        Assert.Equal("engineer-required", await Refused(admin.PostAsJsonAsync("/api/tasks",
            NewTask(adminTeam.GetProperty("id").GetString()!, "u-admin"))));

        var renamed = await Ok(admin.PutAsJsonAsync("/api/roles/field-lead", new { name = "Field Leader", nameAr = "", active = true }));
        Assert.Equal("Field Leader", renamed.GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync("/api/roles/field-lead")).StatusCode);
        Assert.Equal("role-not-found", await Refused(admin.DeleteAsync("/api/roles/field-lead"), HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task A_new_role_does_tasks_once_its_box_is_ticked_and_any_role_can_be_on_a_team()
    {
        var admin = await api.SignedInAs(Admin);
        var manager = await api.SignedInAs(Manager);
        var qa = (await Ok(admin.PostAsJsonAsync("/api/roles", new { name = "QA Engineer", nameAr = "" }))).GetProperty("id").GetString()!;
        var observer = (await Ok(admin.PostAsJsonAsync("/api/roles", new { name = "Observer", nameAr = "" }))).GetProperty("id").GetString()!;
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, List<string>>
        {
            [qa] = ["tasks.work", "rbac.manage"],
        }));
        var (qaPerson, qaBrowser) = await NewPersonAsync(admin, "qa.person@ist.example", qa);
        var (observerPerson, _) = await NewPersonAsync(admin, "observer.person@ist.example", observer);

        // rbac.manage stays the Admin's; the QA role does tasks.
        var mine = (await DataAsync(qaBrowser)).GetProperty("users").EnumerateArray().Single(u => u.GetProperty("id").GetString() == qaPerson);
        Assert.Equal(["tasks.work"], mine.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));

        // Any role can be on a team, even one that does no work.
        var project = await Ok(manager.PostAsJsonAsync("/api/projects", new
        {
            name = "QA Playground", description = "Where QA tries things.", startDate = DateTime.UtcNow.ToString("yyyy-MM-dd"),
            memberIds = new[] { qaPerson, observerPerson },
        }));
        var projectId = project.GetProperty("id").GetString()!;
        Assert.Contains(observerPerson, Members(await DataAsync(admin), projectId));

        // A Manager approves a task to them by creating it (skipping approval); someone who doesn't do tasks can't have one.
        var task = await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask(projectId, qaPerson)));
        Assert.Equal([qaPerson], task.GetProperty("task").GetProperty("assigneeIds").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal("engineer-required", await Refused(admin.PostAsJsonAsync("/api/tasks", NewTask(projectId, observerPerson))));
        await Ok(qaBrowser.PostAsync($"/api/tasks/{task.GetProperty("task").GetProperty("id").GetString()}/confirm", null));

        // Their role can't create tasks; ticking tasks.create lets it.
        Assert.Equal("create-not-allowed", await Refused(qaBrowser.PostAsJsonAsync("/api/tasks", NewTask(projectId, null)), HttpStatusCode.BadRequest));
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, List<string>> { [qa] = ["tasks.work", "tasks.create"] }));
        var asked = await Ok(qaBrowser.PostAsJsonAsync("/api/tasks", NewTask(projectId, null)));
        Assert.Equal("pending-approval", asked.GetProperty("task").GetProperty("status").GetString());

        // Unticking tasks.work keeps them on their teams; new tasks can't go to them.
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, List<string>> { [qa] = ["tasks.create"] }));
        Assert.Contains(qaPerson, Members(await DataAsync(admin), projectId));
        Assert.Equal("engineer-required", await Refused(manager.PostAsJsonAsync("/api/tasks", NewTask(projectId, qaPerson))));

        // A new role still takes someone off every team (the observer has no history, so it can change).
        var observerNow = (await DataAsync(admin)).GetProperty("users").EnumerateArray().Single(u => u.GetProperty("id").GetString() == observerPerson);
        await Ok(admin.PutAsJsonAsync($"/api/users/{observerPerson}", new
        {
            name = observerNow.GetProperty("name").GetString(), email = observerNow.GetProperty("email").GetString(),
            role = "engineer", active = true, phone = Phone,
        }));
        Assert.DoesNotContain(observerPerson, Members(await DataAsync(admin), projectId));

        // People have both roles: they can't be deleted, only archived; an archived role isn't given anew.
        Assert.Equal("role-in-use", await Refused(admin.DeleteAsync($"/api/roles/{qa}")));
        await Ok(admin.PutAsJsonAsync($"/api/roles/{observer}", new { name = "Observer", nameAr = "", active = false }));
        Assert.Equal("role-invalid", await Refused(admin.PostAsJsonAsync("/api/users",
            new { name = "Late Observer", email = "late.observer@ist.example", role = observer, phone = Phone })));
    }

    [Fact]
    public async Task Only_the_Admin_gives_roles_that_run_things()
    {
        var admin = await api.SignedInAs(Admin);
        var manager = await api.SignedInAs(Manager);
        var lead = (await Ok(admin.PostAsJsonAsync("/api/roles", new { name = "Team Lead", nameAr = "" }))).GetProperty("id").GetString()!;
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, List<string>> { [lead] = ["tasks.manage"] }));

        Assert.Equal("managers-admin-only", await Refused(manager.PostAsJsonAsync("/api/users",
            new { name = "New Lead", email = "new.lead@ist.example", role = lead, phone = Phone }), HttpStatusCode.Forbidden));
        Assert.Equal("managers-admin-only", await Refused(manager.PostAsJsonAsync("/api/users",
            new { name = "New Manager", email = "new.manager@ist.example", role = "manager", phone = Phone }), HttpStatusCode.Forbidden));
        // Roles that only do work are the Managers' to give.
        await Ok(manager.PostAsJsonAsync("/api/users", new { name = "New Worker", email = "new.worker@ist.example", role = "engineer", phone = Phone }));

        // The Team Lead approves tasks, like a Manager.
        var (_, leadBrowser) = await NewPersonAsync(admin, "team.lead@ist.example", lead);
        var (_, techSupport) = await NewPersonAsync(admin, "lead.requester@ist.example", "tech-support");
        var pending = await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-fleet-egyco", null)));
        var id = pending.GetProperty("task").GetProperty("id").GetString();
        var seen = (await DataAsync(leadBrowser)).GetProperty("tasks").EnumerateArray().Any(t => t.GetProperty("id").GetString() == id);
        Assert.True(seen);
        var rejected = await Ok(leadBrowser.PostAsJsonAsync($"/api/tasks/{id}/reject", new { reason = "Not this week" }));
        Assert.Equal("rejected", rejected.GetProperty("task").GetProperty("status").GetString());
    }
}
