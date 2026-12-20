using System.Net;
using System.Net.Http.Headers;
using System.Net.Mail;
using System.Text;
using System.Text.Json;
using IstAgilePortal.Api.Data;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Email;

/// <summary>Sends one email from the outbox, or throws (the job then tries again later).</summary>
public interface IEmailSender
{
    Task SendAsync(OutboxEmail email, CancellationToken cancellationToken);
}

public static class EmailSenders
{
    /// <summary>The sender for Email:Mode. With email off nothing is queued, so nothing is sent.</summary>
    public static IEmailSender Create(IServiceProvider services)
    {
        var options = services.GetRequiredService<IOptions<EmailOptions>>();
        return options.Value.NormalizedMode switch
        {
            "smtp" => new SmtpEmailSender(options),
            "graph" => new GraphEmailSender(services.GetRequiredService<IHttpClientFactory>(), options, TimeProvider.System),
            _ => new FolderEmailSender(options, services.GetRequiredService<IWebHostEnvironment>()),
        };
    }
}

/// <summary>
/// The local copy's: each email becomes an .eml file (Outlook opens it) in Email:Folder, so testing
/// never emails real people.
/// </summary>
public sealed class FolderEmailSender(IOptions<EmailOptions> options, IWebHostEnvironment environment) : IEmailSender
{
    public async Task SendAsync(OutboxEmail email, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        var folder = Path.IsPathRooted(settings.Folder) ? settings.Folder : Path.Combine(environment.ContentRootPath, settings.Folder);
        Directory.CreateDirectory(folder);
        var from = string.IsNullOrWhiteSpace(settings.From) ? "no-reply@localhost" : settings.From;
        var body = Convert.ToBase64String(Encoding.UTF8.GetBytes(email.BodyHtml), Base64FormattingOptions.InsertLineBreaks);
        var eml = new StringBuilder()
            .Append($"From: {Header(settings.FromName)} <{from}>\r\n")
            .Append($"To: <{email.ToEmail}>\r\n")
            .Append($"Subject: {Header(email.Subject)}\r\n")
            .Append($"Date: {email.CreatedAt:R}\r\n")
            .Append("MIME-Version: 1.0\r\n")
            .Append("Content-Type: text/html; charset=utf-8\r\n")
            .Append("Content-Transfer-Encoding: base64\r\n\r\n")
            .Append(body).Append("\r\n")
            .ToString();
        var name = $"{email.CreatedAt:yyyyMMdd-HHmmss}-{email.Id}-{email.Kind}.eml";
        await File.WriteAllTextAsync(Path.Combine(folder, name), eml, Encoding.ASCII, cancellationToken);
    }

    /// <summary>A header value in UTF-8 (RFC 2047), so Arabic survives.</summary>
    private static string Header(string value) => $"=?utf-8?B?{Convert.ToBase64String(Encoding.UTF8.GetBytes(value))}?=";
}

/// <summary>Exchange on the company's own server, or any SMTP relay.</summary>
public sealed class SmtpEmailSender(IOptions<EmailOptions> options) : IEmailSender
{
    public async Task SendAsync(OutboxEmail email, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        using var message = new MailMessage
        {
            From = new MailAddress(settings.From, settings.FromName, Encoding.UTF8),
            Subject = email.Subject,
            SubjectEncoding = Encoding.UTF8,
            HeadersEncoding = Encoding.UTF8,
        };
        message.To.Add(new MailAddress(email.ToEmail));
        message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(email.BodyText, Encoding.UTF8, "text/plain"));
        message.AlternateViews.Add(AlternateView.CreateAlternateViewFromString(email.BodyHtml, Encoding.UTF8, "text/html"));
        using var client = new SmtpClient(settings.Smtp.Host, settings.Smtp.Port) { EnableSsl = settings.Smtp.EnableSsl, Timeout = 30_000 };
        if (!string.IsNullOrEmpty(settings.Smtp.Username))
            client.Credentials = new NetworkCredential(settings.Smtp.Username, settings.Smtp.Password);
        await client.SendMailAsync(message, cancellationToken);
    }
}

/// <summary>
/// Microsoft 365 (Outlook online), through Microsoft Graph's sendMail as Email:From, with an app
/// registration's client credentials. Its access token is kept until shortly before it expires.
/// </summary>
public sealed class GraphEmailSender(IHttpClientFactory http, IOptions<EmailOptions> options, TimeProvider clock) : IEmailSender
{
    private readonly SemaphoreSlim tokenLock = new(1, 1);
    private string? token;
    private DateTimeOffset tokenExpires;

    public async Task SendAsync(OutboxEmail email, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        var client = http.CreateClient("graph");
        client.Timeout = TimeSpan.FromSeconds(30);
        var payload = new
        {
            message = new
            {
                subject = email.Subject,
                body = new { contentType = "HTML", content = email.BodyHtml },
                toRecipients = new[] { new { emailAddress = new { address = email.ToEmail } } },
            },
            saveToSentItems = false,
        };
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"https://graph.microsoft.com/v1.0/users/{Uri.EscapeDataString(settings.From)}/sendMail")
        {
            Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await TokenAsync(client, cancellationToken));
        using var response = await client.SendAsync(request, cancellationToken);
        if (response.StatusCode == HttpStatusCode.Unauthorized) token = null;
        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException($"Graph sendMail: {(int)response.StatusCode} {await Short(response, cancellationToken)}");
    }

    private async Task<string> TokenAsync(HttpClient client, CancellationToken cancellationToken)
    {
        await tokenLock.WaitAsync(cancellationToken);
        try
        {
            if (token is not null && clock.GetUtcNow() < tokenExpires) return token;
            var graph = options.Value.Graph;
            using var response = await client.PostAsync(
                $"https://login.microsoftonline.com/{Uri.EscapeDataString(graph.TenantId)}/oauth2/v2.0/token",
                new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["client_id"] = graph.ClientId,
                    ["client_secret"] = graph.ClientSecret,
                    ["scope"] = "https://graph.microsoft.com/.default",
                    ["grant_type"] = "client_credentials",
                }), cancellationToken);
            if (!response.IsSuccessStatusCode)
                throw new InvalidOperationException($"Graph sign-in: {(int)response.StatusCode} {await Short(response, cancellationToken)}");
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            token = json.RootElement.GetProperty("access_token").GetString();
            var seconds = json.RootElement.TryGetProperty("expires_in", out var expires) ? expires.GetInt32() : 3600;
            tokenExpires = clock.GetUtcNow().AddSeconds(Math.Max(60, seconds - 300));
            return token!;
        }
        finally
        {
            tokenLock.Release();
        }
    }

    /// <summary>The start of an error answer, for the outbox's LastError (never the secret: it's only sent).</summary>
    private static async Task<string> Short(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var body = await response.Content.ReadAsStringAsync(cancellationToken);
        return body.Length > 300 ? body[..300] : body;
    }
}
