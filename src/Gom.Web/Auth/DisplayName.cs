using System.Globalization;

namespace Gom.Web.Auth;

/// <summary>A nickname (or a group's name), as in Zalo: up to 60 characters, nothing hidden (<see cref="PlainText"/>). Empty means "use the Gom ID".</summary>
public static class DisplayName
{
    public const int MaxLength = 60;

    /// <summary>The cleaned name, the fallback when empty, or null when it is not allowed.</summary>
    public static string? Normalize(string? input, string fallback)
    {
        var name = input?.Trim();
        if (string.IsNullOrEmpty(name)) return fallback;
        // The second: what the column holds, counted as the database counts (one emoji a reader sees may be several there).
        if (new StringInfo(name).LengthInTextElements > MaxLength || name.EnumerateRunes().Count() > MaxLength) return null;
        if (PlainText.Hides(name)) return null;
        return name;
    }
}
