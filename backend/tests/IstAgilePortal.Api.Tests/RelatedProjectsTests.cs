using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Related projects: two-way links apart from subprojects, set from either project (or when a
/// new project is created), never to itself, its parent or its subprojects, nor newly to an
/// archived or completed project, and removed from both sides when a project is deleted.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class RelatedProjectsTests(PortalApiFactory api)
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

    private static string Today => DateTime.UtcNow.ToString("yyyy-MM-dd");

    private static async Task<string> NewProjectAsync(HttpClient admin, string name, string? parentId = null, string[]? relatedIds = null) =>
        (await Ok(admin.PostAsJsonAsync("/api/projects", relatedIds is null
            ? new { name, description = "Related test.", startDate = Today, parentId, relatedIds = (string[]?)null }
            : new { name, description = "Related test.", startDate = Today, parentId, relatedIds })))
        .GetProperty("id").GetString()!;

    /// <summary>A change to a project: an update always carries the name, so it's added here.</summary>
    private static async Task<HttpResponseMessage> Put(HttpClient admin, string projectId, Dictionary<string, object?> fields)
    {
        var data = await Ok(admin.GetAsync("/api/data"));
        var project = data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == projectId);
        fields["name"] = project.GetProperty("name").GetString();
        return await admin.PutAsJsonAsync($"/api/projects/{projectId}", fields);
    }

    private static Task<HttpResponseMessage> Relate(HttpClient admin, string projectId, params string[] relatedIds) =>
        Put(admin, projectId, new() { ["relatedIds"] = relatedIds });

    private static async Task<string[]> RelatedOf(HttpClient client, string projectId)
    {
        var data = await Ok(client.GetAsync("/api/data"));
        var project = data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == projectId);
        return project.GetProperty("relatedIds").EnumerateArray().Select(x => x.GetString()!).ToArray();
    }

    [Fact]
    public async Task Links_go_both_ways_and_can_be_set_when_creating_or_editing()
    {
        var admin = await api.SignedInAs(Admin);
        var a = await NewProjectAsync(admin, "RelatedAlpha");
        var b = await NewProjectAsync(admin, "RelatedBravo");

        // Linked from A: B shows A too.
        var saved = await Ok(Relate(admin, a, b));
        Assert.Equal([b], saved.GetProperty("relatedIds").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.Equal([a], await RelatedOf(admin, b));

        // A new related project, created from A.
        var c = await NewProjectAsync(admin, "RelatedCharlie", relatedIds: [a]);
        Assert.Equal(new[] { b, c }.Order(StringComparer.Ordinal), await RelatedOf(admin, a));
        Assert.Equal([a], await RelatedOf(admin, c));

        // Unlinked from B's side: gone from both.
        await Ok(Relate(admin, b));
        Assert.Equal([c], await RelatedOf(admin, a));
        Assert.Empty(await RelatedOf(admin, b));

        // Leaving relatedIds out keeps the links.
        await Ok(Put(admin, a, new() { ["description"] = "Still linked." }));
        Assert.Equal([c], await RelatedOf(admin, a));

        // Only people who manage master data.
        var engineer = await api.SignedInAs(Engineer);
        Assert.Equal("admin-only", await Refused(engineer.PutAsJsonAsync($"/api/projects/{a}", new { name = "RelatedAlpha", relatedIds = new[] { b } }), HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task A_link_never_goes_to_itself_its_family_or_a_closed_project()
    {
        var admin = await api.SignedInAs(Admin);
        var main = await NewProjectAsync(admin, "RelatedMain");
        var sub = await NewProjectAsync(admin, "RelatedSub", parentId: main);
        var archived = await NewProjectAsync(admin, "RelatedArchived");
        await Ok(Put(admin, archived, new() { ["active"] = false }));
        var completed = await NewProjectAsync(admin, "RelatedCompleted");
        await Ok(admin.PostAsync($"/api/projects/{completed}/complete", null));

        Assert.Equal("related-invalid", await Refused(Relate(admin, main, main)));
        Assert.Equal("related-invalid", await Refused(Relate(admin, main, sub)));
        Assert.Equal("related-invalid", await Refused(Relate(admin, sub, main)));
        Assert.Equal("related-invalid", await Refused(Relate(admin, main, archived)));
        Assert.Equal("related-invalid", await Refused(Relate(admin, main, completed)));
        Assert.Equal("related-invalid", await Refused(Relate(admin, main, "p-no-such-project")));

        // A project already linked keeps its link when it's archived later.
        var other = await NewProjectAsync(admin, "RelatedOther");
        await Ok(Relate(admin, main, other));
        await Ok(Put(admin, other, new() { ["active"] = false }));
        await Ok(Relate(admin, main, other));
        Assert.Equal([main], await RelatedOf(admin, other));

        // Becoming a subproject of a related project turns the link into the parent link.
        var later = await NewProjectAsync(admin, "RelatedLater", relatedIds: [main]);
        await Ok(Put(admin, later, new() { ["parentId"] = main }));
        Assert.Empty(await RelatedOf(admin, later));
        Assert.DoesNotContain(later, await RelatedOf(admin, main));
    }

    [Fact]
    public async Task There_are_at_most_twenty_and_deleting_a_project_removes_its_links()
    {
        var admin = await api.SignedInAs(Admin);
        var hub = await NewProjectAsync(admin, "RelatedHub");
        var spokes = new List<string>();
        for (var i = 1; i <= 21; i++) spokes.Add(await NewProjectAsync(admin, $"RelatedSpoke{i}"));

        Assert.Equal("too-many-related", await Refused(Relate(admin, hub, [.. spokes])));
        await Ok(Relate(admin, hub, [.. spokes.Take(20)]));

        // Links aren't history: the spoke can be deleted, and the hub no longer lists it.
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/projects/{spokes[0]}")).StatusCode);
        Assert.DoesNotContain(spokes[0], await RelatedOf(admin, hub));
        Assert.Equal(19, (await RelatedOf(admin, hub)).Length);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/projects/{hub}")).StatusCode);
        Assert.Empty(await RelatedOf(admin, spokes[1]));
        Assert.Equal(0, await PortalApiFactory.ScalarAsync($"SELECT COUNT(*) FROM dbo.ProjectLinks WHERE ProjectId = '{hub}' OR RelatedProjectId = '{hub}'"));
    }

    private static async Task<string?> CreatedFromOf(HttpClient client, string projectId)
    {
        var data = await Ok(client.GetAsync("/api/data"));
        var project = data.GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == projectId);
        return project.GetProperty("createdFromId").GetString();
    }

    private static async Task<HttpResponseMessage> CreateFrom(HttpClient admin, string name, string createdFromId, string[] relatedIds) =>
        await admin.PostAsJsonAsync("/api/projects",
            new { name, description = "Related test.", startDate = Today, relatedIds, createdFromId });

    [Fact]
    public async Task A_new_related_project_remembers_where_it_was_created_while_they_stay_linked()
    {
        var admin = await api.SignedInAs(Admin);
        var main = await NewProjectAsync(admin, "OriginMain");
        Assert.Null(await CreatedFromOf(admin, main));

        // It must be linked to the project it's created from.
        Assert.Equal("related-invalid", await Refused(CreateFrom(admin, "OriginLoose", main, [])));
        var made = (await Ok(CreateFrom(admin, "OriginMade", main, [main]))).GetProperty("id").GetString()!;
        Assert.Equal(main, await CreatedFromOf(admin, made));
        // An update can't set it.
        await Ok(Put(admin, main, new() { ["createdFromId"] = made }));
        Assert.Null(await CreatedFromOf(admin, main));

        // Unlinked from either side, it's a project of its own again.
        await Ok(Relate(admin, main));
        Assert.Null(await CreatedFromOf(admin, made));

        // Deleting the project it was created from clears it too.
        var again = (await Ok(CreateFrom(admin, "OriginAgain", main, [main]))).GetProperty("id").GetString()!;
        Assert.Equal(main, await CreatedFromOf(admin, again));
        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/projects/{main}")).StatusCode);
        Assert.Null(await CreatedFromOf(admin, again));
    }
}
