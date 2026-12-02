using System.Collections.Frozen;

namespace Gom.Web.Chat;

/// <summary>
/// The stickers a message may be: one for each still Noto Emoji picture (Google, Apache License 2.0) in wwwroot/stickers, named by its
/// code points (`1f600.svg`). The page offers them made from its emoji list (Scripts/stickers.ts) and `fetch-stickers.mjs` puts the
/// pictures there, so the pictures are the list: one source, nothing kept by hand. A picture is never removed, so an old sticker still draws.
/// </summary>
public static class Stickers
{
    /// <summary>The codes there are pictures for; read once at startup (<see cref="Load"/>).</summary>
    public static FrozenSet<string> Allowed { get; private set; } = FrozenSet<string>.Empty;

    /// <summary>Reads the codes from the pictures in <paramref name="webRoot"/>/stickers. No picture at all is a broken build: it stops.</summary>
    public static void Load(string webRoot)
    {
        var dir = Path.Combine(webRoot, "stickers");
        var codes = Directory.Exists(dir) ? Directory.EnumerateFiles(dir, "*.svg").Select(Path.GetFileNameWithoutExtension).OfType<string>().ToFrozenSet(StringComparer.Ordinal) : FrozenSet<string>.Empty;
        if (codes.Count == 0) throw new InvalidOperationException($"No sticker pictures in {dir}.");
        Allowed = codes;
    }

    /// <summary>The column's size: the longest code is a subdivision flag (England: 41 characters), with room to spare.</summary>
    public const int MaxCodeLength = 48;
}
