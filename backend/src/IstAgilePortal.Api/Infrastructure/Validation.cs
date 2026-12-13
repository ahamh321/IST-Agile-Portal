using System.Text.RegularExpressions;

namespace IstAgilePortal.Api.Infrastructure;

/// <summary>
/// Input checks shared by the endpoints: the same rules and error codes as the frontend's
/// validation.ts and limits.ts.
/// </summary>
public static partial class Validation
{
    public static class Limits
    {
        public const int Title = 120;
        public const int Description = 4000;
        public const int Comment = 2000;
        public const int Note = 1000;
        public const int Location = 120;
        public const int Tag = 24;
        public const int ChecklistItem = 200;
        public const int SprintName = 60;
        public const int SprintGoal = 300;
        public const int FileName = 120;
        public const int PersonName = 80;
        public const int JobTitle = 80;
        public const int Bio = 500;
        public const int Email = 254;
        public const int Address = 300;
        public const int LookupName = 80;
        public const int RoleName = 40;
        public const int Phone = 120;
        /// <summary>Why someone's individual permissions changed (UserPermissionOverrides, PermissionAuditLog).</summary>
        public const int AccessReason = 300;
        public const int MaxEstimateMinutes = 200 * 60;
    }

    public static readonly string[] LabelColors =
        ["red", "orange", "amber", "emerald", "teal", "sky", "blue", "violet", "pink", "slate"];

    [GeneratedRegex(@"^[^\s@]+@[^\s@]+\.[^\s@]+$")]
    private static partial Regex EmailPattern();

    [GeneratedRegex(@"^([01]\d|2[0-3]):[0-5]\d$")]
    private static partial Regex TimePattern();

    [GeneratedRegex(@"^[+0-9 ()-]{5,30}$")]
    private static partial Regex PhonePattern();

    public static string RequireText(string? value, string code, int? max = null)
    {
        var text = value?.Trim() ?? "";
        if (text.Length == 0) throw new ApiException(code);
        return LimitText(text, max);
    }

    public static string? OptionalText(string? value, int max)
    {
        var text = value?.Trim() ?? "";
        return text.Length == 0 ? null : LimitText(text, max);
    }

    /// <summary>
    /// An optional job title: empty clears it, otherwise 2 to 80 characters with at least one
    /// letter, in any language ("123" or "???" are refused), as validJobTitle() in the frontend.
    /// </summary>
    public static string? OptionalJobTitle(string? value)
    {
        var text = value?.Trim() ?? "";
        if (text.Length == 0) return null;
        if (text.Length < 2 || text.Length > Limits.JobTitle || !text.Any(char.IsLetter))
            throw new ApiException("job-title-invalid");
        return text;
    }

    public static string LimitText(string text, int? max)
    {
        if (max is { } limit && text.Length > limit)
            throw ApiException.With("text-too-long", "max", limit.ToString());
        return text;
    }

    public static string ValidEmail(string? value)
    {
        var email = (value ?? "").Trim().ToLowerInvariant();
        if (email.Length > Limits.Email || !EmailPattern().IsMatch(email)) throw new ApiException("email-invalid");
        return email;
    }

    public static string? ValidPhone(string? value)
    {
        var phone = OptionalText(value, Limits.Title);
        if (phone is not null && !PhonePattern().IsMatch(phone)) throw new ApiException("phone-invalid");
        return phone;
    }

    /// <summary>An email of the users' shape (trimmed, as typed), or <paramref name="code"/>.</summary>
    public static string RequireEmailShape(string? value, string code)
    {
        var email = (value ?? "").Trim();
        if (email.Length == 0 || email.Length > Limits.Email || !EmailPattern().IsMatch(email)) throw new ApiException(code);
        return email;
    }

    /// <summary>A phone number of the profile's shape, or <paramref name="code"/> when missing or badly shaped.</summary>
    public static string RequirePhoneShape(string? value, string code)
    {
        var phone = (value ?? "").Trim();
        if (phone.Length == 0 || !PhonePattern().IsMatch(phone)) throw new ApiException(code);
        return phone;
    }

    /// <summary>An optional day that isn't after <paramref name="today"/> ("joined-on-invalid").</summary>
    public static DateOnly? JoinedOn(string? value, DateOnly today)
    {
        var day = ValidDate(value, "joined-on-invalid");
        if (day > today) throw new ApiException("joined-on-invalid");
        return day;
    }

    /// <summary>A 'yyyy-mm-dd' day, or null when empty.</summary>
    public static DateOnly? ValidDate(string? value, string code = "invalid-due-date")
    {
        if (string.IsNullOrEmpty(value)) return null;
        if (value.Length != 10 || !DateOnly.TryParseExact(value, "yyyy-MM-dd", out var date))
            throw new ApiException(code);
        return date;
    }

    /// <summary>An 'HH:mm' time, or null when empty.</summary>
    public static TimeOnly? ValidTime(string? value)
    {
        if (string.IsNullOrEmpty(value)) return null;
        if (!TimePattern().IsMatch(value)) throw new ApiException("invalid-time");
        return TimeOnly.ParseExact(value, "HH:mm");
    }

    public static int ValidEstimate(double minutes)
    {
        if (!double.IsFinite(minutes) || minutes < 1 || minutes > Limits.MaxEstimateMinutes)
            throw new ApiException("invalid-estimate");
        return (int)Math.Round(minutes);
    }

    /// <summary>A name not used by another item of the same list (ignoring case).</summary>
    public static string UniqueName<T>(IEnumerable<T> list, Func<T, string> id, Func<T, string> name,
        string? value, string takenCode, string? ownId, int max = Limits.Title)
    {
        var text = RequireText(value, "name-required", max);
        var other = list.FirstOrDefault(item =>
            id(item) != ownId && string.Equals(name(item), text, StringComparison.OrdinalIgnoreCase));
        if (other is not null) throw ApiException.With(takenCode, "name", name(other));
        return text;
    }

    public static string ValidColor(string? color) =>
        color is not null && LabelColors.Contains(color) ? color : throw new ApiException("color-invalid");
}
