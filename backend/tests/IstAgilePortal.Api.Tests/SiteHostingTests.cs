using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The published site is one IIS site: the frontend's build in the API's wwwroot, served by the
/// API. Every address outside /api is the website's; /api stays the API's, with its own answers.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SiteHostingTests(PortalApiFactory api) : IDisposable
{
    private const string Index = "<!doctype html><html><head><title>IST-Projects</title></head><body><app-root></app-root></body></html>";
    private readonly string root = Directory.CreateTempSubdirectory("ist-site-").FullName;

    private HttpClient Site()
    {
        File.WriteAllText(Path.Combine(root, "index.html"), Index);
        File.WriteAllText(Path.Combine(root, "main-S5SQRIXT.js"), "console.log('app');");
        File.WriteAllText(Path.Combine(root, "chunk-0Wyu-iTf.js"), "export {};");
        File.WriteAllText(Path.Combine(root, "favicon.ico"), "icon");
        var hosted = api.WithWebHostBuilder(builder => builder.UseSetting(WebHostDefaults.WebRootKey, root));
        return hosted.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false });
    }

    public void Dispose() => Directory.Delete(root, recursive: true);

    [Fact]
    public async Task The_home_page_and_the_frontends_links_open_the_website()
    {
        var site = Site();
        foreach (var address in new[] { "/", "/tasks/IST-1004", "/master-data/people", "/account/password?x=1" })
        {
            var answer = await site.GetAsync(address);
            Assert.Equal(HttpStatusCode.OK, answer.StatusCode);
            Assert.Equal("text/html", answer.Content.Headers.ContentType?.MediaType);
            Assert.Equal(Index, await answer.Content.ReadAsStringAsync());
            // A page, with the website's headers, checked again each time so a new version shows.
            Assert.Contains("frame-ancestors 'none'", answer.Headers.GetValues("Content-Security-Policy").Single());
            Assert.Contains("connect-src 'self'", answer.Headers.GetValues("Content-Security-Policy").Single());
            Assert.Equal("DENY", answer.Headers.GetValues("X-Frame-Options").Single());
            Assert.Equal("nosniff", answer.Headers.GetValues("X-Content-Type-Options").Single());
            Assert.True(answer.Headers.CacheControl?.NoCache);
        }
    }

    [Fact]
    public async Task The_builds_files_are_served_and_its_hashed_files_kept()
    {
        var site = Site();
        var script = await site.GetAsync("/main-S5SQRIXT.js");
        Assert.Equal(HttpStatusCode.OK, script.StatusCode);
        Assert.Equal("text/javascript", script.Content.Headers.ContentType?.MediaType);
        Assert.Equal("console.log('app');", await script.Content.ReadAsStringAsync());
        Assert.Equal(TimeSpan.FromDays(365), script.Headers.CacheControl?.MaxAge);

        Assert.Equal(TimeSpan.FromDays(365), (await site.GetAsync("/chunk-0Wyu-iTf.js")).Headers.CacheControl?.MaxAge);
        // Files without a hash in their name are checked again each time.
        var icon = await site.GetAsync("/favicon.ico");
        Assert.Equal(HttpStatusCode.OK, icon.StatusCode);
        Assert.True(icon.Headers.CacheControl?.NoCache);
        // A missing file is missing, not the home page.
        Assert.Equal(HttpStatusCode.NotFound, (await site.GetAsync("/missing-file.js")).StatusCode);
    }

    [Fact]
    public async Task The_api_keeps_its_own_answers_and_headers()
    {
        var site = Site();
        var health = await site.GetAsync("/api/health");
        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.Equal("application/json", health.Content.Headers.ContentType?.MediaType);
        Assert.Equal("default-src 'none'; frame-ancestors 'none'", health.Headers.GetValues("Content-Security-Policy").Single());

        // Signed out, data is refused with the API's code; an unknown API address isn't the website.
        Assert.Equal("sign-in-required", await (await site.GetAsync("/api/data")).ErrorCode(HttpStatusCode.Unauthorized));
        var unknown = await site.GetAsync("/api/no-such-route");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.NotEqual(Index, await unknown.Content.ReadAsStringAsync());
    }
}
