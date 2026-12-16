using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Data.SqlClient;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Shared tasks: several people on one task, each confirming their own receipt, with at most one
/// task in progress per person across every task they're on. Each test makes its own people and
/// project, since the tests share the database.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SharedTaskTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Manager = "islam.tarek@ist.example";
    private const string Phone = "+20 100 555 0101";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> request, HttpStatusCode status = HttpStatusCode.BadRequest) =>
        await (await request).ErrorCode(status);

    private static string Str(JsonElement element, string name) => element.GetProperty(name).GetString()!;

    private static List<string?> Ids(JsonElement task, string name) =>
        task.GetProperty(name).EnumerateArray().Select(x => x.GetString()).ToList();

    private sealed record Person(string Id, HttpClient Browser);

    /// <summary>A new person who has already chosen their password.</summary>
    private async Task<Person> NewPersonAsync(HttpClient admin, string email, string role = "engineer")
    {
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return new Person(id, await api.SignedInAs(email));
    }

    private static async Task<string> NewProjectAsync(HttpClient admin, string name, params string[] members)
    {
        var project = await Ok(admin.PostAsJsonAsync("/api/projects", new
        {
            name, description = "Shared tasks.", startDate = "2026-01-01", memberIds = members,
        }));
        return project.GetProperty("id").GetString()!;
    }

    private static object NewTask(string projectId, params string[] assigneeIds) => new
    {
        title = "Migrate the customs gateway",
        description = "Move the gateway to the new server.",
        type = "bug",
        priority = "medium",
        projectId,
        dueDate = (string?)null,
        dueTime = (string?)null,
        location = (string?)null,
        assigneeIds,
        estimateMinutes = (int?)null,
        followUpOf = (string?)null,
    };

    private static async Task<string> CreateAsync(HttpClient manager, string projectId, params string[] people) =>
        Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask(projectId, people)))).GetProperty("task"), "id");

    private static Task<JsonElement> SetPeople(HttpClient browser, string taskId, params string[] people) =>
        Ok(browser.PostAsJsonAsync($"/api/tasks/{taskId}/assignees", new { assigneeIds = people }));

    private static async Task<JsonElement[]> Notifications(HttpClient browser) =>
        (await Ok(browser.GetAsync("/api/data"))).GetProperty("notifications").EnumerateArray().ToArray();

    private static async Task<string> StatusOf(HttpClient browser, string taskId) =>
        Str((await Ok(browser.GetAsync("/api/data"))).GetProperty("tasks").EnumerateArray().Single(t => Str(t, "id") == taskId), "status");

    [Fact]
    public async Task Each_person_confirms_and_the_first_starts_it()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a1@ist.example");
        var b = await NewPersonAsync(admin, "shared.b1@ist.example");
        var tech = await NewPersonAsync(admin, "shared.t1@ist.example", "tech-support");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedConfirm", a.Id, b.Id, tech.Id);

        var created = await Ok(tech.Browser.PostAsJsonAsync("/api/tasks", NewTask(project)));
        var id = Str(created.GetProperty("task"), "id");
        Assert.Empty(Ids(created.GetProperty("task"), "assigneeIds"));

        Assert.Equal("assignee-required", await Refused(manager.PostAsJsonAsync($"/api/tasks/{id}/approve",
            new { assigneeIds = Array.Empty<string>(), priority = "medium", dueDate = (string?)null, estimateMinutes = 60 })));
        var approved = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/approve",
            new { assigneeIds = new[] { b.Id, a.Id, b.Id }, priority = "medium", dueDate = (string?)null, estimateMinutes = 60 }));
        var task = approved.GetProperty("task");
        Assert.Equal("assigned", Str(task, "status"));
        Assert.Equal([b.Id, a.Id], Ids(task, "assigneeIds"));
        Assert.Empty(Ids(task, "confirmedIds"));
        Assert.Equal([b.Id, a.Id], Ids(approved.GetProperty("added")[0], "assigneeIds"));

        // Both are told; the creator hears who it went to (the first person).
        Assert.Contains(await Notifications(a.Browser), n => Str(n, "type") == "task-assigned" && Str(n, "subjectId") == id);
        Assert.Contains(await Notifications(b.Browser), n => Str(n, "type") == "task-assigned" && Str(n, "subjectId") == id);
        var toCreator = (await Notifications(tech.Browser)).Single(n => Str(n, "type") == "task-approved" && Str(n, "subjectId") == id);
        Assert.Equal(b.Id, Str(toCreator, "assigneeId"));

        var first = await Ok(a.Browser.PostAsync($"/api/tasks/{id}/confirm", null));
        Assert.Equal("in-progress", Str(first.GetProperty("task"), "status"));
        Assert.Equal([a.Id], Ids(first.GetProperty("task"), "confirmedIds"));
        // Confirmed once is enough.
        Assert.Equal("not-allowed", await Refused(a.Browser.PostAsync($"/api/tasks/{id}/confirm", null), HttpStatusCode.Forbidden));

        var second = await Ok(b.Browser.PostAsync($"/api/tasks/{id}/confirm", null));
        Assert.Equal("in-progress", Str(second.GetProperty("task"), "status"));
        Assert.Equal([b.Id, a.Id], Ids(second.GetProperty("task"), "confirmedIds"));
        Assert.Equal("confirmed", Str(second.GetProperty("added")[0], "type"));
        Assert.Equal(JsonValueKind.Null, second.GetProperty("added")[0].GetProperty("relatedTaskId").ValueKind);

        // Each sees it.
        foreach (var person in new[] { a, b })
            Assert.Contains((await Ok(person.Browser.GetAsync("/api/data"))).GetProperty("tasks").EnumerateArray(), t => Str(t, "id") == id);

        // Any of them marks it done.
        var done = await Ok(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/complete", new { note = (string?)null }));
        Assert.Equal("done", Str(done.GetProperty("task"), "status"));
    }

    [Fact]
    public async Task One_task_in_progress_per_person_counts_shared_tasks()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a2@ist.example");
        var b = await NewPersonAsync(admin, "shared.b2@ist.example");
        var c = await NewPersonAsync(admin, "shared.c2@ist.example");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedBusy", a.Id, b.Id, c.Id);

        // B is busy with a task of their own.
        var own = await CreateAsync(manager, project, b.Id);
        await Ok(b.Browser.PostAsync($"/api/tasks/{own}/confirm", null));

        // A confirms a task shared with B: it waits on hold behind B's task.
        var shared = await CreateAsync(manager, project, a.Id, b.Id);
        var waiting = await Ok(a.Browser.PostAsync($"/api/tasks/{shared}/confirm", null));
        Assert.Equal("on-hold", Str(waiting.GetProperty("task"), "status"));
        Assert.Equal(own, Str(waiting.GetProperty("added")[0], "relatedTaskId"));

        // A also has a task with C, in progress.
        var withC = await CreateAsync(manager, project, c.Id);
        await Ok(c.Browser.PostAsync($"/api/tasks/{withC}/confirm", null));
        await SetPeople(manager, withC, c.Id, a.Id);
        Assert.Equal("in-progress", await StatusOf(manager, withC));

        // A Manager starts the shared task: both other tasks go on hold, linked to it. The one
        // A shares with C goes on hold for C too.
        var started = await Ok(manager.PostAsync($"/api/tasks/{shared}/resume", null));
        Assert.Equal("in-progress", Str(started.GetProperty("task"), "status"));
        var others = started.GetProperty("others").EnumerateArray().ToList();
        Assert.Equivalent(new[] { own, withC }, others.Select(o => Str(o, "id")).ToArray());
        Assert.All(others, o => Assert.Equal("on-hold", Str(o, "status")));
        Assert.Equal(2, started.GetProperty("added").EnumerateArray().Count(e => Str(e, "type") == "paused" && Str(e, "relatedTaskId") == shared));

        foreach (var person in new[] { a.Id, b.Id, c.Id })
            Assert.True((int)(await PortalApiFactory.ScalarAsync(
                $"SELECT COUNT(*) FROM dbo.PeopleInProgress WITH (NOEXPAND) WHERE UserId = '{person}'"))! <= 1);

        // Someone busy can't join a task that stays in progress.
        var cTask = await CreateAsync(manager, project, c.Id);
        await Ok(c.Browser.PostAsync($"/api/tasks/{cTask}/confirm", null));
        Assert.Equal("assignee-busy", await Refused(manager.PostAsJsonAsync($"/api/tasks/{shared}/assignees",
            new { assigneeIds = new[] { a.Id, b.Id, c.Id } })));
    }

    [Fact]
    public async Task People_are_added_and_taken_off_by_the_creator_the_people_on_it_and_Managers()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a3@ist.example");
        var b = await NewPersonAsync(admin, "shared.b3@ist.example");
        var c = await NewPersonAsync(admin, "shared.c3@ist.example");
        var other = await NewPersonAsync(admin, "shared.o3@ist.example");
        var outsider = await NewPersonAsync(admin, "shared.x3@ist.example");
        var tech = await NewPersonAsync(admin, "shared.t3@ist.example", "tech-support");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedPeople", a.Id, b.Id, c.Id, other.Id, tech.Id);

        var id = Str((await Ok(tech.Browser.PostAsJsonAsync("/api/tasks", NewTask(project)))).GetProperty("task"), "id");
        await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/approve",
            new { assigneeIds = new[] { a.Id }, priority = "medium", dueDate = (string?)null, estimateMinutes = 60 }));

        // The person on it adds B: B is told, and has to confirm for themselves.
        var added = await SetPeople(a.Browser, id, a.Id, b.Id);
        Assert.Equal([a.Id, b.Id], Ids(added.GetProperty("task"), "assigneeIds"));
        var entry = added.GetProperty("added")[0];
        Assert.Equal("assignees-changed", Str(entry, "type"));
        Assert.Equal([b.Id], Ids(entry, "assigneeIds"));
        Assert.Empty(Ids(entry, "previousAssigneeIds"));
        Assert.Contains(await Notifications(b.Browser), n => Str(n, "type") == "task-assigned" && Str(n, "subjectId") == id);

        // The creator adds C; a Manager takes A off (A is told).
        await SetPeople(tech.Browser, id, a.Id, b.Id, c.Id);
        var removed = await SetPeople(manager, id, b.Id, c.Id);
        Assert.Equal([a.Id], Ids(removed.GetProperty("added")[0], "previousAssigneeIds"));
        Assert.Contains(await Notifications(a.Browser), n => Str(n, "type") == "task-removed" && Str(n, "subjectId") == id);
        // No change: nothing recorded.
        Assert.Empty((await SetPeople(manager, id, b.Id, c.Id)).GetProperty("added").EnumerateArray());

        // Someone on the team but not on the task can't; nobody can leave it empty, add someone
        // off the team, or add too many.
        Assert.Equal("not-allowed", await Refused(other.Browser.PostAsJsonAsync($"/api/tasks/{id}/assignees",
            new { assigneeIds = new[] { b.Id, c.Id, other.Id } }), HttpStatusCode.Forbidden));
        Assert.Equal("assignee-required", await Refused(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/assignees",
            new { assigneeIds = Array.Empty<string>() })));
        Assert.Equal("assignee-not-on-team", await Refused(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/assignees",
            new { assigneeIds = new[] { b.Id, outsider.Id } })));
        Assert.Equal("too-many-assignees", await Refused(manager.PostAsJsonAsync($"/api/tasks/{id}/assignees",
            new { assigneeIds = Enumerable.Range(0, 11).Select(i => $"u-nobody-{i}").ToArray() })));

        // A comment by B reaches the creator and C, never B.
        await Ok(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/comments", new { text = "Starting on the gateway.", mentionIds = Array.Empty<string>() }));
        Assert.Contains(await Notifications(c.Browser), n => Str(n, "type") == "comment-added" && Str(n, "subjectId") == id);
        Assert.Contains(await Notifications(tech.Browser), n => Str(n, "type") == "comment-added" && Str(n, "subjectId") == id);
        Assert.DoesNotContain(await Notifications(b.Browser), n => Str(n, "type") == "comment-added" && Str(n, "subjectId") == id);
    }

    [Fact]
    public async Task Requests_holds_and_removing_everyone_who_confirmed()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a4@ist.example");
        var b = await NewPersonAsync(admin, "shared.b4@ist.example");
        var c = await NewPersonAsync(admin, "shared.c4@ist.example");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedRequests", a.Id, b.Id, c.Id);

        var id = await CreateAsync(manager, project, a.Id, b.Id);
        await Ok(a.Browser.PostAsync($"/api/tasks/{id}/confirm", null));

        // B asks for a hold (without having confirmed); only B can withdraw it.
        await Ok(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/request-hold", new { reason = "Waiting for the server." }));
        Assert.Equal("not-allowed", await Refused(a.Browser.PostAsync($"/api/tasks/{id}/cancel-request", null), HttpStatusCode.Forbidden));
        await Ok(b.Browser.PostAsync($"/api/tasks/{id}/cancel-request", null));
        await Ok(b.Browser.PostAsJsonAsync($"/api/tasks/{id}/request-hold", new { reason = "Waiting for the server." }));

        // Taking B off drops their request.
        var withoutB = await SetPeople(a.Browser, id, a.Id);
        Assert.Equal(JsonValueKind.Null, withoutB.GetProperty("task").GetProperty("request").ValueKind);
        Assert.Equal("in-progress", Str(withoutB.GetProperty("task"), "status"));

        // Reassigning to C: nobody who confirmed is left, so it's Assigned again for C to confirm.
        var reassigned = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/reassign", new { assigneeIds = new[] { c.Id } }));
        var task = reassigned.GetProperty("task");
        Assert.Equal("assigned", Str(task, "status"));
        Assert.Equal(JsonValueKind.Null, task.GetProperty("workStartedAt").ValueKind);
        Assert.Empty(Ids(task, "confirmedIds"));
        var entry = reassigned.GetProperty("added")[0];
        Assert.Equal([c.Id], Ids(entry, "assigneeIds"));
        Assert.Equal([a.Id], Ids(entry, "previousAssigneeIds"));
        Assert.Contains(await Notifications(a.Browser), n => Str(n, "type") == "task-unassigned" && Str(n, "subjectId") == id);
        Assert.Equal("already-assigned", await Refused(manager.PostAsJsonAsync($"/api/tasks/{id}/reassign", new { assigneeIds = new[] { c.Id } })));

        // A busy person can join a task that goes back to Assigned.
        var aTask = await CreateAsync(manager, project, a.Id);
        await Ok(a.Browser.PostAsync($"/api/tasks/{aTask}/confirm", null));
        var cConfirmed = await Ok(c.Browser.PostAsync($"/api/tasks/{id}/confirm", null));
        Assert.Equal("in-progress", Str(cConfirmed.GetProperty("task"), "status"));
        var handedOver = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/reassign", new { assigneeIds = new[] { a.Id } }));
        Assert.Equal("assigned", Str(handedOver.GetProperty("task"), "status"));
    }

    [Fact]
    public async Task A_person_on_a_shared_active_task_stays_active()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a5@ist.example");
        var b = await NewPersonAsync(admin, "shared.b5@ist.example");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedDeactivate", a.Id, b.Id);
        var id = await CreateAsync(manager, project, a.Id, b.Id);

        var deactivate = await admin.PutAsJsonAsync($"/api/users/{b.Id}", new
        {
            name = "Person shared.b5", email = "shared.b5@ist.example", role = "engineer", active = false, phone = Phone,
        });
        Assert.Equal("user-has-active-tasks", await deactivate.ErrorCode(HttpStatusCode.BadRequest));

        await SetPeople(manager, id, a.Id);
        await Ok(admin.PutAsJsonAsync($"/api/users/{b.Id}", new
        {
            name = "Person shared.b5", email = "shared.b5@ist.example", role = "engineer", active = false, phone = Phone,
        }));
    }

    [Fact]
    public async Task The_database_has_the_new_tables_and_keeps_one_task_in_progress_per_person()
    {
        Assert.Equal(1, await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM sys.tables WHERE name = 'TaskAssignees'"));
        Assert.Equal(1, await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM sys.tables WHERE name = 'ActivityAssignees'"));
        Assert.Equal(0, await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM sys.columns WHERE object_id = OBJECT_ID('dbo.Tasks') AND name = 'AssigneeId'"));
        Assert.Equal(1, await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM sys.indexes WHERE name = 'UX_PeopleInProgress' AND is_unique = 1"));

        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a6@ist.example");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedIndex", a.Id);
        var first = await CreateAsync(manager, project, a.Id);
        var second = await CreateAsync(manager, project, a.Id);
        await Ok(a.Browser.PostAsync($"/api/tasks/{first}/confirm", null));

        // Forcing a second task in progress for the same person is refused by the database itself.
        var error = await Assert.ThrowsAsync<SqlException>(() =>
            PortalApiFactory.ScalarAsync($"UPDATE dbo.Tasks SET Status = 'in-progress' WHERE Id = '{second}'; SELECT 1"));
        Assert.Equal(2601, error.Number);
    }

    [Fact]
    public async Task Simultaneous_starts_for_one_person_are_refused_cleanly_not_with_a_server_error()
    {
        // Found by the audit's concurrency test: confirming several tasks at the same moment let two requests
        // pass the "already busy" check together, and the loser hit UX_PeopleInProgress as a 500.
        var admin = await api.SignedInAs(Admin);
        var a = await NewPersonAsync(admin, "shared.a7@ist.example");
        var manager = await api.SignedInAs(Manager);
        var project = await NewProjectAsync(admin, "SharedRace", a.Id);
        var ids = new List<string>();
        for (var i = 0; i < 6; i++) ids.Add(await CreateAsync(manager, project, a.Id));

        var answers = await Task.WhenAll(ids.Select(id => a.Browser.PostAsync($"/api/tasks/{id}/confirm", null)));
        foreach (var answer in answers)
        {
            if (answer.IsSuccessStatusCode) continue;
            Assert.Equal("stale-data", await answer.ErrorCode(HttpStatusCode.Conflict));
        }
        Assert.Contains(answers, answer => answer.IsSuccessStatusCode);
        Assert.Equal(1, await PortalApiFactory.ScalarAsync(
            $"SELECT COUNT(*) FROM dbo.TaskAssignees x JOIN dbo.Tasks t ON t.Id = x.TaskId WHERE x.UserId = '{a.Id}' AND t.Status = 'in-progress'"));
    }
}
