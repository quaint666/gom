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

    /// <summary>
    /// Whether nothing of it shows: only spaces, control and format characters, and the few characters that are drawn as nothing.
    /// Words like that are no words. <c>Scripts/blank.ts</c> and the app's <c>showsNothing</c> are the same list.
    /// </summary>
    public static bool ShowsNothing(string? text)
    {
        if (text is null) return true;
        foreach (var rune in text.EnumerateRunes())
        {
            if (Rune.IsWhiteSpace(rune) || Rune.GetUnicodeCategory(rune) is UnicodeCategory.Control or UnicodeCategory.Format) continue;
            if (rune.Value is 0x034F or 0x115F or 0x1160 or 0x17B4 or 0x17B5 or (>= 0x180B and <= 0x180F) or 0x2800 or 0x3164
                or (>= 0xFE00 and <= 0xFE0F) or 0xFFA0 or (>= 0xE0100 and <= 0xE01EF)) continue;
            return false;
        }
        return true;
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
