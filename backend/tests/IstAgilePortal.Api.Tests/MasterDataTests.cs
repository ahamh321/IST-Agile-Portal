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
        Assert.Equal(12, data.GetProperty("projects").GetArrayLength());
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
    public async Task Only_the_Admin_adds_Managers()
    {
        var manager = await api.SignedInAs(Manager);
        var admin = await api.SignedInAs(Admin);

        var refused = await manager.PostAsJsonAsync("/api/users", new { name = "New Boss", email = "boss@ist.example", role = "manager" });
        var noSecondAdmin = await admin.PostAsJsonAsync("/api/users", new { name = "Second", email = "second@ist.example", role = "admin" });
        var created = await admin.PostAsJsonAsync("/api/users", new { name = "New Boss", email = "Boss@IST.example", role = "manager" });

        Assert.Equal("managers-admin-only", await refused.ErrorCode(HttpStatusCode.Forbidden));
        Assert.Equal("role-not-allowed", await noSecondAdmin.ErrorCode(HttpStatusCode.BadRequest));
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var user = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("boss@ist.example", user.GetProperty("email").GetString());
        Assert.True(user.GetProperty("mustChangePassword").GetBoolean());
        var taken = await admin.PostAsJsonAsync("/api/users", new { name = "Copy", email = "boss@ist.example", role = "engineer" });
        Assert.Equal("email-taken", await taken.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_persons_job_title_is_free_text_kept_until_changed()
    {
        var manager = await api.SignedInAs(Manager);
        var created = await manager.PostAsJsonAsync("/api/users",
            new { name = "Nour Titled", email = "nour.titled@ist.example", role = "engineer", jobTitle = "  AI Engineer  " });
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

        var tooLong = await manager.PutAsJsonAsync($"/api/users/{id}",
            new { name = "Nour T.", email = "nour.titled@ist.example", role = "engineer", active = true, jobTitle = new string('x', 81) });
        Assert.Equal("text-too-long", await tooLong.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Nobody_edits_the_Admin_account_but_the_Admin()
    {
        var manager = await api.SignedInAs(Manager);

        var response = await manager.PutAsJsonAsync("/api/users/u-admin",
            new { name = "Taken over", email = "admin@ist.example", role = "admin", active = true });

        Assert.Equal("admin-account", await response.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task A_projects_team_is_Tech_Support_and_engineers_only()
    {
        var browser = await api.SignedInAs(Manager);
        var project = "/api/projects/p-tokyo-marine";

        var withManager = await browser.PutAsJsonAsync(project, new { name = "TokyoMarine", memberIds = new[] { "u-karim", "u-islam" }, active = true });
        var team = await browser.PutAsJsonAsync(project, new { name = "TokyoMarine", memberIds = new[] { "u-karim", "u-elgabry", "u-blal" }, active = true });

        Assert.Equal("member-invalid", await withManager.ErrorCode(HttpStatusCode.BadRequest));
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
        var created = await admin.PostAsJsonAsync("/api/users", new { name = "Temp Engineer", email = "temp.engineer@ist.example", role = "engineer" });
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
        var matrix = new Dictionary<string, string[]>
        {
            ["tech-support"] = ["calendar.view", "rbac.manage"],
            ["engineer"] = ["calendar.view", "tracking.view"],
            ["manager"] = ["dashboard.view", "masterData.manage", "people.resetPassword", "dailyUpdates.team"],
            ["admin"] = [],
        };

        var refused = await manager.PutAsJsonAsync("/api/role-permissions", matrix);
        var saved = await admin.PutAsJsonAsync("/api/role-permissions", matrix);

        Assert.Equal("admin-account", await refused.ErrorCode(HttpStatusCode.Forbidden));
        var result = await saved.Content.ReadFromJsonAsync<Dictionary<string, string[]>>();
        Assert.Equal(["calendar.view"], result!["tech-support"]); // rbac.manage is the Admin's alone
        Assert.Equal(19, result["admin"].Length); // the Admin keeps everything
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
