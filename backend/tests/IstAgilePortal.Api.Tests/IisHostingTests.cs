using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The published site runs the API as the IIS application at /api. IIS hands that over as the
/// request's PathBase and passes only the rest (/tasks) as its path; the API must still answer.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class IisHostingTests(PortalApiFactory api)
{
    /// <summary>What IIS does for an application at /api.</summary>
    private sealed class IisApplicationAtApi : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((context, call) =>
            {
                if (context.Request.Path.StartsWithSegments("/api", out var rest))
                {
                    context.Request.PathBase = "/api";
                    context.Request.Path = rest;
                }
                return call();
            });
            next(app);
        };
    }

    [Fact]
    public async Task The_api_answers_behind_IIS_at_slash_api()
    {
        var hosted = api.WithWebHostBuilder(builder =>
            builder.ConfigureServices(services => services.AddTransient<IStartupFilter, IisApplicationAtApi>()));
        var browser = hosted.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true, AllowAutoRedirect = false });
        browser.DefaultRequestHeaders.Add("X-IST-Client", "portal");

        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/api/health")).StatusCode);
        // Signed out, the data is refused with the API's own code, not a missing route.
        Assert.Equal("sign-in-required", await (await browser.GetAsync("/api/data")).ErrorCode(HttpStatusCode.Unauthorized));

        var signIn = await browser.PostAsJsonAsync("/api/session", new { email = "admin@ist.example", password = "123456" });
        Assert.Equal(HttpStatusCode.OK, signIn.StatusCode);
        var data = await browser.GetFromJsonAsync<JsonElement>("/api/data");
        Assert.True(data.GetProperty("users").GetArrayLength() > 0);
        // An unknown task is the API's "not found", answered as JSON.
        Assert.Equal("task-not-found", await (await browser.PostAsJsonAsync("/api/tasks/IST-999999/comments", new { text = "x" })).ErrorCode(HttpStatusCode.NotFound));
    }
}
