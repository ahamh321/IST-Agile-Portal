using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace IstAgilePortal.Api.Infrastructure;

/// <summary>
/// A refusal. It carries a code (the frontend's ErrorCode, such as "email-taken"), never English
/// text: the frontend turns the code into a message in the user's language.
/// </summary>
public sealed class ApiException(string code, IReadOnlyDictionary<string, string>? parameters = null)
    : Exception(code)
{
    public string Code { get; } = code;
    public IReadOnlyDictionary<string, string> Parameters { get; } =
        parameters ?? new Dictionary<string, string>();

    public static ApiException With(string code, string key, string value) =>
        new(code, new Dictionary<string, string> { [key] = value });

    public static ApiException With(string code, params (string Key, string Value)[] values) =>
        new(code, values.ToDictionary(pair => pair.Key, pair => pair.Value));

    /// <summary>The HTTP status that goes with a code.</summary>
    public int Status => Code switch
    {
        "sign-in-required" => StatusCodes.Status401Unauthorized,
        "not-allowed" or "admin-only" or "admin-account" or "managers-admin-only" or "own-account"
            or "password-change-required" or "override-not-allowed" or "original-admin-fixed"
            => StatusCodes.Status403Forbidden,
        _ when Code.EndsWith("-not-found") || Code == "not-found" => StatusCodes.Status404NotFound,
        "too-many-attempts" => StatusCodes.Status429TooManyRequests,
        "stale-data" => StatusCodes.Status409Conflict,
        _ => StatusCodes.Status400BadRequest,
    };
}

/// <summary>Turns refusals into <c>{ "code": "...", "params": { } }</c> with the matching status.</summary>
public sealed class ApiErrorMiddleware(RequestDelegate next, ILogger<ApiErrorMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (ApiException error)
        {
            await Write(context, error.Status, error.Code, error.Parameters);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Someone else changed the same row first: the page reloads and tries again.
            await Write(context, StatusCodes.Status409Conflict, "stale-data", null);
        }
        catch (DbUpdateException error) when (IsUniqueViolation(error))
        {
            // Two requests passed the same check at the same moment and the database's own rule (one task in
            // progress per person, one active sprint, one daily update a day…) stopped the second: the same
            // answer as above, so the page reloads and the person sees the state that won.
            await Write(context, StatusCodes.Status409Conflict, "stale-data", null);
        }
        catch (BadHttpRequestException error)
        {
            await Write(context, error.StatusCode, "bad-request", null);
        }
        catch (JsonException)
        {
            await Write(context, StatusCodes.Status400BadRequest, "bad-request", null);
        }
        catch (Exception error) when (!context.Response.HasStarted)
        {
            // Never send the details (stack traces, SQL) to the browser: they go to the log.
            logger.LogError(error, "Unhandled error for {Method} {Path}", context.Request.Method, context.Request.Path);
            await Write(context, StatusCodes.Status500InternalServerError, "server-error", null);
        }
    }

    /// <summary>SQL Server's "duplicate key" errors: 2601 (unique index), 2627 (unique or primary key constraint).</summary>
    private static bool IsUniqueViolation(DbUpdateException error) =>
        error.InnerException is Microsoft.Data.SqlClient.SqlException { Number: 2601 or 2627 };

    private static Task Write(HttpContext context, int status, string code, IReadOnlyDictionary<string, string>? parameters)
    {
        context.Response.Clear();
        context.Response.StatusCode = status;
        return context.Response.WriteAsJsonAsync(new { code, @params = parameters ?? new Dictionary<string, string>() });
    }
}
