using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace IstAgilePortal.Api.Security;

/// <summary>
/// Salted PBKDF2-SHA256 hashes, stored as <c>pbkdf2-sha256$&lt;iterations&gt;$&lt;salt&gt;$&lt;hash&gt;</c>
/// (base64): the same format as the frontend prototype, so hashes move between the two.
/// </summary>
public static partial class Passwords
{
    /// <summary>OWASP's recommendation for PBKDF2-SHA256 (2023).</summary>
    public const int Iterations = 600_000;
    /// <summary>A stored hash asking for more than this is refused rather than computed.</summary>
    private const int MaxIterations = 5_000_000;
    private const string Prefix = "pbkdf2-sha256";
    public const int MinLength = 8;
    public const int MaxLength = 128;

    [GeneratedRegex(@"[A-Za-z؀-ۿ]")]
    private static partial Regex Letter();

    [GeneratedRegex(@"\d")]
    private static partial Regex Digit();

    /// <summary>A hash no password matches, checked when an email has no account (equal timing).</summary>
    public static readonly string Decoy = Hash(TemporaryPassword());

    public static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Derive(password, salt, Iterations);
        return string.Join('$', Prefix, Iterations, Convert.ToBase64String(salt), Convert.ToBase64String(hash));
    }

    public static bool Verify(string password, string? stored)
    {
        var parts = (stored ?? Decoy).Split('$');
        if (parts.Length != 4 || parts[0] != Prefix) return false;
        if (!int.TryParse(parts[1], out var rounds) || rounds < 1 || rounds > MaxIterations) return false;
        try
        {
            var expected = Convert.FromBase64String(parts[3]);
            var actual = Derive(password, Convert.FromBase64String(parts[2]), rounds);
            return CryptographicOperations.FixedTimeEquals(actual, expected) && stored is not null;
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public static bool NeedsRehash(string stored)
    {
        var parts = stored.Split('$');
        return parts.Length != 4 || parts[0] != Prefix || !int.TryParse(parts[1], out var rounds) || rounds < Iterations;
    }

    /// <summary>Why a chosen password isn't good enough (an error code), or null.</summary>
    public static string? Problem(string? password)
    {
        if (password is null || password.Length < MinLength || password.Length > MaxLength) return "password-weak";
        if (!Letter().IsMatch(password) || !Digit().IsMatch(password)) return "password-weak";
        return null;
    }

    /// <summary>
    /// A temporary password an Admin passes on: 12 characters without look-alikes (no 0/O, 1/l/I),
    /// always with a letter and a digit.
    /// </summary>
    public static string TemporaryPassword()
    {
        const string letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
        const string digits = "23456789";
        const string all = letters + digits;
        var chars = new char[12];
        for (var i = 0; i < chars.Length; i++) chars[i] = all[RandomNumberGenerator.GetInt32(all.Length)];
        chars[0] = letters[RandomNumberGenerator.GetInt32(letters.Length)];
        chars[11] = digits[RandomNumberGenerator.GetInt32(digits.Length)];
        return new string(chars);
    }

    private static byte[] Derive(string password, byte[] salt, int iterations) =>
        Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, iterations, HashAlgorithmName.SHA256, 32);
}
