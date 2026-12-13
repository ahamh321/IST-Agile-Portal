using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>Sprints, SOPs, meetings, requirements, project delays and daily updates.</summary>
[Collection(ApiCollection.Name)]
public sealed class PlanningTests(PortalApiFactory api)
{
    private const string Manager = "islam.tarek@ist.example";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static string Today => DateTime.UtcNow.AddHours(2).ToString("yyyy-MM-dd");

    [Fact]
    public async Task One_sprint_is_active_and_finishing_it_sends_open_tasks_to_the_backlog()
    {
        var manager = await api.SignedInAs(Manager);
        var engineer = await api.SignedInAs("karim.ehab@ist.example");
        var sprint = new { name = "Sprint 41", goal = "Ship it", startDate = "2026-12-01", endDate = "2026-12-14", status = "active" };

        Assert.Equal("admin-only", await (await engineer.PostAsJsonAsync("/api/sprints", sprint)).ErrorCode(HttpStatusCode.Forbidden));
        var created = await Ok(manager.PostAsJsonAsync("/api/sprints", sprint));
        var id = created.GetProperty("id").GetString();
        var second = await manager.PostAsJsonAsync("/api/sprints", sprint with { });
        Assert.Equal("sprint-exists", await second.ErrorCode(HttpStatusCode.BadRequest));
        var another = await manager.PostAsJsonAsync("/api/sprints", new { name = "Sprint 42", goal = "", startDate = "2026-12-15", endDate = "2026-12-28", status = "active" });
        Assert.Equal("sprint-active", await another.ErrorCode(HttpStatusCode.BadRequest));

        await Ok(manager.PutAsJsonAsync($"/api/projects/p-yard-egyco", new { name = "YardEgyco", memberIds = new[] { "u-karim" }, active = true }));
        var task = await Ok(manager.PostAsJsonAsync("/api/tasks", new
        {
            title = "Planned work", description = "In the sprint.", type = "feature", priority = "low", projectId = "p-yard-egyco",
            dueDate = (string?)null, dueTime = (string?)null, location = (string?)null, assigneeIds = new[] { "u-karim" }, estimateMinutes = 60, followUpOf = (string?)null,
        }));
        var taskId = task.GetProperty("task").GetProperty("id").GetString();
        var planned = await Ok(manager.PutAsJsonAsync($"/api/tasks/{taskId}/plan", new { sprintId = id, storyPoints = 5 }));
        Assert.Equal(id, planned.GetProperty("task").GetProperty("sprintId").GetString());

        await Ok(manager.PutAsJsonAsync($"/api/sprints/{id}", new { name = "Sprint 41", goal = "Ship it", startDate = "2026-12-01", endDate = "2026-12-14", status = "completed" }));
        Assert.Equal(DBNull.Value, await PortalApiFactory.ScalarAsync($"SELECT SprintId FROM Tasks WHERE Id = '{taskId}'"));
    }

    [Fact]
    public async Task An_SOP_is_submitted_approved_and_keeps_its_revisions()
    {
        var manager = await api.SignedInAs(Manager);
        var input = new
        {
            title = "Deploying a release", description = "How we deploy.", projectId = (string?)null,
            steps = new object[] { new { title = "Back up", description = "", note = "", completed = false }, new { title = "Copy files", description = "", note = "", completed = false } },
            status = "draft", revisionSummary = "",
        };
        var sop = await Ok(manager.PostAsJsonAsync("/api/sops", input));
        var id = sop.GetProperty("id").GetString();
        var steps = sop.GetProperty("steps").EnumerateArray().ToArray();

        // Steps swap places: their numbers are unique per SOP.
        var updated = await Ok(manager.PutAsJsonAsync($"/api/sops/{id}", new
        {
            input.title, input.description, input.projectId, status = "draft", revisionSummary = "Reordered",
            steps = new object[]
            {
                new { id = steps[1].GetProperty("id").GetString(), title = "Copy files", description = "", note = "", completed = false },
                new { id = steps[0].GetProperty("id").GetString(), title = "Back up", description = "", note = "", completed = true },
            },
        }));
        Assert.Equal(2, updated.GetProperty("version").GetInt32());
        Assert.Equal(steps[1].GetProperty("id").GetString(), updated.GetProperty("steps")[0].GetProperty("id").GetString());

        // Only a submitted SOP is approved or rejected.
        Assert.Equal("sop-not-allowed", await (await manager.PostAsync($"/api/sops/{id}/approve", null)).ErrorCode(HttpStatusCode.BadRequest));
        await Ok(manager.PostAsync($"/api/sops/{id}/submit", null));
        Assert.Equal("sop-not-allowed", await (await manager.PostAsync($"/api/sops/{id}/submit", null)).ErrorCode(HttpStatusCode.BadRequest));
        var approved = await Ok(manager.PostAsync($"/api/sops/{id}/approve", null));
        Assert.Equal("approved", approved.GetProperty("status").GetString());
        Assert.Equal("sop-not-allowed", await (await manager.PostAsJsonAsync($"/api/sops/{id}/reject", new { reason = "Too late" })).ErrorCode(HttpStatusCode.BadRequest));
        Assert.Equal(["Initial version", "Reordered", "Submitted for approval", "Approved SOP"],
            approved.GetProperty("revisions").EnumerateArray().Select(r => r.GetProperty("summary").GetString()));
    }

