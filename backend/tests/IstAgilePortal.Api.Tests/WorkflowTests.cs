using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The task workflow through the API, with the frontend's rules (task-workflow.ts) and codes.
/// Tests share the database, so each uses its own project and engineer.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class WorkflowTests(PortalApiFactory api)
{
    private const string Manager = "islam.tarek@ist.example";
    private const string TechSupport = "ahmed.nasser@ist.example";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static string Str(JsonElement element, string name) => element.GetProperty(name).GetString()!;

    private static object NewTask(string projectId, string? assigneeId = null, string type = "bug", string? dueDate = null) => new
    {
        title = "Printer report is blank",
        description = "The weekly report prints an empty page.",
        type,
        priority = "medium",
        projectId,
        dueDate,
        dueTime = (string?)null,
        location = (string?)null,
        assigneeIds = assigneeId is null ? Array.Empty<string>() : new[] { assigneeId },
        estimateMinutes = (int?)null,
        followUpOf = (string?)null,
    };

    private async Task SetTeam(string projectId, string name, params string[] members)
    {
        var manager = await api.SignedInAs(Manager);
        await Ok(manager.PutAsJsonAsync($"/api/projects/{projectId}", new { name, memberIds = members, active = true }));
    }

    private static async Task<JsonElement[]> Notifications(HttpClient browser)
    {
        var data = await Ok(browser.GetAsync("/api/data"));
        return data.GetProperty("notifications").EnumerateArray().ToArray();
    }

    [Fact]
    public async Task A_task_goes_from_approval_to_done_with_its_notifications()
    {
        await SetTeam("p-fleet-egyco", "FleetEgyco", "u-marawan", "u-nasser");
        var techSupport = await api.SignedInAs(TechSupport);
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("marawan.ali@ist.example");

        var created = await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-fleet-egyco")));
        var task = created.GetProperty("task");
        var id = Str(task, "id");
        Assert.Matches("^IST-\\d+$", id);
        Assert.Equal("pending-approval", Str(task, "status"));
        Assert.Equal("created", Str(created.GetProperty("added")[0], "type"));
        Assert.Contains(await Notifications(manager), n => Str(n, "type") == "task-submitted" && Str(n, "subjectId") == id);

        // Only someone on the project's team, and of the right role.
        var notOnTeam = await manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-adham" }, priority = "high", dueDate = (string?)null, estimateMinutes = 120 });
        Assert.Equal("assignee-not-on-team", await notOnTeam.ErrorCode(HttpStatusCode.BadRequest));
        var notEngineer = await manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-nasser" }, priority = "high", dueDate = (string?)null, estimateMinutes = 120 });
        Assert.Equal("engineer-required", await notEngineer.ErrorCode(HttpStatusCode.BadRequest));

        var approved = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-marawan" }, priority = "high", dueDate = (string?)null, estimateMinutes = 120 }));
        Assert.Equal("assigned", Str(approved.GetProperty("task"), "status"));
        Assert.Equal(["priority"], approved.GetProperty("added")[0].GetProperty("changedFields").EnumerateArray().Select(x => x.GetString()));
        Assert.Contains(await Notifications(engineer), n => Str(n, "type") == "task-assigned" && Str(n, "subjectId") == id);

        // The engineer can't approve, and the manager can't confirm for them.
        Assert.Equal("not-allowed", await (await manager.PostAsync($"/api/tasks/{id}/confirm", null)).ErrorCode(HttpStatusCode.Forbidden));
        var confirmed = await Ok(engineer.PostAsync($"/api/tasks/{id}/confirm", null));
        Assert.Equal("in-progress", Str(confirmed.GetProperty("task"), "status"));
        Assert.EndsWith("Z", Str(confirmed.GetProperty("task"), "workStartedAt"));

        var asked = await Ok(engineer.PostAsJsonAsync($"/api/tasks/{id}/request-hold", new { reason = "Waiting for the client's printer model." }));
        Assert.Equal("hold", Str(asked.GetProperty("task").GetProperty("request"), "type"));
        var held = await Ok(manager.PostAsync($"/api/tasks/{id}/approve-request", null));
        Assert.Equal("on-hold", Str(held.GetProperty("task"), "status"));
        Assert.Equal(JsonValueKind.Null, held.GetProperty("task").GetProperty("request").ValueKind);
        Assert.Equal(JsonValueKind.Null, held.GetProperty("task").GetProperty("workStartedAt").ValueKind);

        await Ok(manager.PostAsync($"/api/tasks/{id}/resume", null));
        var done = await Ok(engineer.PostAsJsonAsync($"/api/tasks/{id}/complete", new { note = "Fixed the template." }));
        Assert.Equal("done", Str(done.GetProperty("task"), "status"));
        Assert.Contains(await Notifications(techSupport), n => Str(n, "type") == "your-task-completed" && Str(n, "subjectId") == id);

        // Done is final.
        Assert.Equal("not-allowed", await (await manager.PutAsJsonAsync($"/api/tasks/{id}", NewTask("p-fleet-egyco"))).ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task An_engineer_has_one_task_in_progress()
    {
        await SetTeam("p-forwarding-nautic", "ForwardingNautic", "u-adham");
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("adham.hegazy@ist.example");
        var first = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-nautic", "u-adham")))).GetProperty("task"), "id");
        var second = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-nautic", "u-adham")))).GetProperty("task"), "id");

        await Ok(engineer.PostAsync($"/api/tasks/{first}/confirm", null));
        var waiting = await Ok(engineer.PostAsync($"/api/tasks/{second}/confirm", null));
        Assert.Equal("on-hold", Str(waiting.GetProperty("task"), "status"));
        Assert.Equal(first, Str(waiting.GetProperty("added")[0], "relatedTaskId"));

        var started = await Ok(manager.PostAsync($"/api/tasks/{second}/resume", null));
        Assert.Equal("in-progress", Str(started.GetProperty("task"), "status"));
        var other = Assert.Single(started.GetProperty("others").EnumerateArray());
        Assert.Equal(first, Str(other, "id"));
        Assert.Equal("on-hold", Str(other, "status"));
        Assert.Equal(1, await PortalApiFactory.ScalarAsync("SELECT COUNT(*) FROM Tasks t JOIN TaskAssignees a ON a.TaskId = t.Id WHERE a.UserId = 'u-adham' AND t.Status = 'in-progress'"));
    }

    [Fact]
    public async Task People_see_only_their_own_and_their_projects_tasks()
    {
        await SetTeam("p-forwarding-new-trans", "ForwardingNewTrans", "u-elgabry");
        var manager = await api.SignedInAs(Manager);
        var outsider = await api.SignedInAs("karim.ehab@ist.example");
        var member = await api.SignedInAs("ahmed.elgabry@ist.example");
        var id = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-new-trans", "u-elgabry")))).GetProperty("task"), "id");

        var seen = await Ok(member.GetAsync("/api/data"));
        Assert.Contains(seen.GetProperty("tasks").EnumerateArray(), t => Str(t, "id") == id);
        var hidden = await Ok(outsider.GetAsync("/api/data"));
        Assert.DoesNotContain(hidden.GetProperty("tasks").EnumerateArray(), t => Str(t, "id") == id);
        Assert.DoesNotContain(hidden.GetProperty("activity").EnumerateArray(), a => Str(a, "taskId") == id);
        var comment = await outsider.PostAsJsonAsync($"/api/tasks/{id}/comments", new { text = "Hi" });
        Assert.Equal("task-not-found", await comment.ErrorCode(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task Tech_Support_deletes_their_pending_task_and_can_undo_it()
    {
        await SetTeam("p-forwarding-clearance", "ForwardingClearance", "u-nasser");
        var techSupport = await api.SignedInAs(TechSupport);
        var id = Str((await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-clearance")))).GetProperty("task"), "id");

        Assert.Equal(HttpStatusCode.NoContent, (await techSupport.DeleteAsync($"/api/tasks/{id}")).StatusCode);
        var afterDelete = await Ok(techSupport.GetAsync("/api/data"));
        Assert.DoesNotContain(afterDelete.GetProperty("tasks").EnumerateArray(), t => Str(t, "id") == id);
        Assert.Equal("task-not-found", await (await techSupport.PostAsJsonAsync($"/api/tasks/{id}/comments", new { text = "x" })).ErrorCode(HttpStatusCode.NotFound));

        var restored = await Ok(techSupport.PostAsync($"/api/tasks/{id}/restore", null));
        Assert.Equal("restored", Str(restored.GetProperty("added")[0], "type"));

        // Ten minutes later it's gone for good.
        await Ok(techSupport.DeleteAsync($"/api/tasks/{id}"));
        await PortalApiFactory.ScalarAsync($"UPDATE Tasks SET DeletedAt = DATEADD(MINUTE, -11, SYSUTCDATETIME()) WHERE Id = '{id}'; SELECT 1");
        Assert.Equal("restore-expired", await (await techSupport.PostAsync($"/api/tasks/{id}/restore", null)).ErrorCode(HttpStatusCode.BadRequest));
        // Its number is never given again.
        var next = Str((await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-clearance")))).GetProperty("task"), "id");
        Assert.True(int.Parse(next[4..]) > int.Parse(id[4..]));
    }

    [Fact]
    public async Task Comments_mention_people_and_questions_wait_for_an_answer()
    {
        await SetTeam("p-forwarding-logistic-web", "ForwardingLogisticWeb", "u-karim", "u-nasser");
        var techSupport = await api.SignedInAs(TechSupport);
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("karim.ehab@ist.example");
        var id = Str((await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-logistic-web")))).GetProperty("task"), "id");
        await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-karim" }, priority = "medium", dueDate = (string?)null, estimateMinutes = 60 }));

        var badMention = await manager.PostAsJsonAsync($"/api/tasks/{id}/comments", new { text = "@Adham look", mentionIds = new[] { "u-adham" } });
        Assert.Equal("mention-invalid", await badMention.ErrorCode(HttpStatusCode.BadRequest));
        var comment = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/comments", new { text = "@Karim **urgent**", mentionIds = new[] { "u-karim" } }));
        var entry = comment.GetProperty("added")[0];
        Assert.Equal(["u-karim"], entry.GetProperty("mentionIds").EnumerateArray().Select(x => x.GetString()));
        var karims = await Notifications(engineer);
        Assert.Single(karims, n => Str(n, "type") == "mentioned" && Str(n, "subjectId") == id);
        Assert.DoesNotContain(karims, n => Str(n, "type") == "comment-added" && Str(n, "subjectId") == id); // one per event

        var asked = await Ok(engineer.PostAsJsonAsync($"/api/tasks/{id}/questions", new { question = "Which branch?" }));
        var questionId = Str(asked.GetProperty("added")[0], "id");
        Assert.Contains(await Notifications(techSupport), n => Str(n, "type") == "question-asked" && Str(n, "subjectId") == id);
        await Ok(techSupport.PostAsJsonAsync($"/api/tasks/{id}/answers", new { questionId, text = "Cairo." }));
        var again = await techSupport.PostAsJsonAsync($"/api/tasks/{id}/answers", new { questionId, text = "Alex." });
        Assert.Equal("already-answered", await again.ErrorCode(HttpStatusCode.BadRequest));
        Assert.Contains(await Notifications(engineer), n => Str(n, "type") == "question-answered" && Str(n, "text") == "Cairo.");

        // The author edits their comment; someone else can't.
        var commentId = Str(entry, "id");
        var edit = await engineer.PutAsJsonAsync($"/api/tasks/{id}/entries/{commentId}", new { text = "changed" });
        Assert.Equal("entry-not-allowed", await edit.ErrorCode(HttpStatusCode.BadRequest));
        var edited = await Ok(manager.PutAsJsonAsync($"/api/tasks/{id}/entries/{commentId}", new { text = "Now **less** urgent", mentionIds = Array.Empty<string>() }));
        Assert.NotEqual(JsonValueKind.Null, edited.GetProperty("added")[0].GetProperty("editedAt").ValueKind);
        var deleted = await Ok(manager.DeleteAsync($"/api/tasks/{id}/entries/{commentId}"));
        Assert.Equal(JsonValueKind.Null, deleted.GetProperty("added")[0].GetProperty("text").ValueKind);
    }

    [Fact]
    public async Task A_split_task_waits_for_its_subtasks()
    {
        await SetTeam("p-shipping-eagle-trans", "ShippingEagleTrans", "u-elgabry", "u-karim");
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("ahmed.elgabry@ist.example");
        var parent = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-shipping-eagle-trans", "u-elgabry")))).GetProperty("task"), "id");

        var split = await Ok(manager.PostAsJsonAsync($"/api/tasks/{parent}/subtasks", new
        {
            subtasks = new[] { new { title = "Fix the query", description = "", assigneeIds = new[] { "u-karim" }, estimateMinutes = 60, dueDate = (string?)null } },
        }));
        var subtask = split.GetProperty("others")[0];
        Assert.Equal(parent, Str(subtask, "parentId"));
        Assert.Equal("assigned", Str(subtask, "status"));
        Assert.Contains(split.GetProperty("added").EnumerateArray(), a => Str(a, "type") == "subtask-added");

        // Pause the engineer's other work so this one can start.
        await PortalApiFactory.ScalarAsync("UPDATE Tasks SET Status = 'on-hold', WorkStartedAt = NULL WHERE Id IN (SELECT TaskId FROM TaskAssignees WHERE UserId = 'u-elgabry') AND Status = 'in-progress'; SELECT 1");
        await Ok(engineer.PostAsync($"/api/tasks/{parent}/confirm", null));
        var refused = await engineer.PostAsJsonAsync($"/api/tasks/{parent}/complete", new { note = (string?)null });
        Assert.Equal("subtasks-open", await refused.ErrorCode(HttpStatusCode.BadRequest));
        var hasSubtasks = await manager.DeleteAsync($"/api/tasks/{parent}");
        Assert.Equal("task-has-subtasks", await hasSubtasks.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_repeating_task_comes_back_when_done_and_due_reminders_are_sent_once()
    {
        await SetTeam("p-elmisrea-fleet", "ElmisreaFleet", "u-marawan");
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("marawan.ali@ist.example");
        var today = DateTime.UtcNow.AddHours(2).ToString("yyyy-MM-dd");
        var input = new
        {
            title = "Weekly backup check", description = "Check the backup ran.", type = "support", priority = "low",
            projectId = "p-elmisrea-fleet", dueDate = today, dueTime = (string?)null, location = (string?)null,
            tags = new[] { "backup ops", "Backup-ops" }, recurrence = "weekly", assigneeIds = new[] { "u-marawan" },
            estimateMinutes = 30, followUpOf = (string?)null,
        };
        var created = await Ok(manager.PostAsJsonAsync("/api/tasks", input));
        var id = Str(created.GetProperty("task"), "id");
        Assert.Equal(["backup-ops"], created.GetProperty("task").GetProperty("tags").EnumerateArray().Select(x => x.GetString()));

        var first = (await Notifications(engineer)).Count(n => Str(n, "type") == "task-due-soon" && Str(n, "subjectId") == id);
        var second = (await Notifications(engineer)).Count(n => Str(n, "type") == "task-due-soon" && Str(n, "subjectId") == id);
        Assert.Equal(1, first);
        Assert.Equal(1, second);

        await PortalApiFactory.ScalarAsync("UPDATE Tasks SET Status = 'on-hold', WorkStartedAt = NULL WHERE Id IN (SELECT TaskId FROM TaskAssignees WHERE UserId = 'u-marawan') AND Status = 'in-progress'; SELECT 1");
        await Ok(engineer.PostAsync($"/api/tasks/{id}/confirm", null));
        var done = await Ok(engineer.PostAsJsonAsync($"/api/tasks/{id}/complete", new { note = (string?)null }));
        var next = Assert.Single(done.GetProperty("others").EnumerateArray());
        Assert.Equal(DateOnly.Parse(today).AddDays(7).ToString("yyyy-MM-dd"), Str(next, "dueDate"));
        Assert.Equal("assigned", Str(next, "status"));
        Assert.Equal(["u-marawan"], next.GetProperty("assigneeIds").EnumerateArray().Select(x => x.GetString()));
        Assert.Contains(done.GetProperty("added").EnumerateArray(), a => Str(a, "type") == "recurred");
    }

    [Fact]
    public async Task Checklists_links_files_and_time_belong_to_the_task()
    {
        await SetTeam("p-forwarding-eagle-trans", "ForwardingEagleTrans", "u-karim", "u-blal");
        var manager = await api.SignedInAs(Manager);
        var a = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-eagle-trans", "u-karim")))).GetProperty("task"), "id");
        var b = Str((await Ok(manager.PostAsJsonAsync("/api/tasks", NewTask("p-forwarding-eagle-trans", "u-karim")))).GetProperty("task"), "id");

        var checklist = await Ok(manager.PutAsJsonAsync($"/api/tasks/{a}/checklist", new { items = new object[] { new { text = "Reproduce", done = true }, new { text = "  ", done = false }, new { text = "Fix", done = false } } }));
        var items = checklist.GetProperty("task").GetProperty("checklist").EnumerateArray().ToArray();
        Assert.Equal(["Reproduce", "Fix"], items.Select(i => Str(i, "text")));
        var reordered = await Ok(manager.PutAsJsonAsync($"/api/tasks/{a}/checklist", new { items = new object[] { new { id = Str(items[1], "id"), text = "Fix", done = true }, new { id = Str(items[0], "id"), text = "Reproduce", done = true } } }));
        Assert.Equal(Str(items[1], "id"), Str(reordered.GetProperty("task").GetProperty("checklist")[0], "id"));

        await Ok(manager.PostAsJsonAsync($"/api/tasks/{a}/links", new { type = "blocks", otherTaskId = b }));
        var duplicate = await manager.PostAsJsonAsync($"/api/tasks/{b}/links", new { type = "blocks", otherTaskId = a });
        Assert.Equal("link-exists", await duplicate.ErrorCode(HttpStatusCode.BadRequest));
        var removed = await Ok(manager.DeleteAsync($"/api/tasks/{b}/links/blocks/{a}"));
        Assert.Equal(a, Str(removed.GetProperty("others")[0], "id")); // the link was held by the other task

        var png = "data:image/png;base64," + Convert.ToBase64String([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
        var fake = "data:image/png;base64," + Convert.ToBase64String("MZ not a picture"u8.ToArray());
        Assert.Equal("attachment-type", await (await manager.PostAsJsonAsync($"/api/tasks/{a}/attachments", new { name = "x.png", type = "image/png", dataUrl = fake })).ErrorCode(HttpStatusCode.BadRequest));
        var attached = await Ok(manager.PostAsJsonAsync($"/api/tasks/{a}/attachments", new { name = "..\\screen‮gnp.exe", type = "image/png", dataUrl = png }));
        var file = attached.GetProperty("task").GetProperty("attachments")[0];
        Assert.Equal("screengnp.exe.png", Str(file, "name"));
        var download = await Ok(manager.GetAsync($"/api/tasks/{a}/attachments/{Str(file, "id")}"));
        Assert.Equal(png, Str(download, "dataUrl"));
        var data = await Ok(manager.GetAsync("/api/data"));
        var listed = data.GetProperty("tasks").EnumerateArray().Single(t => Str(t, "id") == a).GetProperty("attachments")[0];
        Assert.Equal(11, listed.GetProperty("size").GetInt32());

        Assert.Equal("not-allowed", await (await manager.PostAsJsonAsync($"/api/tasks/{a}/time", new { minutes = 30, note = (string?)null })).ErrorCode(HttpStatusCode.Forbidden));
        var watched = await Ok(manager.PutAsJsonAsync($"/api/tasks/{a}/watching", new { watching = true }));
        Assert.Contains("u-islam", watched.GetProperty("task").GetProperty("watcherIds").EnumerateArray().Select(x => x.GetString()));
    }

    [Fact]
    public async Task A_trip_needs_a_date_and_goes_to_Tech_Support()
    {
        await SetTeam("p-fleet-eagle-trans", "FleetEagleTrans", "u-nasser", "u-elgabry");
        var techSupport = await api.SignedInAs(TechSupport);
        var manager = await api.SignedInAs(Manager);
        var noDate = await techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-fleet-eagle-trans", type: "trip"));
        Assert.Equal("date-required", await noDate.ErrorCode(HttpStatusCode.BadRequest));
        var past = await techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-fleet-eagle-trans", type: "trip", dueDate: "2020-01-01"));
        Assert.Equal("due-date-past", await past.ErrorCode(HttpStatusCode.BadRequest));

        var tomorrow = DateTime.UtcNow.AddDays(2).ToString("yyyy-MM-dd");
        var id = Str((await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask("p-fleet-eagle-trans", type: "trip", dueDate: tomorrow)))).GetProperty("task"), "id");
        var toEngineer = await manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-elgabry" }, priority = "medium", dueDate = tomorrow, estimateMinutes = 60 });
        Assert.Equal("tech-support-required", await toEngineer.ErrorCode(HttpStatusCode.BadRequest));
        var approved = await Ok(manager.PostAsJsonAsync($"/api/tasks/{id}/approve", new { assigneeIds = new[] { "u-nasser" }, priority = "medium", dueDate = tomorrow, estimateMinutes = 60 }));
        Assert.Equal(["u-nasser"], approved.GetProperty("task").GetProperty("assigneeIds").EnumerateArray().Select(x => x.GetString()));
    }
}
