using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

[Collection(ApiCollection.Name)]
public sealed class MasterDataTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Manager = "islam.tarek@ist.example";
    private const string Engineer = "karim.ehab@ist.example";

    [Fact]
    public async Task LoadAll_returns_the_starting_data_in_the_frontends_shape()
    {
        var browser = await api.SignedInAs(Manager);

        var data = await browser.GetFromJsonAsync<JsonElement>("/api/data");

        Assert.True(data.GetProperty("users").GetArrayLength() >= 8);
        Assert.True(data.GetProperty("projects").GetArrayLength() >= 12);
        var fleet = data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == "p-fleet-eagle-trans");
        Assert.Equal("pr-fleet", fleet.GetProperty("productId").GetString());
        Assert.Equal(["pr-fleet", "pr-forwarding", "pr-yard"], fleet.GetProperty("systemIds").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal("Go-Live Preparation", fleet.GetProperty("phase").GetString());
        var settings = data.GetProperty("settings");
        Assert.Equal("medium", settings.GetProperty("defaultPriorityId").GetString());
        Assert.Equal("09:00", settings.GetProperty("workSchedule").GetProperty("start").GetString());
        Assert.Equal([0, 1, 2, 3, 4], settings.GetProperty("workSchedule").GetProperty("days").EnumerateArray().Select(x => x.GetInt32()));
        var levels = data.GetProperty("priorities").EnumerateArray().Select(p => p.GetProperty("level").GetInt32()).ToList();
        Assert.Equal(levels.OrderDescending(), levels); // most urgent first
        Assert.Contains("rbac.manage", data.GetProperty("rolePermissions").GetProperty("admin").EnumerateArray().Select(x => x.GetString()));
        Assert.DoesNotContain("rbac.manage", data.GetProperty("rolePermissions").GetProperty("manager").EnumerateArray().Select(x => x.GetString()));
    }

    [Fact]
    public async Task An_engineer_cannot_change_master_data()
    {
        var browser = await api.SignedInAs(Engineer);

        var response = await browser.PostAsJsonAsync("/api/products", new { name = "Warehouse" });

        Assert.Equal("admin-only", await response.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task Names_are_unique_ignoring_case()
    {
        var browser = await api.SignedInAs(Manager);

        var response = await browser.PostAsJsonAsync("/api/products", new { name = "  fleet " });

        Assert.Equal("product-exists", await response.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Only_Admins_add_Managers_and_Admins()
    {
        var manager = await api.SignedInAs(Manager);
        var admin = await api.SignedInAs(Admin);

        var refused = await manager.PostAsJsonAsync("/api/users", new { name = "New Boss", email = "boss@ist.example", role = "manager", phone = "+20 100 000 0000" });
        var noAdminFromManager = await manager.PostAsJsonAsync("/api/users", new { name = "Second", email = "second@ist.example", role = "admin", phone = "+20 100 000 0000" });
        var created = await admin.PostAsJsonAsync("/api/users", new { name = "New Boss", email = "Boss@IST.example", role = "manager", phone = "+20 100 000 0000" });

        Assert.Equal("managers-admin-only", await refused.ErrorCode(HttpStatusCode.Forbidden));
        Assert.Equal("role-not-allowed", await noAdminFromManager.ErrorCode(HttpStatusCode.BadRequest));
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var user = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("boss@ist.example", user.GetProperty("email").GetString());
        Assert.True(user.GetProperty("mustChangePassword").GetBoolean());
        var taken = await admin.PostAsJsonAsync("/api/users", new { name = "Copy", email = "boss@ist.example", role = "engineer", phone = "+20 100 000 0000" });
        Assert.Equal("email-taken", await taken.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_persons_job_title_is_free_text_kept_until_changed()
    {
        var manager = await api.SignedInAs(Manager);
        var created = await manager.PostAsJsonAsync("/api/users",
            new { name = "Nour Titled", email = "nour.titled@ist.example", role = "engineer", jobTitle = "  AI Engineer  ", phone = "+20 100 000 0000" });
        var person = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(created.IsSuccessStatusCode, person.ToString());
        var id = person.GetProperty("id").GetString();
        Assert.Equal("AI Engineer", person.GetProperty("jobTitle").GetString());

        async Task<JsonElement> Update(object body)
        {
            var response = await manager.PutAsJsonAsync($"/api/users/{id}", body);
            var json = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(response.IsSuccessStatusCode, json.ToString());
            return json;
        }

        // Typed by hand, in any language.
        Assert.Equal("مهندس ذكاء اصطناعي", (await Update(new { name = "Nour Titled", email = "nour.titled@ist.example", role = "engineer", active = true, jobTitle = "مهندس ذكاء اصطناعي" })).GetProperty("jobTitle").GetString());
        // Left out: kept.
        Assert.Equal("مهندس ذكاء اصطناعي", (await Update(new { name = "Nour T.", email = "nour.titled@ist.example", role = "engineer", active = true })).GetProperty("jobTitle").GetString());
        // Null or empty: cleared.
        Assert.Equal(JsonValueKind.Null, (await Update(new { name = "Nour T.", email = "nour.titled@ist.example", role = "engineer", active = true, jobTitle = (string?)null })).GetProperty("jobTitle").ValueKind);

        // Not a title: too long, too short, or without a single letter.
        foreach (var bad in new[] { new string('x', 81), "x", "123", "???" })
        {
            var refused = await manager.PutAsJsonAsync($"/api/users/{id}",
                new { name = "Nour T.", email = "nour.titled@ist.example", role = "engineer", active = true, jobTitle = bad });
            Assert.Equal("job-title-invalid", await refused.ErrorCode(HttpStatusCode.BadRequest));
        }
    }

    [Fact]
    public async Task Only_Admins_edit_Admin_accounts()
    {
        var manager = await api.SignedInAs(Manager);

        var response = await manager.PutAsJsonAsync("/api/users/u-admin",
            new { name = "Taken over", email = "admin@ist.example", role = "admin", active = true });

        Assert.Equal("admin-account", await response.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task A_projects_team_takes_anyone_active_but_its_tasks_go_only_to_people_who_do_them()
    {
        var browser = await api.SignedInAs(Manager);
        var project = "/api/projects/p-tokyo-marine";

        // Any role can be on a team: a Manager too. Unknown people can't.
        var withManager = await browser.PutAsJsonAsync(project, new { name = "TokyoMarine", memberIds = new[] { "u-karim", "u-elgabry", "u-islam" }, active = true });
        var withNobody = await browser.PutAsJsonAsync(project, new { name = "TokyoMarine", memberIds = new[] { "u-nobody" }, active = true });
        Assert.Equal(HttpStatusCode.OK, withManager.StatusCode);
        Assert.Contains("u-islam", (await withManager.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("memberIds").EnumerateArray().Select(x => x.GetString()));
        Assert.Equal("member-invalid", await withNobody.ErrorCode(HttpStatusCode.BadRequest));
        // On the team, but a Manager doesn't do tasks: the task can't go to them.
        var toManager = await browser.PostAsJsonAsync("/api/tasks", new
        {
            title = "Check the release notes", description = "Read them before Thursday.", type = "bug", priority = "medium",
            projectId = "p-tokyo-marine", dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
            assigneeIds = new[] { "u-islam" }, estimateMinutes = (int?)null, followUpOf = (string?)null,
        });
        Assert.Equal("engineer-required", await toManager.ErrorCode(HttpStatusCode.BadRequest));

        var team = await browser.PutAsJsonAsync(project, new { name = "TokyoMarine", memberIds = new[] { "u-karim", "u-elgabry", "u-blal" }, active = true });
        Assert.Equal(HttpStatusCode.OK, team.StatusCode);
        var saved = await team.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["u-blal", "u-elgabry", "u-karim"], saved.GetProperty("memberIds").EnumerateArray().Select(x => x.GetString()));
        // Fields left out are kept: the product and systems are still there.
        Assert.NotEqual(JsonValueKind.Null, saved.GetProperty("productId").ValueKind);
        Assert.True(saved.GetProperty("systemIds").GetArrayLength() > 0);
        var engineer = await api.SignedInAs("ahmed.elgabry@ist.example");
        var data = await engineer.GetFromJsonAsync<JsonElement>("/api/data");
        var seen = data.GetProperty("projects").EnumerateArray().Single(x => x.GetProperty("id").GetString() == "p-tokyo-marine");
        Assert.Contains("u-elgabry", seen.GetProperty("memberIds").EnumerateArray().Select(x => x.GetString()));
    }

    [Fact]
    public async Task Deactivating_someone_signs_them_out_and_takes_them_off_every_team()
    {
        var admin = await api.SignedInAs(Admin);
        var created = await admin.PostAsJsonAsync("/api/users", new { name = "Temp Engineer", email = "temp.engineer@ist.example", role = "engineer", phone = "+20 100 000 0000" });
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        await admin.PutAsJsonAsync("/api/projects/p-yard-egyco", new { name = "YardEgyco", memberIds = new[] { id }, active = true });
        var them = await api.SignedInAs("temp.engineer@ist.example");

        var deactivated = await admin.PutAsJsonAsync($"/api/users/{id}", new { name = "Temp Engineer", email = "temp.engineer@ist.example", role = "engineer", active = false });

        Assert.Equal(HttpStatusCode.OK, deactivated.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await them.GetAsync("/api/data")).StatusCode);
        Assert.Equal(0, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM ProjectMembers WHERE UserId = '{id}'"));
        var signIn = await api.Browser().PostAsJsonAsync("/api/session", new { email = "temp.engineer@ist.example", password = "123456" });
        Assert.Equal("account-inactive", await signIn.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task The_permission_matrix_keeps_its_locks()
    {
        var manager = await api.SignedInAs(Manager);
        var admin = await api.SignedInAs(Admin);
        var before = (await admin.GetFromJsonAsync<JsonElement>("/api/data")).GetProperty("rolePermissions")
            .Deserialize<Dictionary<string, string[]>>()!;
        var matrix = new Dictionary<string, string[]>
        {
            ["tech-support"] = ["tasks.create", "trips.work", "calendar.view", "rbac.manage"],
            ["engineer"] = ["tasks.work", "calendar.view", "tracking.view"],
            ["manager"] = ["tasks.manage", "dashboard.view", "masterData.manage", "people.resetPassword", "dailyUpdates.team"],
            ["admin"] = ["tasks.work", "trips.work"], // ignored: the Admin's column is locked
        };

        var refused = await manager.PutAsJsonAsync("/api/role-permissions", matrix);
        var saved = await admin.PutAsJsonAsync("/api/role-permissions", matrix);

        try
        {
            Assert.Equal("admin-account", await refused.ErrorCode(HttpStatusCode.Forbidden));
            var result = await saved.Content.ReadFromJsonAsync<Dictionary<string, string[]>>();
            // rbac.manage is the Admin's alone
            Assert.Equal(["calendar.view", "tasks.create", "trips.work"], result!["tech-support"].Order());
            // The Admin keeps everything except doing tasks and trips.
            Assert.Equal(21, result["admin"].Length);
            Assert.DoesNotContain("tasks.work", result["admin"]);
            Assert.DoesNotContain("trips.work", result["admin"]);
        }
        finally
        {
            // The tests share one database: put the starting matrix back.
            await admin.PutAsJsonAsync("/api/role-permissions", before);
        }
    }

    [Fact]
    public async Task Resetting_a_password_gives_a_temporary_one_and_signs_them_out()
    {
        var manager = await api.SignedInAs(Manager);
        var them = await api.SignedInAs("blal.eid@ist.example");

        var reset = await manager.PostAsync("/api/users/u-blal/reset-password", null);

        var password = (await reset.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("password").GetString()!;
        Assert.Equal(12, password.Length);
        Assert.Equal(HttpStatusCode.Unauthorized, (await them.GetAsync("/api/session")).StatusCode);
        await api.SignedInAs("blal.eid@ist.example", password);
        var ownReset = await manager.PostAsync("/api/users/u-islam/reset-password", null);
        Assert.Equal("own-account", await ownReset.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task Priorities_reorder_most_urgent_first_and_the_default_stays_active()
    {
        var manager = await api.SignedInAs(Manager);

        var reordered = await manager.PutAsJsonAsync("/api/priorities/order", new { ids = new[] { "high", "critical", "medium", "low" } });
        var archiveDefault = await manager.PutAsJsonAsync("/api/priorities/medium", new { name = "Medium", nameAr = "متوسطة", color = "blue", active = false });

        var list = await reordered.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(["high", "critical", "medium", "low"], list.EnumerateArray().Select(p => p.GetProperty("id").GetString()));
        Assert.Equal("priority-is-default", await archiveDefault.ErrorCode(HttpStatusCode.BadRequest));
    }
}