    [Fact]
    public async Task Meetings_notify_the_people_invited()
    {
        var manager = await api.SignedInAs(Manager);
        var guest = await api.SignedInAs("ahmed.elgabry@ist.example");
        var meeting = await Ok(manager.PostAsJsonAsync("/api/meetings", new
        {
            title = "Go-live review", description = "", date = Today, time = "11:00", projectId = "p-fleet-egyco",
            assigneeIds = new[] { "u-elgabry", "u-elgabry" }, location = "Room 2", status = (string?)null,
        }));
        var id = meeting.GetProperty("id").GetString();
        Assert.Equal(["u-elgabry"], meeting.GetProperty("assigneeIds").EnumerateArray().Select(x => x.GetString()));

        Assert.Equal(HttpStatusCode.NoContent, (await manager.DeleteAsync($"/api/meetings/{id}")).StatusCode);
        var data = await Ok(guest.GetAsync("/api/data"));
        var types = data.GetProperty("notifications").EnumerateArray().Where(n => n.GetProperty("subjectId").GetString() == id)
            .Select(n => n.GetProperty("type").GetString()).ToList();
        Assert.Contains("meeting-invited", types);
        Assert.Contains("meeting-cancelled", types);
    }

    [Fact]
    public async Task Requirements_get_codes_and_refuse_duplicates()
    {
        var manager = await api.SignedInAs(Manager);
        var first = await Ok(manager.PostAsJsonAsync("/api/requirements", new
        {
            projectId = "p-forwarding-unifreight", code = "", title = "Track containers", description = "", module = "Tracking", priority = "High", status = "draft",
        }));
        Assert.Equal("REQ-001", first.GetProperty("code").GetString());
        Assert.Equal("high", first.GetProperty("priority").GetString()); // by name, as an Excel sheet writes it

        var imported = await Ok(manager.PostAsJsonAsync("/api/requirements/import", new
        {
            projectId = "p-forwarding-unifreight",
            items = new[] { new { code = "", title = "Print labels", description = "", module = "", priority = "عالية", status = "approved" } },
        }));
        Assert.Equal("REQ-002", imported[0].GetProperty("code").GetString());
        var duplicate = await manager.PostAsJsonAsync("/api/requirements", new
        {
            projectId = "p-forwarding-unifreight", code = "", title = "TRACK containers", description = "", module = "", priority = "low", status = "draft",
        });
        Assert.Equal("requirement-duplicate", await duplicate.ErrorCode(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_delay_tells_the_projects_team()
    {
        var manager = await api.SignedInAs(Manager);
        await Ok(manager.PutAsJsonAsync("/api/projects/p-forwarding-unifreight", new { name = "ForwardingUniFreight", memberIds = new[] { "u-marawan" }, active = true }));
        var engineer = await api.SignedInAs("marawan.ali@ist.example");

        var bad = await manager.PostAsJsonAsync("/api/delays", new
        {
            projectId = "p-forwarding-unifreight", source = "client", reason = "Waiting for data", startDate = "2026-12-05",
            expectedResolutionDate = "2026-12-01", actualResolutionDate = (string?)null, notes = "",
        });
        Assert.Equal("delay-dates-invalid", await bad.ErrorCode(HttpStatusCode.BadRequest));
        await Ok(manager.PostAsJsonAsync("/api/delays", new
        {
            projectId = "p-forwarding-unifreight", source = "client", reason = "Waiting for data", startDate = "2026-12-05",
            expectedResolutionDate = "2026-12-20", actualResolutionDate = (string?)null, notes = "",
        }));
        var data = await Ok(engineer.GetAsync("/api/data"));
        Assert.Contains(data.GetProperty("notifications").EnumerateArray(), n =>
            n.GetProperty("type").GetString() == "delay-recorded" && n.GetProperty("subjectId").GetString() == "p-forwarding-unifreight");
    }

    [Fact]
    public async Task Daily_updates_are_one_per_person_and_day()
    {
        var engineer = await api.SignedInAs("ahmed.elgabry@ist.example");
        var manager = await api.SignedInAs(Manager);
        var other = await api.SignedInAs("karim.ehab@ist.example");
        var mine = new { date = Today, userId = (string?)null, projectId = (string?)null, done = "Fixed the report.", next = "", blockers = "" };

        var created = await Ok(engineer.PostAsJsonAsync("/api/daily-updates", mine));
        Assert.Equal("u-elgabry", created.GetProperty("userId").GetString());
        Assert.Equal("daily-update-exists", await (await engineer.PostAsJsonAsync("/api/daily-updates", mine)).ErrorCode(HttpStatusCode.BadRequest));
        var future = await engineer.PostAsJsonAsync("/api/daily-updates", mine with { date = "2099-01-01" });
        Assert.Equal("daily-update-future", await future.ErrorCode(HttpStatusCode.BadRequest));
        var forSomeoneElse = await engineer.PostAsJsonAsync("/api/daily-updates", mine with { userId = "u-karim" });
        Assert.Equal("daily-update-not-allowed", await forSomeoneElse.ErrorCode(HttpStatusCode.BadRequest));

        // A Manager writes one for an engineer, who is told; others don't see it.
        var forKarim = await Ok(manager.PostAsJsonAsync("/api/daily-updates", mine with { userId = "u-karim", done = "Reviewed with Karim." }));
        var karims = await Ok(other.GetAsync("/api/data"));
        Assert.Contains(karims.GetProperty("notifications").EnumerateArray(), n => n.GetProperty("type").GetString() == "daily-update-for-you");
        var elgabrys = await Ok(engineer.GetAsync("/api/data"));
        Assert.DoesNotContain(elgabrys.GetProperty("dailyUpdates").EnumerateArray(), u => u.GetProperty("id").GetString() == forKarim.GetProperty("id").GetString());
        var notFound = await engineer.DeleteAsync($"/api/daily-updates/{forKarim.GetProperty("id").GetString()}");
        Assert.Equal("daily-update-not-found", await notFound.ErrorCode(HttpStatusCode.NotFound));
    }
}
