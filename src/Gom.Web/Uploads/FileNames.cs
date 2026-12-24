using System.Globalization;
using System.Text;

namespace Gom.Web.Uploads;

/// <summary>Makes the name a person gave a file safe to store, show and offer for saving.</summary>
public static class FileNames
{
    /// <summary>Counted in code points, as PostgreSQL counts the column that holds it.</summary>
    public const int MaxLength = 120;

    public static string Clean(string? given, string fallback = "tệp")
    {
        var name = given ?? "";
        // Only the last part: a path from the sender's computer is never kept.
        var cut = name.LastIndexOfAny(['/', '\\']);
        if (cut >= 0) name = name[(cut + 1)..];

        var kept = new StringBuilder();
        foreach (var rune in name.EnumerateRunes())
        {
            var category = Rune.GetUnicodeCategory(rune);
            // Controls, and the invisible marks that turn text around ("photo‮gpj.exe" would show as "photoexe.jpg").
            if (category is UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator
                or UnicodeCategory.Surrogate or UnicodeCategory.OtherNotAssigned or UnicodeCategory.PrivateUse) continue;
            kept.Append(rune.ToString());
        }

        var clean = kept.ToString().Trim().Trim('.').Trim();
        if (clean == "") return fallback;
        if (Points(clean) > MaxLength)
        {
            // Cut between what a person sees as letters, and keep the end, where the type is.
            var dot = clean.LastIndexOf('.');
            var ext = dot > 0 && clean.Length - dot <= 12 ? clean[dot..] : "";
            var stem = Cut(clean[..^ext.Length], MaxLength - Points(ext));
            clean = (stem == "" ? fallback : stem) + ext;
        }
        return clean;
    }

    /// <summary>The name of a picture after it was written again as WebP: the old name without its type, then ".webp".</summary>
    public static string AsWebp(string clean)
    {
        var dot = clean.LastIndexOf('.');
        var stem = dot > 0 ? clean[..dot] : clean;
        stem = Cut(stem, MaxLength - ".webp".Length);
        return (stem == "" ? "tệp" : stem) + ".webp";
    }

    private static int Points(string text) => text.EnumerateRunes().Count();

    /// <summary>The start of the text in at most this many code points, never ending inside a letter.</summary>
    private static string Cut(string text, int most)
    {
        var kept = new StringBuilder();
        var elements = StringInfo.GetTextElementEnumerator(text);
        var points = 0;
        while (elements.MoveNext() && (points += Points((string)elements.Current)) <= most) kept.Append((string)elements.Current);
        return kept.ToString();
    }
}
