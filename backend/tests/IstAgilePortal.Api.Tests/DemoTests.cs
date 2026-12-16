using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>"Reset demo data" replaces everything, so these tests have a database of their own.</summary>
public sealed class DemoApiFactory() : PortalApiFactory("ISTAgilePortal_DemoTests");

[CollectionDefinition(Name)]
public sealed class DemoCollection : ICollectionFixture<DemoApiFactory>
{
    public const string Name = "demo";
}

[Collection(DemoCollection.Name)]
public sealed class DemoTests(DemoApiFactory api)
{
    private static string DemoData => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "demo-data.json"));

    [Fact]
    public async Task Reset_loads_the_frontends_demo_data_and_keeps_the_session()
    {
        var manager = await api.SignedInAs("islam.tarek@ist.example");
        var demo = JsonDocument.Parse(DemoData).RootElement;

        var reset = await manager.PostAsync("/api/demo/reset", new StringContent(DemoData, System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        var data = await manager.GetFromJsonAsync<JsonElement>("/api/data");
        Assert.Equal(demo.GetProperty("tasks").GetArrayLength(), data.GetProperty("tasks").GetArrayLength());
        Assert.Equal(demo.GetProperty("activity").GetArrayLength(), data.GetProperty("activity").GetArrayLength());
        var first = demo.GetProperty("tasks")[0];
        var loaded = data.GetProperty("tasks").EnumerateArray().Single(t => t.GetProperty("id").GetString() == first.GetProperty("id").GetString());
        Assert.Equal(first.GetProperty("title").GetString(), loaded.GetProperty("title").GetString());
        Assert.Equal(first.GetProperty("createdAt").GetString(), loaded.GetProperty("createdAt").GetString());
        Assert.Equal(first.GetProperty("status").GetString(), loaded.GetProperty("status").GetString());

        // Every account signs in with the starting password, and task numbers carry on.
        var engineer = await api.SignedInAs("marawan.ali@ist.example");
        var mine = await engineer.GetFromJsonAsync<JsonElement>("/api/data");
        Assert.True(mine.GetProperty("tasks").GetArrayLength() < data.GetProperty("tasks").GetArrayLength());
        var highest = demo.GetProperty("tasks").EnumerateArray().Max(t => int.Parse(t.GetProperty("id").GetString()![4..]));
        var created = await manager.PostAsJsonAsync("/api/tasks", new
        {
            title = "After the reset", description = "A new one.", type = "bug", priority = "medium",
            projectId = "p-fleet-eagle-trans", dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
            assigneeIds = new[] { "u-marawan" }, estimateMinutes = 60, followUpOf = (string?)null,
        });
        var body = await created.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(created.IsSuccessStatusCode, body.ToString());
        Assert.Equal($"IST-{highest + 1}", body.GetProperty("task").GetProperty("id").GetString());
    }

    [Fact]
    public async Task Switch_user_signs_in_without_a_password_in_the_local_copy_only()
    {
        var browser = api.Browser();

        var switched = await browser.PostAsJsonAsync("/api/demo/switch-user", new { userId = "u-admin" });

        Assert.Equal(HttpStatusCode.OK, switched.StatusCode);
        var session = await browser.GetFromJsonAsync<JsonElement>("/api/session");
        Assert.Equal("u-admin", session.GetProperty("user").GetProperty("id").GetString());

        var published = api.WithWebHostBuilder(b => b.UseSetting("Portal:DemoMode", "false")).CreateClient();
        published.DefaultRequestHeaders.Add("X-IST-Client", "portal");
        var refused = await published.PostAsJsonAsync("/api/demo/switch-user", new { userId = "u-admin" });
        Assert.Equal("not-allowed", await refused.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task Nobody_can_list_the_accounts_without_signing_in()
    {
        // The "Switch user" list is for someone signed in (and only with DemoMode).
        var response = await api.Browser().GetAsync("/api/demo/accounts");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
