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
        return Allows(name, MaxLength) ? name : null;
    }

    /// <summary>Whether a trimmed name is short enough and hides nothing. Also a sticker pack's, with its own length.</summary>
    internal static bool Allows(string name, int max) =>
        // The second: what the column holds, counted as the database counts (one emoji a reader sees may be several there).
        new StringInfo(name).LengthInTextElements <= max && name.EnumerateRunes().Count() <= max && !PlainText.Hides(name);
}
