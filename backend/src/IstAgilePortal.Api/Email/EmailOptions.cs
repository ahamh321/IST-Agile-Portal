namespace IstAgilePortal.Api.Email;

/// <summary>
/// Settings section "Email": whether and how emails go out. Off by default, so nothing is sent
/// until the server's settings say how. The local copy writes them to a folder instead.
/// </summary>
public sealed class EmailOptions
{
    public const string Section = "Email";

    /// <summary>Off (nothing is queued), Folder (written as .eml files), Smtp (Exchange) or Graph (Microsoft 365).</summary>
    public string Mode { get; set; } = "Off";

    /// <summary>The site's address, for the links in the emails: https://istproject.istegy.com</summary>
    public string SiteUrl { get; set; } = "";

    /// <summary>The mailbox the emails come from, such as ist-projects@istegy.com.</summary>
    public string From { get; set; } = "";

    public string FromName { get; set; } = "IST-Projects";

    /// <summary>Folder mode: where the .eml files go (relative to the API's folder).</summary>
    public string Folder { get; set; } = "emails";

    /// <summary>Whether the background job runs (the tests run it by hand).</summary>
    public bool WorkerEnabled { get; set; } = true;

    /// <summary>How often the background job looks for reminders and emails to send.</summary>
    public int IntervalSeconds { get; set; } = 300;

    /// <summary>The most emails sent in one run.</summary>
    public int BatchSize { get; set; } = 20;

    /// <summary>How long sent (or given up) emails are kept before they're deleted.</summary>
    public int KeepDays { get; set; } = 90;

    public SmtpSettings Smtp { get; set; } = new();
    public GraphSettings Graph { get; set; } = new();

    public sealed class SmtpSettings
    {
        public string Host { get; set; } = "";
        public int Port { get; set; } = 587;
        public bool EnableSsl { get; set; } = true;
        /// <summary>Leave empty for a relay that needs no sign-in.</summary>
        public string Username { get; set; } = "";
        public string Password { get; set; } = "";
    }

    /// <summary>A Microsoft Entra app registration allowed to send as <see cref="From"/> (Mail.Send).</summary>
    public sealed class GraphSettings
    {
        public string TenantId { get; set; } = "";
        public string ClientId { get; set; } = "";
        public string ClientSecret { get; set; } = "";
    }

    public string NormalizedMode => Mode.Trim().ToLowerInvariant();

    /// <summary>Whether emails are queued and sent: a mode other than Off, with what it needs.</summary>
    public bool Enabled => NormalizedMode != "off" && Problem() is null;

    /// <summary>What's missing for the chosen mode, or null. Program.cs logs it at start.</summary>
    public string? Problem()
    {
        var mode = NormalizedMode;
        if (mode == "off") return null;
        if (mode is not ("folder" or "smtp" or "graph")) return $"Email:Mode '{Mode}' is unknown (Off, Folder, Smtp or Graph).";
        if (!Uri.TryCreate(SiteUrl, UriKind.Absolute, out var site) || site.Scheme is not ("http" or "https"))
            return "Email:SiteUrl must be the site's address, such as https://istproject.istegy.com.";
        if (mode == "folder") return null;
        if (string.IsNullOrWhiteSpace(From)) return "Email:From must be the mailbox the emails come from.";
        if (mode == "smtp" && string.IsNullOrWhiteSpace(Smtp.Host)) return "Email:Smtp:Host is missing.";
        if (mode == "graph" && (string.IsNullOrWhiteSpace(Graph.TenantId) || string.IsNullOrWhiteSpace(Graph.ClientId) ||
                                string.IsNullOrWhiteSpace(Graph.ClientSecret)))
            return "Email:Graph needs TenantId, ClientId and ClientSecret.";
        return null;
    }
}
