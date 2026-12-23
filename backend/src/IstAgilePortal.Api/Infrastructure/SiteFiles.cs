using System.Text.RegularExpressions;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace IstAgilePortal.Api.Infrastructure;

/// <summary>
/// The published site is one IIS site: the frontend's build sits in the API's wwwroot, and the API
/// serves it. Every address that doesn't start with /api is the website's: a file of the build, or
/// else (a link such as /tasks/IST-1004, or a refresh) index.html, so the frontend's router opens it.
/// Without a wwwroot/index.html (the local copy, the tests) nothing changes.
/// </summary>
public static partial class SiteFiles
{
    /// <summary>The frontend's headers (they were its web.config's): the site is a page, the API data.</summary>
    private const string ContentSecurityPolicy =
        "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; img-src 'self' data: blob:; " +
        "font-src 'self' https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
        "connect-src 'self'; frame-src 'none'; media-src 'none'; worker-src 'self'; manifest-src 'self'";

    /// <summary>The build's file names carry a hash of their content (main-S5SQRIXT.js,
    /// chunk-0Wyu-iTf.js), so a file of that name never changes.</summary>
    [GeneratedRegex(@"^/[A-Za-z0-9_]+-[A-Za-z0-9_-]{8}\.(js|css|mjs)$")]
    private static partial Regex HashedName();

    public static bool IsSitePath(PathString path) => !path.StartsWithSegments("/api");

    /// <summary>Serves the website when the API has a wwwroot with an index.html.</summary>
    public static void UseSite(this WebApplication app)
    {
        var files = app.Environment.WebRootFileProvider;
        if (!files.GetFileInfo("index.html").Exists) return;
        var hsts = !app.Environment.IsDevelopment();

        app.UseWhen(context => IsSitePath(context.Request.Path), site =>
        {
            site.Use((context, next) =>
            {
                context.Response.OnStarting(() =>
                {
                    var headers = context.Response.Headers;
                    headers.XContentTypeOptions = "nosniff";
                    headers.XFrameOptions = "DENY";
                    headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
                    headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()";
                    headers["Cross-Origin-Opener-Policy"] = "same-origin";
                    headers["Cross-Origin-Resource-Policy"] = "same-origin";
                    headers["X-Permitted-Cross-Domain-Policies"] = "none";
                    headers.ContentSecurityPolicy = ContentSecurityPolicy;
                    if (hsts && context.Request.IsHttps) headers.StrictTransportSecurity = "max-age=31536000";
                    // A new version shows at once: index.html (and anything unhashed) is checked
                    // every time; the hashed files are kept, since a new build gives new names.
                    if (!headers.ContainsKey("Cache-Control"))
                        headers.CacheControl = HashedName().IsMatch(context.Request.Path.Value ?? "")
                            ? "public, max-age=31536000, immutable"
                            : "no-cache";
                    return Task.CompletedTask;
                });
                return next();
            });
            site.UseDefaultFiles();
            site.UseStaticFiles(new StaticFileOptions { ContentTypeProvider = new FileExtensionContentTypeProvider() });
            // Not a file: one of the frontend's own addresses. Only for pages (GET or HEAD, no
            // extension); anything else goes on, and the API answers it (a JSON 404).
            site.Use(async (context, next) =>
            {
                var request = context.Request;
                if ((HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method))
                    && !Path.HasExtension(request.Path.Value))
                {
                    await SendIndex(context, files);
                    return;
                }
                await next();
            });
        });
    }

    private static async Task SendIndex(HttpContext context, IFileProvider files)
    {
        var index = files.GetFileInfo("index.html");
        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.ContentType = "text/html; charset=utf-8";
        context.Response.ContentLength = index.Length;
        if (HttpMethods.IsHead(context.Request.Method)) return;
        await context.Response.SendFileAsync(index);
    }
}
