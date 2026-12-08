using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Workflow;

/// <summary>Settings section "Portal".</summary>
public sealed class PortalOptions
{
    public const string Section = "Portal";

    /// <summary>
    /// The office's time zone (IANA or Windows id). "Today", due dates and working hours are the
    /// office's, the way the browser's local time was for the mock API.
    /// </summary>
    public string TimeZone { get; set; } = "Africa/Cairo";

    /// <summary>
    /// The local copy's testing shortcuts: "Switch user" without a password, "Reset demo data"
    /// and the demo accounts on the sign-in page. Never on in production (Program.cs refuses).
    /// </summary>
    public bool DemoMode { get; set; }
}

/// <summary>Now, today and the office's working hours.</summary>
public sealed class PortalTime(TimeProvider clock, IOptions<PortalOptions> options)
{
    private readonly TimeZoneInfo zone = TimeZoneInfo.FindSystemTimeZoneById(options.Value.TimeZone);

    /// <summary>Now, to the millisecond: what datetime2(3) keeps and toISOString() writes.</summary>
    public DateTime UtcNow
    {
        get
        {
            var now = clock.GetUtcNow().UtcDateTime;
            return now.AddTicks(-(now.Ticks % TimeSpan.TicksPerMillisecond));
        }
    }

    public DateTime LocalNow => TimeZoneInfo.ConvertTimeFromUtc(UtcNow, zone);

    /// <summary>Today in the office (the frontend's todayKey()).</summary>
    public DateOnly Today => DateOnly.FromDateTime(LocalNow);

    /// <summary>
    /// Working minutes between two UTC times: only on working days, between the start and end of
    /// the working day, in the office's time zone (time-tracking.ts, workingMinutesBetween).
    /// </summary>
    public double WorkingMinutesBetween(DateTime fromUtc, DateTime toUtc, IReadOnlyCollection<int> days, TimeOnly start, TimeOnly end)
    {
        if (toUtc <= fromUtc || end <= start || days.Count == 0) return 0;
        var total = TimeSpan.Zero;
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(fromUtc, zone));
        var lastDay = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(toUtc, zone));
        for (; day <= lastDay; day = day.AddDays(1))
        {
            if (!days.Contains((int)day.DayOfWeek)) continue;
            var open = ToUtc(day.ToDateTime(start));
            var close = ToUtc(day.ToDateTime(end));
            if (open < fromUtc) open = fromUtc;
            if (close > toUtc) close = toUtc;
            if (close > open) total += close - open;
        }
        return total.TotalMinutes;
    }

    private DateTime ToUtc(DateTime local)
    {
        var unspecified = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        // A time skipped by a daylight-saving change: take the hour after.
        if (zone.IsInvalidTime(unspecified)) unspecified = unspecified.AddHours(1);
        return TimeZoneInfo.ConvertTimeToUtc(unspecified, zone);
    }
}
