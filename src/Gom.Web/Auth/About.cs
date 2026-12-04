using System.Globalization;

namespace Gom.Web.Auth;

/// <summary>"Giới thiệu": a few lines about oneself. As a nickname, nothing hidden (<see cref="PlainText"/>), but new lines are fine.</summary>
public static class About
{
    public const int MaxLength = 200;
    public const int MaxLines = 5;
    /// <summary>The most the database keeps, as the join note: a character a reader sees may be several there (a joined emoji).</summary>
    public const int MaxUnits = MaxLength * 4;
    private const char Joiner = '\u200D';

    /// <summary>False when it is not allowed; else the text to keep, null when there is nothing in it.</summary>
    public static bool TryClean(string? input, out string? about)
    {
        about = null;
        var text = input?.Replace("\r\n", "\n").Trim();
        if (string.IsNullOrEmpty(text) || text.All(c => c == Joiner || char.IsWhiteSpace(c))) return true;
        if (text.Length > MaxUnits || new StringInfo(text).LengthInTextElements > MaxLength || text.Count(c => c == '\n') >= MaxLines) return false;
        if (PlainText.Hides(text, newLines: true)) return false;
        about = text;
        return true;
    }
}
