using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Workflow;

/// <summary>Settings section "Portal".</summary>
public sealed class PortalOptions
{
    public const string Section = "Portal";

    /// <summary>
    /// The office's time zone, as a Windows id ("Egypt Standard Time"). An IANA id such as
    /// "Africa/Cairo" needs ICU, which Windows Server 2016 and 2019 don't have: the site would
    /// then fail to start (HTTP 500.30). "Today", due dates and working hours are the office's,
    /// the way the browser's local time was for the mock API.
    /// </summary>
    public string TimeZone { get; set; } = "Egypt Standard Time";

    /// <summary>
    /// The local copy's testing shortcuts: "Switch user" without a password, "Reset demo data"
    /// and the demo accounts on the sign-in page. Never on in production (Program.cs refuses).
    /// </summary>
    public bool DemoMode { get; set; }
}

/// <summary>Now, today and the office's working hours.</summary>
public sealed class PortalTime(TimeProvider clock, IOptions<PortalOptions> options)
{
    private readonly TimeZoneInfo zone = FindZone(options.Value.TimeZone);

    /// <summary>The office's zone. A wrong setting stops the start with a message naming it.</summary>
    private static TimeZoneInfo FindZone(string id)
    {
        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(id);
        }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            throw new InvalidOperationException(
                $"Portal:TimeZone '{id}' isn't a time zone on this server. Use a Windows id such as 'Egypt Standard Time'.", error);
        }
    }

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

    /// <summary>A UTC time as the office's clock shows it.</summary>
    public DateTime ToLocal(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone);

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

    /// <summary>
    /// The UTC time <paramref name="minutes"/> working minutes after <paramref name="fromUtc"/>:
    /// counting only working days and hours, the way WorkingMinutesBetween does. A Thursday
    /// 16:00 plus one working day (8 hours) is the Sunday at 16:00 (1 hour on Thursday, 7 on Sunday). Without a working schedule it's
    /// plain time.
    /// </summary>
    public DateTime AddWorkingMinutes(DateTime fromUtc, double minutes, IReadOnlyCollection<int> days, TimeOnly start, TimeOnly end)
    {
        if (end <= start || days.Count == 0) return fromUtc.AddMinutes(minutes);
        var left = TimeSpan.FromMinutes(minutes);
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(fromUtc, zone));
        // A year is far more than any reminder needs; it only guards against a loop.
        for (var i = 0; i < 366; i++, day = day.AddDays(1))
        {
            if (!days.Contains((int)day.DayOfWeek)) continue;
            var open = ToUtc(day.ToDateTime(start));
            var close = ToUtc(day.ToDateTime(end));
            if (open < fromUtc) open = fromUtc;
            if (close <= open) continue;
            if (close - open >= left) return open + left;
            left -= close - open;
        }
        return fromUtc.AddMinutes(minutes);
    }

    private DateTime ToUtc(DateTime local)
    {
        var unspecified = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        // A time skipped by a daylight-saving change: take the hour after.
        if (zone.IsInvalidTime(unspecified)) unspecified = unspecified.AddHours(1);
        return TimeZoneInfo.ConvertTimeToUtc(unspecified, zone);
    }
}
