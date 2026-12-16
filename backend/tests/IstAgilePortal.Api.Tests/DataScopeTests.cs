using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The data scope (DataScope): Managers and Admins see all the company's data; everyone else, even
/// with every page allowed, sees only what is related to them, and anything else is "not found".
/// People who create tasks still get the other active projects to file tasks on, without their
/// teams. Each test uses people and projects of its own (the database is shared).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class DataScopeTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Manager = "islam.tarek@ist.example";
    private const string Phone = "+20 100 000 0000";
    private static readonly string Today = DateTime.UtcNow.ToString("yyyy-MM-dd");

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static List<string> Ids(JsonElement data, string list) =>
        data.GetProperty(list).EnumerateArray().Select(item => item.GetProperty("id").GetString()!).ToList();

    private static JsonElement Find(JsonElement data, string list, string id) =>
        data.GetProperty(list).EnumerateArray().Single(item => item.GetProperty("id").GetString() == id);

    private async Task<string> NewPersonAsync(string email, string role)
    {
        var admin = await api.SignedInAs(Admin);
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return id;
    }

    private async Task<string> NewProjectAsync(string name, params string[] memberIds)
    {
        var admin = await api.SignedInAs(Admin);
        var project = await Ok(admin.PostAsJsonAsync("/api/projects", new { name, description = "Scope test.", startDate = Today, memberIds }));
        return project.GetProperty("id").GetString()!;
    }

    private async Task AllowAsync(string userId, params string[] permissions)
    {
        var admin = await api.SignedInAs(Admin);
        foreach (var permission in permissions)
            await Ok(admin.PutAsJsonAsync($"/api/users/{userId}/access", new { permission, state = "allow", reason = (string?)null }));
    }

    [Fact]
    public async Task Someone_with_every_page_sees_only_their_projects_and_their_people()
    {
        var mine = await NewPersonAsync("scope.mine@ist.example", "engineer");
        var teammate = await NewPersonAsync("scope.teammate@ist.example", "engineer");
        var stranger = await NewPersonAsync("scope.stranger@ist.example", "engineer");
        var ours = await NewProjectAsync("ScopeOurs", mine, teammate);
        var theirs = await NewProjectAsync("ScopeTheirs", stranger);
        await AllowAsync(mine, "dashboard.view", "projects.view", "tracking.view", "masterData.manage", "data.export");

        var data = await Ok((await api.SignedInAs("scope.mine@ist.example")).GetAsync("/api/data"));
        var projects = Ids(data, "projects");
        Assert.Contains(ours, projects);
        Assert.DoesNotContain(theirs, projects);
        var users = Ids(data, "users");
        Assert.Contains(mine, users);
        Assert.Contains(teammate, users);
        Assert.DoesNotContain(stranger, users);

        // Managers see everything.
        var all = await Ok((await api.SignedInAs(Manager)).GetAsync("/api/data"));
        Assert.Contains(theirs, Ids(all, "projects"));
        Assert.Contains(stranger, Ids(all, "users"));
    }

    [Fact]
    public async Task What_is_outside_the_scope_is_not_found_even_with_the_permission()
    {
        var editor = await NewPersonAsync("scope.editor@ist.example", "engineer");
        var other = await NewPersonAsync("scope.other@ist.example", "engineer");
        var theirs = await NewProjectAsync("ScopeElsewhere", other);
        await NewProjectAsync("ScopeEditorOwn", editor);
        await AllowAsync(editor, "masterData.manage", "meetings.schedule");

        var client = await api.SignedInAs("scope.editor@ist.example");
        var edit = await client.PutAsJsonAsync($"/api/projects/{theirs}", new { name = "ScopeRenamed", description = "x", startDate = Today, active = true });
        Assert.Equal("project-not-found", await edit.ErrorCode(HttpStatusCode.NotFound));
        var person = await client.PutAsJsonAsync($"/api/users/{other}", new { name = "Renamed", email = "scope.other@ist.example", role = "engineer", active = true, phone = Phone });
        Assert.Equal("user-not-found", await person.ErrorCode(HttpStatusCode.NotFound));
        var meeting = await client.PostAsJsonAsync("/api/meetings",
            new { title = "Sync", description = "", date = Today, time = "10:00", projectId = theirs, assigneeIds = Array.Empty<string>(), location = (string?)null });
        Assert.Equal("project-not-found", await meeting.ErrorCode(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task Task_creators_may_file_on_any_active_project_without_seeing_its_team()
    {
        var tech = await NewPersonAsync("scope.tech@ist.example", "tech-support");
        var engineer = await NewPersonAsync("scope.engineer@ist.example", "engineer");
        var elsewhere = await NewProjectAsync("ScopeFileHere", engineer);

        var techClient = await api.SignedInAs("scope.tech@ist.example");
        var before = await Ok(techClient.GetAsync("/api/data"));
        Assert.Empty(Find(before, "projects", elsewhere).GetProperty("memberIds").EnumerateArray());
        Assert.DoesNotContain(engineer, Ids(before, "users"));

        await Ok(techClient.PostAsJsonAsync("/api/tasks", new
        {
            title = "Scanner is offline", description = "The yard scanner stopped syncing.", type = "bug", priority = "medium",
            projectId = elsewhere, dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
            assigneeIds = Array.Empty<string>(), estimateMinutes = (int?)null, followUpOf = (string?)null,
        }));
        // Their task makes the project related to them, team and all.
        var after = await Ok(techClient.GetAsync("/api/data"));
        Assert.Contains(engineer, Find(after, "projects", elsewhere).GetProperty("memberIds").EnumerateArray().Select(m => m.GetString()));
        Assert.Contains(engineer, Ids(after, "users"));
        Assert.Contains(tech, Ids(after, "users"));
    }
}
