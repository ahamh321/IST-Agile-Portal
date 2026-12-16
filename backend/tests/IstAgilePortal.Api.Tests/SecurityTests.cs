using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Security regression tests from the audit (quality-assurance/security): every route needs a
/// session and the client header, error answers keep the security headers, sign-in is rate
/// limited, the demo routes refuse before reading anything outside the local copy, and nothing
/// a caller adds to a body can change their role, email or permissions.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class SecurityTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";

    /// <summary>Routes anyone may call: signing in and out, the health check, the demo shortcuts (refused outside the local copy).</summary>
    private static readonly HashSet<string> Anonymous =
    [
        "POST api/session", "DELETE api/session", "GET api/health",
        "POST api/demo/switch-user", "POST api/demo/reset",
    ];

    private List<(string Method, string Template)> Routes() =>
        api.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .OfType<RouteEndpoint>()
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"])
                .Select(m => (m, e.RoutePattern.RawText!.TrimStart('/'))))
            .Distinct()
            .ToList();

    private static string Concrete(string template) =>
        System.Text.RegularExpressions.Regex.Replace(template, @"\{[^}]+\}", "qa-x");

    private static HttpRequestMessage Request(string method, string template, bool clientHeader)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), "/" + Concrete(template));
        if (clientHeader) request.Headers.Add("X-IST-Client", "portal");
        if (method is "POST" or "PUT") request.Content = new StringContent("{}", Encoding.UTF8, "application/json");
        return request;
    }

    [Fact]
    public async Task Every_route_except_signing_in_needs_a_session()
    {
        var routes = Routes();
        Assert.True(routes.Count > 80, $"only {routes.Count} routes found");
        var client = api.CreateClient();
        var open = new List<string>();
        foreach (var (method, template) in routes)
        {
            if (Anonymous.Contains($"{method} {template}")) continue;
            var response = await client.SendAsync(Request(method, template, clientHeader: true));
            if (response.StatusCode != HttpStatusCode.Unauthorized) open.Add($"{method} {template} → {(int)response.StatusCode}");
        }
        Assert.Empty(open);
    }

    [Fact]
    public async Task Every_change_without_the_client_header_is_refused_even_when_signed_in()
    {
        // Signed in (the header only on that request), then every change without it.
        var admin = api.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { HandleCookies = true });
        var signIn = new HttpRequestMessage(HttpMethod.Post, "/api/session") { Content = JsonContent.Create(new { email = Admin, password = "123456" }) };
        signIn.Headers.Add("X-IST-Client", "portal");
        Assert.Equal(HttpStatusCode.OK, (await admin.SendAsync(signIn)).StatusCode);
        var passed = new List<string>();
        foreach (var (method, template) in Routes().Where(r => r.Method is not ("GET" or "HEAD" or "OPTIONS")))
        {
            var response = await admin.SendAsync(Request(method, template, clientHeader: false));
            if (response.StatusCode != HttpStatusCode.Forbidden || await response.ErrorCode(HttpStatusCode.Forbidden) != "not-allowed")
                passed.Add($"{method} {template} → {(int)response.StatusCode}");
        }
        Assert.Empty(passed);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/session")).StatusCode);
    }

    [Fact]
    public async Task Error_answers_keep_the_security_headers()
    {
        var response = await api.CreateClient().GetAsync("/api/data");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("nosniff", string.Join(",", response.Headers.GetValues("X-Content-Type-Options")));
        Assert.Equal("no-store", response.Headers.CacheControl?.ToString());
        Assert.Contains("default-src 'none'", string.Join(",", response.Content.Headers.TryGetValues("Content-Security-Policy", out var v) ? v : response.Headers.GetValues("Content-Security-Policy")));
    }

    [Fact]
    public async Task The_server_software_is_not_named()
    {
        var response = await api.CreateClient().GetAsync("/api/health");
        Assert.False(response.Headers.Contains("Server"));
    }

    [Fact]
    public async Task Sign_in_is_rate_limited_per_client()
    {
        using var limited = api.WithWebHostBuilder(b => b.UseSetting("Security:SignInPermitPerMinute", "3"));
        var client = limited.CreateClient();
        client.DefaultRequestHeaders.Add("X-IST-Client", "portal");
        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 5; i++)
            codes.Add((await client.PostAsJsonAsync("/api/session", new { email = $"rate{i}@nowhere.test", password = "Wrong-pass1" })).StatusCode);
        Assert.Equal([HttpStatusCode.BadRequest, HttpStatusCode.BadRequest, HttpStatusCode.BadRequest], codes.Take(3));
        var refused = await client.PostAsJsonAsync("/api/session", new { email = "rate9@nowhere.test", password = "Wrong-pass1" });
        Assert.Equal("too-many-attempts", await refused.ErrorCode(HttpStatusCode.TooManyRequests));
    }

    [Fact]
    public async Task Outside_the_local_copy_the_demo_routes_refuse_before_reading_the_body()
    {
        using var published = api.WithWebHostBuilder(b => b.UseSetting("Portal:DemoMode", "false"));
        var client = published.CreateClient();
        client.DefaultRequestHeaders.Add("X-IST-Client", "portal");
        var reset = await client.PostAsync("/api/demo/reset", new StringContent("{ not json", Encoding.UTF8, "application/json"));
        Assert.Equal("not-allowed", await reset.ErrorCode(HttpStatusCode.Forbidden));
        var accounts = await client.GetAsync("/api/demo/accounts");
        Assert.Equal("not-allowed", await accounts.ErrorCode(HttpStatusCode.Forbidden));
    }

    [Fact]
    public async Task A_profile_update_cannot_change_role_email_or_permissions()
    {
        var karim = await api.SignedInAs("karim.ehab@ist.example");
        var before = (await karim.GetFromJsonAsync<System.Text.Json.JsonElement>("/api/session")).GetProperty("user");
        var response = await karim.PutAsJsonAsync("/api/account/profile", new
        {
            name = before.GetProperty("name").GetString(), phone = "+20 100 000 0001",
            role = "admin", email = "evil@evil.test", isActive = true, permissions = new[] { "rbac.manage" }, mustChangePassword = false,
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var after = (await karim.GetFromJsonAsync<System.Text.Json.JsonElement>("/api/session")).GetProperty("user");
        Assert.Equal(before.GetProperty("role").GetString(), after.GetProperty("role").GetString());
        Assert.Equal("karim.ehab@ist.example", after.GetProperty("email").GetString());
        Assert.DoesNotContain("rbac.manage", after.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));
    }

    [Fact]
    public async Task Made_up_and_tampered_session_tokens_are_refused()
    {
        var client = api.CreateClient();
        foreach (var token in new[] { new string('A', 43), "short", "' OR 1=1 --", new string('x', 5000) })
        {
            var request = new HttpRequestMessage(HttpMethod.Get, "/api/data");
            request.Headers.Add("Cookie", $"ist_session={Uri.EscapeDataString(token)}");
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(request)).StatusCode);
        }
    }
}
