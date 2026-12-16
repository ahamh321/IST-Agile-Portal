using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Individual permissions: the Admin's exceptions to a person's role ("allow" or "deny"; "inherit"
/// removes the setting). Deny wins over allow, and both over the role; the matrix never touches
/// them; every change is logged; and they apply from the person's next request.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PermissionOverrideTests(PortalApiFactory api)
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

    /// <summary>A new person with the role, who has already chosen their password, signed in.</summary>
    private async Task<(string Id, HttpClient Browser)> NewPersonAsync(HttpClient admin, string email, string role)
    {
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return (id, await api.SignedInAs(email));
    }

    private static Task<JsonElement> SetAsync(HttpClient admin, string userId, string permission, string state, string? reason = null) =>
        Ok(admin.PutAsJsonAsync($"/api/users/{userId}/access", new { permission, state, reason }));

    private static Task<HttpResponseMessage> TrySetAsync(HttpClient browser, string userId, string permission, string state, string? reason = null) =>
        browser.PutAsJsonAsync($"/api/users/{userId}/access", new { permission, state, reason });

    private static List<string?> Strings(JsonElement list) => list.EnumerateArray().Select(p => p.GetString()).ToList();

    private static List<string?> Effective(JsonElement access) => Strings(access.GetProperty("user").GetProperty("permissions"));

    /// <summary>What someone's own /api/data says they may do (read fresh: a new request).</summary>
    private static async Task<List<string?>> OwnPermissionsAsync(HttpClient browser, string userId)
    {
        var data = await browser.GetFromJsonAsync<JsonElement>("/api/data");
        return Strings(data.GetProperty("users").EnumerateArray().Single(u => u.GetProperty("id").GetString() == userId).GetProperty("permissions"));
    }

    private static object Sprint(string name) =>
        new { name, goal = "", startDate = "2027-02-01", endDate = "2027-02-14", status = "planned" };

    [Fact]
    public async Task Allow_grants_deny_removes_inherit_restores_and_it_applies_on_the_next_request()
    {
        var admin = await api.SignedInAs(Admin);
        var (aId, a) = await NewPersonAsync(admin, "override.a@ist.example", "engineer");
        var (bId, b) = await NewPersonAsync(admin, "override.b@ist.example", "engineer");

        // At first a person has exactly their role's permissions.
        var access = await Ok(admin.GetAsync($"/api/users/{aId}/access"));
        var engineer = Strings(access.GetProperty("roleDefaults"));
        Assert.Equal(engineer, Effective(access));
        Assert.Empty(access.GetProperty("overrides").EnumerateArray());
        Assert.Empty(access.GetProperty("audit").EnumerateArray());
        Assert.DoesNotContain("sprints.manage", engineer);
        Assert.Contains("meetings.schedule", engineer);
        Assert.False(access.GetProperty("user").GetProperty("hasOverrides").GetBoolean());

        // Engineers can't plan sprints: ALLOW gives it to A, in the session A already has.
        Assert.Equal("admin-only", await Refused(a.PostAsJsonAsync("/api/sprints", Sprint("Override sprint A1")), HttpStatusCode.Forbidden));
        access = await SetAsync(admin, aId, "sprints.manage", "allow", "Plans the release sprints");
        Assert.Contains("sprints.manage", Effective(access));
        Assert.True(access.GetProperty("user").GetProperty("hasOverrides").GetBoolean());
        var setting = access.GetProperty("overrides").EnumerateArray().Single();
        Assert.Equal("sprints.manage", setting.GetProperty("permission").GetString());
        Assert.Equal("allow", setting.GetProperty("effect").GetString());
        Assert.Equal("u-admin", setting.GetProperty("grantedById").GetString());
        Assert.Equal("Plans the release sprints", setting.GetProperty("reason").GetString());
        await Ok(a.PostAsJsonAsync("/api/sprints", Sprint("Override sprint A2")));
        Assert.Contains("sprints.manage", await OwnPermissionsAsync(a, aId));

        // Same role, different person: B is untouched.
        Assert.Equal("admin-only", await Refused(b.PostAsJsonAsync("/api/sprints", Sprint("Override sprint B1")), HttpStatusCode.Forbidden));
        Assert.Equal(engineer, await OwnPermissionsAsync(b, bId));

        // Who has individual permissions is for the people who manage people or roles only (and B,
        // on no team with A, doesn't see A at all: DataScope).
        var asB = await b.GetFromJsonAsync<JsonElement>("/api/data");
        Assert.DoesNotContain(asB.GetProperty("users").EnumerateArray(),
            u => u.GetProperty("id").GetString() == aId && u.GetProperty("hasOverrides").GetBoolean());
        var asManager = await (await api.SignedInAs(Manager)).GetFromJsonAsync<JsonElement>("/api/data");
        Assert.True(asManager.GetProperty("users").EnumerateArray().Single(u => u.GetProperty("id").GetString() == aId).GetProperty("hasOverrides").GetBoolean());

        // DENY takes away what the role gives; it wins over the role.
        // (An empty meeting is refused for what's missing, not for the permission.)
        Assert.NotEqual("meeting-not-allowed", await (await a.PostAsJsonAsync("/api/meetings", new { title = "" })).ErrorCode(HttpStatusCode.BadRequest));
        access = await SetAsync(admin, aId, "meetings.schedule", "deny");
        Assert.DoesNotContain("meetings.schedule", Effective(access));
        Assert.Equal("meeting-not-allowed", await Refused(a.PostAsJsonAsync("/api/meetings", new { title = "Standup" }), HttpStatusCode.BadRequest));
        Assert.DoesNotContain("meetings.schedule", await OwnPermissionsAsync(a, aId));
        Assert.Contains("meetings.schedule", await OwnPermissionsAsync(b, bId));

        // ALLOW → DENY on the same permission: one row, now a deny, refused at once.
        access = await SetAsync(admin, aId, "sprints.manage", "deny", "Not this quarter");
        Assert.Equal(2, access.GetProperty("overrides").GetArrayLength());
        Assert.Equal("admin-only", await Refused(a.PostAsJsonAsync("/api/sprints", Sprint("Override sprint A3")), HttpStatusCode.Forbidden));

        // INHERIT removes the setting: the role decides again.
        access = await SetAsync(admin, aId, "meetings.schedule", "inherit");
        Assert.Contains("meetings.schedule", Effective(access));
        access = await SetAsync(admin, aId, "sprints.manage", "inherit");
        Assert.Equal(engineer, Effective(access));
        Assert.Empty(access.GetProperty("overrides").EnumerateArray());
        Assert.False(access.GetProperty("user").GetProperty("hasOverrides").GetBoolean());

        // Setting what's already there changes nothing and logs nothing.
        access = await SetAsync(admin, aId, "sprints.manage", "inherit");

        // Every change is logged, newest first: previous and new state, who, why.
        var audit = access.GetProperty("audit").EnumerateArray().ToList();
        Assert.Equal(5, audit.Count);
        Assert.Equal(["inherit", "inherit", "deny", "deny", "allow"], audit.Select(e => e.GetProperty("newState").GetString()));
        Assert.Equal(["deny", "deny", "allow", "inherit", "inherit"], audit.Select(e => e.GetProperty("previousState").GetString()));
        Assert.All(audit, e => Assert.Equal("u-admin", e.GetProperty("changedById").GetString()));
        Assert.All(audit, e => Assert.Equal(aId, e.GetProperty("userId").GetString()));
        Assert.Equal("Not this quarter", audit[2].GetProperty("reason").GetString());
        Assert.Equal("Plans the release sprints", audit[4].GetProperty("reason").GetString());
        Assert.Equal(JsonValueKind.Null, audit[3].GetProperty("reason").ValueKind);
        Assert.Equal(5, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM dbo.PermissionAuditLog WHERE TargetUserId = '{aId}'"));

        // Someone with a permission history isn't deleted (it's history): they're deactivated instead.
        Assert.Equal("user-in-use", await Refused(admin.DeleteAsync($"/api/users/{aId}")));
    }

    [Fact]
    public async Task Changing_a_roles_permissions_keeps_individual_settings()
    {
        var admin = await api.SignedInAs(Admin);
        var role = await Ok(admin.PostAsJsonAsync("/api/roles", new { name = "Override Lab", nameAr = "" }));
        var roleId = role.GetProperty("id").GetString()!;
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, string[]>
        {
            [roleId] = ["calendar.view", "tasks.work"],
        }));
        var (cId, c) = await NewPersonAsync(admin, "override.c@ist.example", roleId);

        await SetAsync(admin, cId, "sops.view", "deny");
        await SetAsync(admin, cId, "calendar.view", "allow");
        await SetAsync(admin, cId, "tasks.work", "allow");

        // The role gains sops.view and loses calendar.view and tasks.work.
        await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, string[]>
        {
            [roleId] = ["sops.view"],
        }));
        var mine = await OwnPermissionsAsync(c, cId);
        Assert.DoesNotContain("sops.view", mine);
        Assert.Contains("calendar.view", mine);
        Assert.Contains("tasks.work", mine);
        Assert.Equal(3, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM dbo.UserPermissionOverrides WHERE UserId = '{cId}'"));

        // The role's change didn't write to the individual history.
        var access = await Ok(admin.GetAsync($"/api/users/{cId}/access"));
        Assert.Equal(["sops.view"], Strings(access.GetProperty("roleDefaults")));
        Assert.Equal(3, access.GetProperty("audit").GetArrayLength());
    }

    [Fact]
    public async Task People_who_no_longer_do_tasks_stay_on_their_teams_but_are_not_given_tasks()
    {
        var admin = await api.SignedInAs(Admin);
        var (dId, _) = await NewPersonAsync(admin, "override.d@ist.example", "engineer");
        var (eId, _) = await NewPersonAsync(admin, "override.e@ist.example", "engineer");
        var project = await Ok(admin.PostAsJsonAsync("/api/projects", new
        {
            name = "OverrideTeams", description = "Team rules.", startDate = "2026-01-01", memberIds = new[] { dId, eId },
        }));
        var projectId = project.GetProperty("id").GetString()!;
        async Task<List<string?>> TeamAsync() =>
            Strings((await admin.GetFromJsonAsync<JsonElement>("/api/data")).GetProperty("projects").EnumerateArray()
                .Single(p => p.GetProperty("id").GetString() == projectId).GetProperty("memberIds"));

        // Teams take any role: denying tasks.work to an engineer keeps them on their teams...
        await SetAsync(admin, dId, "tasks.work", "deny");
        Assert.Equivalent(new[] { dId, eId }, await TeamAsync());
        // ...but tasks no longer go to them.
        Assert.Equal("engineer-required", await Refused(admin.PostAsJsonAsync("/api/tasks", new
        {
            title = "Check the release notes", description = "Read them before Thursday.", type = "bug", priority = "medium",
            projectId, dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
            assigneeIds = new[] { dId }, estimateMinutes = (int?)null, followUpOf = (string?)null,
        })));
        // Resetting their permissions keeps them too.
        await Ok(admin.PostAsJsonAsync($"/api/users/{dId}/access/reset", new { reason = (string?)null }));
        Assert.Equivalent(new[] { dId, eId }, await TeamAsync());
    }

    [Fact]
    public async Task Only_the_Admin_sets_them_never_on_their_own_account_a_locked_permission_or_unknown_ones()
    {
        var admin = await api.SignedInAs(Admin);
        var manager = await api.SignedInAs(Manager);
        var (fId, f) = await NewPersonAsync(admin, "override.f@ist.example", "engineer");

        // Managers manage master data, but individual permissions are the Admin's (rbac.manage).
        Assert.Equal("admin-only", await Refused(manager.GetAsync($"/api/users/{fId}/access"), HttpStatusCode.Forbidden));
        Assert.Equal("admin-only", await Refused(TrySetAsync(manager, fId, "sprints.manage", "allow"), HttpStatusCode.Forbidden));
        Assert.Equal("admin-only", await Refused(manager.PostAsJsonAsync($"/api/users/{fId}/access/reset", new { reason = (string?)null }), HttpStatusCode.Forbidden));
        Assert.Equal("admin-only", await Refused(TrySetAsync(f, fId, "sprints.manage", "allow"), HttpStatusCode.Forbidden));

        // Nobody changes their own; the Admin account is fixed.
        Assert.Equal("own-account", await Refused(TrySetAsync(admin, "u-admin", "sprints.manage", "deny"), HttpStatusCode.Forbidden));
        // Locked permissions (rbac.manage is the Admin's alone) can't be given to anyone.
        Assert.Equal("override-not-allowed", await Refused(TrySetAsync(admin, fId, "rbac.manage", "allow"), HttpStatusCode.Forbidden));
        Assert.Equal("override-not-allowed", await Refused(TrySetAsync(admin, "u-islam", "rbac.manage", "allow"), HttpStatusCode.Forbidden));
        // Unknown permission, state or person; a reason too long.
        Assert.Equal("permission-invalid", await Refused(TrySetAsync(admin, fId, "tasks.everything", "allow")));
        Assert.Equal("permission-invalid", await Refused(TrySetAsync(admin, fId, "", "allow")));
        Assert.Equal("bad-request", await Refused(TrySetAsync(admin, fId, "sprints.manage", "maybe")));
        Assert.Equal("user-not-found", await Refused(TrySetAsync(admin, "u-nobody", "sprints.manage", "allow"), HttpStatusCode.NotFound));
        Assert.Equal("user-not-found", await Refused(admin.GetAsync("/api/users/u-nobody/access"), HttpStatusCode.NotFound));
        Assert.Equal("text-too-long", await Refused(TrySetAsync(admin, fId, "sprints.manage", "allow", new string('x', 301))));
        Assert.Equal(0, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM dbo.PermissionAuditLog WHERE TargetUserId = '{fId}'"));

        // Even a row written straight into the table can't touch the Admin or a locked permission.
        await PortalApiFactory.ScalarAsync(
            "INSERT INTO dbo.UserPermissionOverrides (UserId, PermissionCode, Effect, GrantedById, CreatedAt, UpdatedAt) VALUES " +
            "('u-admin', 'dashboard.view', 'deny', 'u-admin', SYSUTCDATETIME(), SYSUTCDATETIME()), " +
            $"('{fId}', 'rbac.manage', 'allow', 'u-admin', SYSUTCDATETIME(), SYSUTCDATETIME())");
        try
        {
            Assert.Contains("dashboard.view", await OwnPermissionsAsync(admin, "u-admin"));
            Assert.DoesNotContain("rbac.manage", await OwnPermissionsAsync(f, fId));
            Assert.Equal("admin-only", await Refused(f.PostAsJsonAsync("/api/roles", new { name = "Sneaky", nameAr = "" }), HttpStatusCode.Forbidden));
        }
        finally
        {
            await PortalApiFactory.ScalarAsync(
                $"DELETE FROM dbo.UserPermissionOverrides WHERE UserId IN ('u-admin', '{fId}')");
        }
    }

    [Fact]
    public async Task Reset_removes_every_setting_and_logs_each()
    {
        var admin = await api.SignedInAs(Admin);
        var (gId, g) = await NewPersonAsync(admin, "override.g@ist.example", "engineer");
        await SetAsync(admin, gId, "sprints.manage", "allow");
        await SetAsync(admin, gId, "calendar.view", "deny");

        var access = await Ok(admin.PostAsJsonAsync($"/api/users/{gId}/access/reset", new { reason = "Back to normal" }));
        Assert.Empty(access.GetProperty("overrides").EnumerateArray());
        Assert.Equal(Strings(access.GetProperty("roleDefaults")), Effective(access));
        var audit = access.GetProperty("audit").EnumerateArray().ToList();
        Assert.Equal(4, audit.Count);
        Assert.All(audit.Take(2), e =>
        {
            Assert.Equal("inherit", e.GetProperty("newState").GetString());
            Assert.Equal("Back to normal", e.GetProperty("reason").GetString());
        });
        Assert.Equal("admin-only", await Refused(g.PostAsJsonAsync("/api/sprints", Sprint("Override sprint G1")), HttpStatusCode.Forbidden));

        // Nothing to reset: nothing logged.
        access = await Ok(admin.PostAsJsonAsync($"/api/users/{gId}/access/reset", new { reason = (string?)null }));
        Assert.Equal(4, access.GetProperty("audit").GetArrayLength());
    }

    /// <summary>
    /// The acceptance scenario: two Managers whose role can't approve SOPs. The Admin allows one of
    /// them: they approve, the other is refused; back to inherit (or deny), refused again.
    /// </summary>
    [Fact]
    public async Task One_Manager_allowed_to_approve_SOPs_approves_and_the_other_is_refused()
    {
        var admin = await api.SignedInAs(Admin);
        var before = (await admin.GetFromJsonAsync<JsonElement>("/api/data")).GetProperty("rolePermissions").GetProperty("manager");
        var managerDefaults = Strings(before).Select(p => p!).ToArray();
        Assert.Contains("sops.approve", managerDefaults);
        try
        {
            await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, string[]>
            {
                ["manager"] = managerDefaults.Where(p => p != "sops.approve").ToArray(),
            }));
            var (aId, a) = await NewPersonAsync(admin, "approver.a@ist.example", "manager");
            var (_, b) = await NewPersonAsync(admin, "approver.b@ist.example", "manager");

            async Task<string> PendingSopAsync(string title)
            {
                var sop = await Ok(admin.PostAsJsonAsync("/api/sops", new
                {
                    title, description = "How we do it.", projectId = (string?)null,
                    steps = new object[] { new { title = "Step", description = "", note = "", completed = false } },
                    status = "pending-approval", revisionSummary = "",
                }));
                return sop.GetProperty("id").GetString()!;
            }

            var first = await PendingSopAsync("Override SOP 1");
            Assert.Equal("sop-not-allowed", await Refused(a.PostAsync($"/api/sops/{first}/approve", null)));

            await SetAsync(admin, aId, "sops.approve", "allow", "Owns the SOP library");
            var approved = await Ok(a.PostAsync($"/api/sops/{first}/approve", null));
            Assert.Equal("approved", approved.GetProperty("status").GetString());

            var second = await PendingSopAsync("Override SOP 2");
            Assert.Equal("sop-not-allowed", await Refused(b.PostAsync($"/api/sops/{second}/approve", null)));

            await SetAsync(admin, aId, "sops.approve", "inherit");
            Assert.Equal("sop-not-allowed", await Refused(a.PostAsync($"/api/sops/{second}/approve", null)));

            // With the role allowing it again, a DENY still refuses them.
            await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, string[]> { ["manager"] = managerDefaults }));
            await SetAsync(admin, aId, "sops.approve", "deny");
            Assert.Equal("sop-not-allowed", await Refused(a.PostAsync($"/api/sops/{second}/approve", null)));
            await Ok(b.PostAsync($"/api/sops/{second}/approve", null));
        }
        finally
        {
            await Ok(admin.PutAsJsonAsync("/api/role-permissions", new Dictionary<string, string[]> { ["manager"] = managerDefaults }));
        }
    }
}
