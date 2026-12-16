using System.Text.Json;
using System.Threading.RateLimiting;
using IstAgilePortal.Api.Controllers;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<PortalDbContext>(options =>
    options.UseSqlServer(
        builder.Configuration.GetConnectionString("Portal")
            ?? throw new InvalidOperationException("ConnectionStrings:Portal is missing.")));

builder.Services.Configure<PortalSessionOptions>(builder.Configuration.GetSection(PortalSessionOptions.Section));
builder.Services.Configure<AccountOptions>(builder.Configuration.GetSection(AccountOptions.Section));
builder.Services.Configure<PortalOptions>(builder.Configuration.GetSection(PortalOptions.Section));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<PortalTime>();
builder.Services.AddScoped<TaskWorkspace>();
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<SessionStore>();
builder.Services.AddScoped<CurrentUser>();
builder.Services.AddScoped<DataScope>();

builder.Services
    .AddAuthentication(SessionAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(SessionAuthenticationHandler.SchemeName, null);
builder.Services.AddAuthorization();

builder.Services
    .AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
        options.JsonSerializerOptions.DictionaryKeyPolicy = null; // role codes stay as they are
    })
    // A body that doesn't fit the request is a "bad-request" code like every other refusal.
    .ConfigureApiBehaviorOptions(options =>
        options.InvalidModelStateResponseFactory = _ =>
            new BadRequestObjectResult(new { code = "bad-request", @params = new Dictionary<string, string>() }));

// Requests are small JSON, except files (1 MB, base64) and pictures. No "Server: Kestrel" banner.
builder.WebHost.ConfigureKestrel(kestrel =>
{
    kestrel.Limits.MaxRequestBodySize = 2 * 1024 * 1024;
    kestrel.AddServerHeader = false;
});

// Signing in and changing a password cost a 600,000-round hash each: at most this many a minute
// from one address (password spraying across many emails, and CPU exhaustion), on top of the
// per-email lockout. Refused with the sign-in page's own "too-many-attempts".
var signInPermit = builder.Configuration.GetValue("Security:SignInPermitPerMinute", 20);
builder.Services.AddRateLimiter(limiter =>
{
    limiter.AddPolicy(SessionController.SignInPolicy, context =>
        RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = signInPermit, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    limiter.OnRejected = (context, cancel) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        return new ValueTask(context.HttpContext.Response.WriteAsJsonAsync(
            new { code = "too-many-attempts", @params = new Dictionary<string, string>() }, cancel));
    };
});

var app = builder.Build();

// The testing shortcuts sign people in without a password: never outside the local copy.
if (app.Configuration.GetValue<bool>("Portal:DemoMode") && !app.Environment.IsDevelopment())
    throw new InvalidOperationException("Portal:DemoMode is only for the Development environment.");

app.Use((context, next) =>
{
    // The API's answers are data, never pages: no sniffing, no framing, no caching of private data.
    // Set as the answer starts, so refusals (which ApiErrorMiddleware writes afresh) have them too.
    context.Response.OnStarting(() =>
    {
        var headers = context.Response.Headers;
        headers.XContentTypeOptions = "nosniff";
        headers.XFrameOptions = "DENY";
        headers.CacheControl = "no-store";
        headers["Referrer-Policy"] = "no-referrer";
        headers.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
        return Task.CompletedTask;
    });
    return next();
});
app.UseMiddleware<ApiErrorMiddleware>();
// Outside the local copy the demo routes don't exist: refused before anything reads their body.
var demoMode = app.Configuration.GetValue<bool>("Portal:DemoMode");
app.Use((context, next) =>
    !demoMode && context.Request.Path.StartsWithSegments("/api/demo") ? throw new ApiException("not-allowed") : next());
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseMiddleware<RequireClientHeaderMiddleware>();
app.UseAuthentication();
app.UseMiddleware<RequirePasswordChosenMiddleware>();
app.UseAuthorization();
app.UseRateLimiter();
app.MapControllers();
app.MapGet("/api/health", () => Results.Ok(new { status = "ok" }));

app.Run();

/// <summary>Visible to the integration tests (WebApplicationFactory).</summary>
public partial class Program;
