using System.Globalization;
using System.Text;

namespace Gom.Web.Auth;

/// <summary>What may not hide in text others read as who someone is: control characters, invisible formatting, other kinds of line break.</summary>
public static class PlainText
{
    private const char Joiner = '‍';

    /// <summary>
    /// Whether anything hidden is in it. New lines count unless <paramref name="newLines"/> says otherwise. The joiner that makes
    /// several emoji one is not hidden where it does that; anywhere else it would only make a second text that looks the same.
    /// </summary>
    public static bool Hides(string text, bool newLines = false)
    {
        for (var i = 0; i < text.Length; i++)
        {
            var c = text[i];
            if (c == '\n' && newLines) continue;
            if (c == Joiner && Joins(text, i)) continue;
            if (char.GetUnicodeCategory(c) is UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator)
                return true;
        }
        return false;
    }

    /// <summary>An emoji before it (or the mark or skin tone that ends one), and an emoji after it.</summary>
    private static bool Joins(string text, int at)
    {
        if (Rune.DecodeLastFromUtf16(text.AsSpan(0, at), out var before, out _) != System.Buffers.OperationStatus.Done) return false;
        if (Rune.DecodeFromUtf16(text.AsSpan(at + 1), out var after, out _) != System.Buffers.OperationStatus.Done) return false;
        var ends = Emoji(before) || before.Value is 0xFE0F or (>= 0x1F3FB and <= 0x1F3FF);
        return ends && Emoji(after);

        static bool Emoji(Rune r) => Rune.GetUnicodeCategory(r) == UnicodeCategory.OtherSymbol;
    }
}
