using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The real API on a test database of its own (ISTAgilePortal_Tests), created from the same
/// scripts as the real one (database/scripts). Set ISTPORTAL_TEST_SERVER to use another server
/// than .\SQLEXPRESS.
/// </summary>
public class PortalApiFactory : WebApplicationFactory<Program>
{
    private const string MainDatabase = "ISTAgilePortal_Tests";
    private static readonly string SqlServer = Environment.GetEnvironmentVariable("ISTPORTAL_TEST_SERVER") ?? @".\SQLEXPRESS";
    public static readonly string ConnectionString = ConnectionFor(MainDatabase);

    private readonly string database;

    public PortalApiFactory() : this(MainDatabase) { }

    /// <summary>A factory on a database of its own, for tests that replace everything.</summary>
    protected PortalApiFactory(string database)
    {
        this.database = database;
        RecreateDatabase(database);
    }

    public string Connection => ConnectionFor(database);

    /// <summary>Where the tests' emails are written (Email:Mode Folder).</summary>
    public static readonly string EmailFolder = Path.Combine(AppContext.BaseDirectory, "emails");

    private static string ConnectionFor(string name) =>
        $"Server={SqlServer};Database={name};Integrated Security=True;TrustServerCertificate=True;Encrypt=True";

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("ConnectionStrings:Portal", Connection);
        builder.UseSetting("Sessions:SecureCookie", "false");
        // Every test signs in from the same address; SecurityTests checks the limit itself.
        builder.UseSetting("Security:SignInPermitPerMinute", "100000");
        // Emails are written to a folder beside the test build, and the tests run the job themselves.
        builder.UseSetting("Email:Mode", "Folder");
        builder.UseSetting("Email:Folder", EmailFolder);
        builder.UseSetting("Email:SiteUrl", "http://localhost");
        builder.UseSetting("Email:WorkerEnabled", "false");
    }

    /// <summary>A browser: keeps its cookies, and sends the X-IST-Client header with every request.</summary>
    public HttpClient Browser()
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true, AllowAutoRedirect = false });
        client.DefaultRequestHeaders.Add("X-IST-Client", "portal");
        return client;
    }

    public async Task<HttpClient> SignedInAs(string email, string password = "123456")
    {
        var browser = Browser();
        var response = await browser.PostAsJsonAsync("/api/session", new { email, password });
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{email}: {await response.Content.ReadAsStringAsync()}");
        return browser;
    }

    /// <summary>Runs SQL on the test database (to set up or check a case).</summary>
    public static Task<object?> ScalarAsync(string sql) => ScalarAsync(ConnectionString, sql);

    public static async Task<object?> ScalarAsync(string connectionString, string sql)
    {
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new SqlCommand(sql, connection);
        return await command.ExecuteScalarAsync();
    }

    private static void RecreateDatabase(string database)
    {
        var scripts = FindScripts();
        var connection = ConnectionFor(database);
        var master = new SqlConnectionStringBuilder(connection) { InitialCatalog = "master" }.ConnectionString;
        Run(master, $"IF DB_ID(N'{database}') IS NOT NULL BEGIN ALTER DATABASE [{database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{database}]; END");
        Run(master, File.ReadAllText(Path.Combine(scripts, "01-create-database.sql")).Replace("ISTAgilePortal", database));
        SqlConnection.ClearAllPools();
        foreach (var name in new[] { "02-schema.sql", "03-reference-data.sql", "04-starting-data.sql" })
            Run(connection, File.ReadAllText(Path.Combine(scripts, name)));
        // The starting accounts must choose a password before changing anything; the tests act as
        // people who already have (SessionTests checks the rule with a new account).
        Run(connection, "UPDATE dbo.Users SET MustChangePassword = 0");
    }

    private static void Run(string connectionString, string sql)
    {
        using var connection = new SqlConnection(connectionString);
        connection.Open();
        foreach (var batch in Regex.Split(sql, @"^\s*GO\s*$", RegexOptions.Multiline | RegexOptions.IgnoreCase))
        {
            if (string.IsNullOrWhiteSpace(batch)) continue;
            using var command = new SqlCommand(batch, connection) { CommandTimeout = 300 };
            command.ExecuteNonQuery();
        }
    }

    private static string FindScripts()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "database", "scripts");
            if (Directory.Exists(candidate)) return candidate;
        }
        throw new DirectoryNotFoundException("database/scripts not found above the test folder.");
    }
}

/// <summary>All API tests share one database, so they run one after another.</summary>
[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<PortalApiFactory>
{
    public const string Name = "api";
}

public static class Responses
{
    public sealed record ErrorBody(string Code);

    /// <summary>The refusal's code, after checking the status.</summary>
    public static async Task<string> ErrorCode(this HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<ErrorBody>();
        return body!.Code;
    }
}
