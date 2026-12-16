using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Marking a project complete: refused while it has open tasks or open subprojects; a completed
/// project takes no new tasks (nor restored open ones) until it's reopened.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ProjectCompletionTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Engineer = "karim.ehab@ist.example";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> request, HttpStatusCode status = HttpStatusCode.BadRequest) =>
        await (await request).ErrorCode(status);

    /// <summary>A Tech Support member of its own: the shared accounts get locked out by other tests.</summary>
    private async Task<HttpClient> NewTechSupportAsync(HttpClient admin)
    {
        const string email = "completion.tech@ist.example";
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Completion Tech", email, role = "tech-support", phone = "+20 100 000 0000" }));
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{person.GetProperty("id").GetString()}'; SELECT 1");
        return await api.SignedInAs(email);
    }

    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd");

    private static object NewTask(string projectId) => new
    {
        title = "Report prints blank", description = "The monthly report comes out empty.", type = "bug", priority = "medium",
        projectId, dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
        assigneeIds = Array.Empty<string>(), estimateMinutes = (int?)null, followUpOf = (string?)null,
    };

    private static async Task<string> NewProjectAsync(HttpClient admin, string name, string? parentId = null) =>
        (await Ok(admin.PostAsJsonAsync("/api/projects", new { name, description = "Completion test.", startDate = Today, parentId })))
        .GetProperty("id").GetString()!;

    [Fact]
    public async Task A_project_is_completed_only_without_open_work_and_then_takes_no_new_tasks()
    {
        var admin = await api.SignedInAs(Admin);
        var techSupport = await NewTechSupportAsync(admin);
        var engineer = await api.SignedInAs(Engineer);
        var project = await NewProjectAsync(admin, "CompletionWharf");

        // Only people who manage master data.
        Assert.Equal("admin-only", await Refused(engineer.PostAsync($"/api/projects/{project}/complete", null), HttpStatusCode.Forbidden));

        var taskId = (await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask(project)))).GetProperty("task").GetProperty("id").GetString();
        Assert.Equal("project-has-open-tasks", await Refused(admin.PostAsync($"/api/projects/{project}/complete", null)));

        // Once its tasks are final, it can be completed.
        await Ok(admin.PostAsJsonAsync($"/api/tasks/{taskId}/reject", new { reason = "Duplicate" }));
        var completed = await Ok(admin.PostAsync($"/api/projects/{project}/complete", null));
        Assert.NotNull(completed.GetProperty("completedAt").GetString());
        Assert.Equal("u-admin", completed.GetProperty("completedById").GetString());
        Assert.Equal("project-completed", await Refused(techSupport.PostAsJsonAsync("/api/tasks", NewTask(project))));

        // Reopened, it takes tasks again.
        var reopened = await Ok(admin.PostAsync($"/api/projects/{project}/reopen", null));
        Assert.Equal(JsonValueKind.Null, reopened.GetProperty("completedAt").ValueKind);
        var again = (await Ok(techSupport.PostAsJsonAsync("/api/tasks", NewTask(project)))).GetProperty("task").GetProperty("id").GetString();

        // An open task deleted meanwhile can't come back into a completed project.
        Assert.Equal(HttpStatusCode.NoContent, (await techSupport.DeleteAsync($"/api/tasks/{again}")).StatusCode);
        await Ok(admin.PostAsync($"/api/projects/{project}/complete", null));
        Assert.Equal("restore-project-completed", await Refused(techSupport.PostAsync($"/api/tasks/{again}/restore", null)));
    }

    [Fact]
    public async Task A_parent_waits_for_its_subprojects()
    {
        var admin = await api.SignedInAs(Admin);
        var parent = await NewProjectAsync(admin, "CompletionParent");
        var child = await NewProjectAsync(admin, "CompletionChild", parent);

        Assert.Equal("project-has-open-subprojects", await Refused(admin.PostAsync($"/api/projects/{parent}/complete", null)));
        await Ok(admin.PostAsync($"/api/projects/{child}/complete", null));
        await Ok(admin.PostAsync($"/api/projects/{parent}/complete", null));

        var data = await Ok(admin.GetAsync("/api/data"));
        var listed = data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == parent);
        Assert.NotNull(listed.GetProperty("completedAt").GetString());
    }
}
