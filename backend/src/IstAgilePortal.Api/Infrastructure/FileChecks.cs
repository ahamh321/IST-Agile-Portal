using System.Text;
using System.Text.RegularExpressions;

namespace IstAgilePortal.Api.Infrastructure;

/// <summary>
/// Files people upload: only safe types, whose first bytes really are that type, with a clean
/// name ending in the type's extension. The same rules as the frontend's attachments.ts.
/// </summary>
public static partial class FileChecks
{
    public const int MaxAttachmentBytes = 1024 * 1024;
    public const int MaxAttachmentsPerTask = 5;

    public static readonly IReadOnlyDictionary<string, string[]> Extensions = new Dictionary<string, string[]>
    {
        ["image/png"] = [".png"],
        ["image/jpeg"] = [".jpg", ".jpeg"],
        ["image/gif"] = [".gif"],
        ["image/webp"] = [".webp"],
        ["application/pdf"] = [".pdf"],
        ["text/plain"] = [".txt", ".log"],
        ["text/csv"] = [".csv"],
        ["application/zip"] = [".zip"],
        ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"] = [".docx"],
        ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"] = [".xlsx"],
        ["application/vnd.openxmlformats-officedocument.presentationml.presentation"] = [".pptx"],
    };

    // null matches any byte (WebP's size field).
    private static readonly IReadOnlyDictionary<string, byte?[][]> Signatures = new Dictionary<string, byte?[][]>
    {
        ["image/png"] = [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
        ["image/jpeg"] = [[0xff, 0xd8, 0xff]],
        ["image/gif"] = [[0x47, 0x49, 0x46, 0x38, 0x37, 0x61], [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
        ["image/webp"] = [[0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50]],
        ["application/pdf"] = [[0x25, 0x50, 0x44, 0x46, 0x2d]],
    };

    private static readonly byte?[][] ZipSignatures = [[0x50, 0x4b, 0x03, 0x04], [0x50, 0x4b, 0x05, 0x06]];

    [GeneratedRegex(@"^data:([a-z0-9/+.\-]+);base64,", RegexOptions.IgnoreCase)]
    private static partial Regex DataUrlHeader();

    /// <summary>A data URL's type and bytes, or null when it isn't a base64 data URL.</summary>
    public static (string Type, byte[] Bytes)? ParseDataUrl(string dataUrl)
    {
        var match = DataUrlHeader().Match(dataUrl);
        if (!match.Success) return null;
        try
        {
            return (match.Groups[1].Value.ToLowerInvariant(), Convert.FromBase64String(dataUrl[match.Length..]));
        }
        catch (FormatException)
        {
            return null;
        }
    }

    public static bool ContentMatchesType(byte[] bytes, string type)
    {
        if (type is "text/plain" or "text/csv") return !bytes.Contains((byte)0);
        var signatures = type.StartsWith("application/vnd.openxmlformats", StringComparison.Ordinal) || type == "application/zip"
            ? ZipSignatures
            : Signatures.GetValueOrDefault(type);
        if (signatures is null) return false;
        return signatures.Any(signature =>
            bytes.Length >= signature.Length &&
            signature.Select((b, i) => b is null || bytes[i] == b).All(ok => ok));
    }

    /// <summary>
    /// A file name without path parts, control characters, direction marks (which can make
    /// "exe.pdf" read as "pdf.exe") or trailing dots, ending with an extension of its type.
    /// </summary>
    public static string AttachmentName(string name, string type)
    {
        var clean = new StringBuilder();
        foreach (var c in name.Split('/', '\\').Last())
        {
            if (c < 0x20 || c == 0x7f || c is '‎' or '‏' || (c >= '‪' && c <= '‮') ||
                (c >= '⁦' && c <= '⁩') || "<>:\"|?*".Contains(c)) continue;
            clean.Append(c);
        }
        var text = clean.ToString().Trim().TrimEnd('.', ' ');
        if (text.Length == 0) text = "file";
        var extensions = Extensions[type];
        if (!extensions.Any(ext => text.EndsWith(ext, StringComparison.OrdinalIgnoreCase))) text += extensions[0];
        if (text.Length > Validation.Limits.FileName)
        {
            var ext = Path.GetExtension(text);
            text = text[..(Validation.Limits.FileName - ext.Length)] + ext;
        }
        return text;
    }
}
