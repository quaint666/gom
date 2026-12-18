using System.Globalization;
using System.Net;
using System.Text.RegularExpressions;
using Gom.Web.Chat;

namespace Gom.Tests;

/// <summary>Each person's colour: kept with their account, one list of codes everywhere, and every colour readable.</summary>
public partial class AppearanceTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static string Source(params string[] parts)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        return File.ReadAllText(Path.Combine([dir!.FullName, "src", "Gom.Web", .. parts]));
    }

    private static string SourcePath(params string[] parts)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        return Path.Combine([dir!.FullName, "src", "Gom.Web", .. parts]);
    }

    private async Task<string?> PaletteOf(string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty("palette").GetString();
    }

    [Fact]
    [Trait("Requirement", "SET-4")]
    public async Task Everyone_starts_in_Ngoc_and_a_colour_they_choose_follows_them_to_every_device()
    {
        var (user, cookie) = await app.Member();
        Assert.Equal("ngoc", await PaletteOf(cookie));
        using (var r = await app.Call(HttpMethod.Put, "/api/me/palette", new { palette = "man" }, cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("man", await PaletteOf(await app.SignIn(user.GomId)));
    }

    [Theory]
    [Trait("Requirement", "SET-4")]
    [InlineData("sage")]
    [InlineData("Troi")]
    [InlineData("")]
    [InlineData(null)]
    public async Task Only_a_colour_Gom_has_is_accepted(string? palette)
    {
        var (_, cookie) = await app.Member();
        using var r = await app.Call(HttpMethod.Put, "/api/me/palette", new { palette }, cookie);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("invalid_palette", (await AppFixture.Json(r)).GetProperty("error").GetString());
        Assert.Equal("ngoc", await PaletteOf(cookie));
    }

    [Fact]
    [Trait("Requirement", "SET-4")]
    public void The_server_the_page_the_stylesheet_and_both_languages_know_the_same_colours_in_the_same_order()
    {
        var page = PageList().Match(Source("Scripts", "theme.ts"));
        Assert.True(page.Success, "PALETTES not found in theme.ts");
        Assert.Equal(Appearance.Palettes, Quoted().Matches(page.Groups[1].Value).Select(m => m.Groups[1].Value));

        var css = Source("wwwroot", "css", "gom.css");
        var blocks = CssBlock().Matches(css).Select(m => m.Groups[1].Value).ToList();
        Assert.Equal(Appearance.Palettes.Skip(1), blocks);   // Ngọc is the default, in the :root block too
        Assert.Contains(":root, [data-palette=\"ngoc\"] {", css);

        foreach (var table in new[] { "vi.ts", "en.ts" })
        {
            var names = Names().Match(Source("Scripts", "strings", table));
            Assert.True(names.Success, $"palettes not found in {table}");
            Assert.Equal(Appearance.Palettes, NameKey().Matches(names.Groups[1].Value).Select(m => m.Groups[1].Value));
        }
    }

    [Fact]
    [Trait("Requirement", "SET-4")]
    public async Task Everyone_starts_with_no_background_and_one_they_choose_follows_them_while_an_unknown_one_is_refused()
    {
        var (user, cookie) = await app.Member();
        async Task<string?> PatternOf(string c)
        {
            using var r = await app.Call(HttpMethod.Get, "/api/me", cookie: c);
            return (await AppFixture.Json(r)).GetProperty("pattern").GetString();
        }
        Assert.Equal("plain", await PatternOf(cookie));
        using (var r = await app.Call(HttpMethod.Put, "/api/me/pattern", new { pattern = "tiles" }, cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("tiles", await PatternOf(await app.SignIn(user.GomId)));
        foreach (var bad in new[] { "plaid", "Tiles", "", null })
        {
            using var r = await app.Call(HttpMethod.Put, "/api/me/pattern", new { pattern = bad }, cookie);
            Assert.Equal("invalid_pattern", (await AppFixture.Json(r)).GetProperty("error").GetString());
        }
        Assert.Equal("tiles", await PatternOf(cookie));
    }

    [Fact]
    [Trait("Requirement", "SET-4")]
    public async Task The_server_the_page_the_stylesheet_the_files_and_both_languages_know_the_same_backgrounds()
    {
        var page = PatternList().Match(Source("Scripts", "theme.ts"));
        Assert.True(page.Success, "PATTERNS not found in theme.ts");
        Assert.Equal(Appearance.Patterns, Quoted().Matches(page.Groups[1].Value).Select(m => m.Groups[1].Value));

        var css = Source("wwwroot", "css", "gom.css");
        var tiles = Appearance.Patterns.Skip(1).ToList();
        Assert.Equal(tiles, PatternRule().Matches(css).Select(m => m.Groups[1].Value));   // plain has no tile
        // No tile file is left over: the files are exactly the backgrounds.
        Assert.Equal(tiles.Order(), Directory.GetFiles(SourcePath("wwwroot", "patterns"), "*.svg").Select(f => Path.GetFileNameWithoutExtension(f)).Order());
        foreach (var code in tiles)
        {
            Assert.Matches($@"url\(""/patterns/{code}\.svg(\?v=\d+)?""\)", css);
            var svg = System.Xml.Linq.XElement.Parse(Source("wwwroot", "patterns", code + ".svg"));
            Assert.NotNull(svg.Attribute("width"));   // the tile's size comes from the file
            // Attributes only: a tile never depends on how a browser treats a <style> or style="" inside an image under the page's CSP.
            Assert.DoesNotContain(svg.DescendantsAndSelf(), e => e.Name.LocalName == "style" || e.Attribute("style") is not null);
            Assert.NotNull(svg.Attribute("height"));
            using var r = await app.Call(HttpMethod.Get, $"/patterns/{code}.svg");
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            Assert.Equal("image/svg+xml", r.Content.Headers.ContentType!.MediaType);
            Assert.Equal("public, max-age=604800", r.Headers.CacheControl!.ToString());
        }

        foreach (var table in new[] { "vi.ts", "en.ts" })
        {
            var names = PatternNames().Match(Source("Scripts", "strings", table));
            Assert.True(names.Success, $"patterns not found in {table}");
            Assert.Equal(Appearance.Patterns, NameKey().Matches(names.Groups[1].Value).Select(m => m.Groups[1].Value));
        }
    }

    /// <summary>A pair's block of tokens, and the pure black set that goes with it: the five pairs, read from the stylesheet itself.</summary>
    private static List<(string Code, Dictionary<string, (string Light, string Dark)> Tokens, Dictionary<string, string> Black)> Pairs()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var result = new List<(string, Dictionary<string, (string, string)>, Dictionary<string, string>)>();
        foreach (var code in Appearance.Palettes)
        {
            var open = code == Appearance.DefaultPalette ? ":root, [data-palette=\"ngoc\"] {" : $"[data-palette=\"{code}\"] {{";
            var at = css.IndexOf("\n" + open, StringComparison.Ordinal);
            Assert.True(at >= 0, $"no block for {code}");
            var tokens = Tokens(css[at..css.IndexOf('}', at)]);
            var blackOpen = code == Appearance.DefaultPalette ? ":root[data-black], :root[data-black] [data-palette=\"ngoc\"] {" : $":root[data-black][data-palette=\"{code}\"], :root[data-black] [data-palette=\"{code}\"] {{";
            var blackAt = css.IndexOf("\n" + blackOpen, StringComparison.Ordinal);
            Assert.True(blackAt >= 0, $"no pure black set for {code}");
            var black = Tokens(css[blackAt..css.IndexOf('}', blackAt)]).ToDictionary(k => "--" + k.Key["--black-".Length..], k => k.Value.Dark);
            Assert.Equal(["--bg", "--border", "--card", "--hover", "--muted", "--pat", "--press", "--surface", "--text"], black.Keys.Order());
            result.Add((code, tokens, black));
        }
        return result;
    }

    /// <summary>
    /// Every pair, light, dark and on pure black: white on the button, links and grey text on the page, the tint's text on the tint,
    /// the words and times on your own bubble, and grey text where it crosses the background's pattern, all at least 4.5 to 1 (WCAG
    /// AA), worked out from the stylesheet itself.
    /// </summary>
    [Fact]
    [Trait("Requirement", "SET-6")]
    public void Every_pair_is_readable_in_light_in_dark_and_on_pure_black()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var common = Tokens(css[css.IndexOf(":root {", StringComparison.Ordinal)..css.IndexOf("\n}\n", StringComparison.Ordinal)]);
        var low = new List<string>();
        foreach (var (code, t, black) in Pairs())
            foreach (var mode in new[] { "light", "dark", "black" })
            {
                string V(string name) => mode == "light" ? Pick(name).Light : mode == "black" && black.TryGetValue(name, out var b) ? b : Pick(name).Dark;
                (string Light, string Dark) Pick(string name) => t.TryGetValue(name, out var v) ? v : common[name];
                var pairs = new (string What, string Fore, string Back)[]
                {
                    ("white on the button", V("--on-btn"), V("--btn")),
                    ("white on your bubble", V("--on-btn"), V("--out")),
                    ("link on the page", V("--link"), V("--bg")),
                    ("link on a card", V("--link"), V("--surface")),
                    ("grey text on the page", V("--muted"), V("--bg")),
                    ("grey text on a card", V("--muted"), V("--surface")),
                    ("words on a card", V("--text"), V("--surface")),
                    ("words on a home card", V("--text"), V("--card")),
                    ("grey text on a home card", V("--muted"), V("--card")),
                    ("tint text on the tint", V("--tint-text"), V("--tint")),
                    ("grey text on the background's pattern", V("--muted"), V("--pat")),
                };
                foreach (var (what, fore, back) in pairs)
                {
                    var ratio = Contrast(fore, back);
                    if (ratio < 4.5) low.Add($"{code} {mode}: {what} {ratio:0.00}");
                }
            }
        Assert.Empty(low);
    }

    /// <summary>
    /// The card of a call you made is on your bubble's colour, so its words take the bubble's own: the page's ink and grey
    /// cannot be read there.
    /// </summary>
    [Fact]
    [Trait("Requirement", "SET-6")]
    public void Your_own_call_card_is_written_in_your_bubbles_colours()
    {
        var css = Source("wwwroot", "css", "gom.css");
        Assert.Matches(@"\.out \.call-card \{[^}]*background: var\(--out\);[^}]*[ ;]color: var\(--on-btn\);", css);
        Assert.Contains(".out .call-t small { color: var(--glass); }", css);
    }

    /// <summary>
    /// A file card, and a file or picture that was taken away, on your own message: the link rule of your bubble had made the card's name
    /// and icon white on a light card (1.6 to 1 in light), and the taken-away ones were grey on the bubble's colour (1 to 3 to 1). They
    /// are now the bubble's own white and glass on the same dark shade as a quote there, in every pair, light, dark and pure black: the
    /// name and size 4.5 to 1 at least, the icons 3 to 1. A reply's words on someone else's bubble are checked in the same way.
    /// </summary>
    [Fact]
    [Trait("Requirement", "SET-6")]
    public void A_file_card_and_a_removed_file_on_your_own_message_and_a_reply_on_someone_elses_are_readable_in_every_colour()
    {
        var css = Source("wwwroot", "css", "gom.css");
        Assert.Matches(@"\.out \.filecard \{ background: var\(--shade-soft\); color: var\(--on-btn\); \}", css);
        Assert.Contains(".out .filecard small { color: var(--glass); }", css);
        Assert.Matches(@"\.out \.filecard\.removed, \.out \.pic\.removed \{[^}]*background: transparent; color: var\(--glass\); \}", css);
        double Alpha(string token) => double.Parse(Regex.Match(css, $@"{token}: rgb\(\d+ \d+ \d+ / (\.\d+)\);").Groups[1].Value, CultureInfo.InvariantCulture);
        var (shade, glass) = (Alpha("--shade-soft"), Alpha("--glass"));
        var replyShare = int.Parse(Regex.Match(css, @"\.quote span \{ color: color-mix\(in srgb, var\(--muted\) (\d+)%, var\(--text\)\);").Groups[1].Value, CultureInfo.InvariantCulture) / 100.0;
        var common = Tokens(css[css.IndexOf(":root {", StringComparison.Ordinal)..css.IndexOf("\n}\n", StringComparison.Ordinal)]);

        var low = new List<string>();
        foreach (var (code, t, black) in Pairs())
            foreach (var mode in new[] { "light", "dark", "black" })
            {
                string V(string name) => mode == "light" ? Pick(name).Light : mode == "black" && black.TryGetValue(name, out var b) ? b : Pick(name).Dark;
                (string Light, string Dark) Pick(string name) => t.TryGetValue(name, out var v) ? v : common[name];
                var card = Mix(V("--out"), "#000000", shade);
                var size = Mix(card, "#FFFFFF", glass);
                var removed = Mix(V("--out"), "#FFFFFF", glass);
                var reply = Mix(V("--muted"), V("--text"), 1 - replyShare);   // the grey's share is replyShare, so the text's is the rest
                var replyBack = Mix(V("--surface"), "#000000", shade);
                foreach (var (what, ratio, need) in new[]
                {
                    ("file name and icons on your card", Contrast("#FFFFFF", card), 4.5),
                    ("file icons on your card", Contrast("#FFFFFF", card), 3.0),
                    ("file size on your card", Contrast(size, card), 4.5),
                    ("taken-away file or picture on your bubble", Contrast(removed, V("--out")), 4.5),
                    ("a reply's words on their bubble", Contrast(reply, replyBack), 4.5),
                })
                    if (ratio < need) low.Add($"{code} {mode}: {what} {ratio:0.00}");
            }
        Assert.Empty(low);
    }

    /// <summary>The Settings icons are a white picture on a colour for each kind, the same in every mode: white must be readable on each.</summary>
    [Fact]
    [Trait("Requirement", "SET-6")]
    public void White_is_readable_on_every_Settings_icon_colour()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var kinds = Regex.Matches(css, @"--kind-([a-z]+): (#[0-9A-Fa-f]{6});").Select(m => (m.Groups[1].Value, m.Groups[2].Value)).ToList();
        Assert.Equal(["app", "look", "notice", "people", "privacy"], kinds.Select(k => k.Item1).Order());
        Assert.Empty(kinds.Where(k => Contrast("#FFFFFF", k.Item2) < 4.5).Select(k => k.Item1));
    }

    /// <summary>The light paper is the same for every pair: only the dark half and the accent change with the pair.</summary>
    [Fact]
    [Trait("Requirement", "SET-4")]
    public void The_light_paper_is_the_same_in_every_pair()
    {
        var pairs = Pairs();
        foreach (var name in new[] { "--bg", "--surface", "--text", "--muted", "--border", "--edge", "--hover" })
            Assert.Single(pairs.Select(p => p.Tokens[name].Light).Distinct());
        Assert.Equal(Appearance.Palettes.Count, pairs.Select(p => p.Tokens["--btn"].Light).Distinct().Count());
    }

    /// <summary>
    /// A pair must not vanish against its dark page: its button is at least 2.2 to 1 against the dark page and against pure black, as the
    /// least of the colours before it was (2.24). Not the 3 to 1 of WCAG's non-text rule: white on the button needs 4.5 to 1, and the two
    /// together leave too narrow a band.
    /// </summary>
    [Fact]
    [Trait("Requirement", "SET-4")]
    public void No_pair_vanishes_against_the_dark_page()
    {
        var low = new List<string>();
        foreach (var (code, t, black) in Pairs())
        {
            var dark = Contrast(t["--btn"].Dark, t["--bg"].Dark);
            var pure = Contrast(t["--btn"].Dark, black["--bg"]);
            if (dark < 2.2) low.Add($"{code} on the dark page: {dark:0.00}");
            if (pure < 2.2) low.Add($"{code} on pure black: {pure:0.00}");
        }
        Assert.Empty(low);
    }

    private static string Mix(string a, string b, double t)
    {
        int C(string h, int i) => int.Parse(h.AsSpan(1 + 2 * i, 2), NumberStyles.HexNumber);
        return "#" + string.Concat(Enumerable.Range(0, 3).Select(i => ((int)Math.Round(C(a, i) * (1 - t) + C(b, i) * t)).ToString("X2", CultureInfo.InvariantCulture)));
    }

    private static Dictionary<string, (string Light, string Dark)> Tokens(string block)
    {
        var tokens = new Dictionary<string, (string, string)>();
        foreach (Match m in Token().Matches(block))
        {
            var value = m.Groups[2].Value.Trim();
            var pair = LightDark().Match(value);
            tokens[m.Groups[1].Value] = pair.Success ? (pair.Groups[1].Value, pair.Groups[2].Value) : (value, value);
        }
        return tokens;
    }

    private static double Contrast(string a, string b)
    {
        static double L(string hex)
        {
            double C(int i)
            {
                var c = int.Parse(hex.AsSpan(1 + 2 * i, 2), NumberStyles.HexNumber) / 255.0;
                return c <= 0.03928 ? c / 12.92 : Math.Pow((c + 0.055) / 1.055, 2.4);
            }
            return 0.2126 * C(0) + 0.7152 * C(1) + 0.0722 * C(2);
        }
        var (x, y) = (L(a), L(b));
        return (Math.Max(x, y) + 0.05) / (Math.Min(x, y) + 0.05);
    }

    [GeneratedRegex(@"export const PALETTES = \[([^\]]*)\]")]
    private static partial Regex PageList();
    [GeneratedRegex(@"export const PATTERNS = \[([^\]]*)\]")]
    private static partial Regex PatternList();
    [GeneratedRegex(@"\.backdrop\[data-pattern=""([a-z]+)""\] \{ --pattern")]
    private static partial Regex PatternRule();
    [GeneratedRegex(@"patterns: \{([^}]*)\}")]
    private static partial Regex PatternNames();
    [GeneratedRegex(@"'([a-z]+)'")]
    private static partial Regex Quoted();
    [GeneratedRegex(@"^\[data-palette=""([a-z]+)""\] \{", RegexOptions.Multiline)]
    private static partial Regex CssBlock();
    [GeneratedRegex(@"palettes: \{([^}]*)\}")]
    private static partial Regex Names();
    [GeneratedRegex(@"([a-z]+): '")]
    private static partial Regex NameKey();
    [GeneratedRegex(@"(--[a-z-]+):\s*([^;]+);")]
    private static partial Regex Token();
    // The dark half may be a var() with the default dark value as its fallback (pure black overrides it).
    [GeneratedRegex(@"light-dark\((#[0-9A-Fa-f]{6}),\s*(?:var\(--[a-z-]+,\s*)?(#[0-9A-Fa-f]{6})\)?\)")]
    private static partial Regex LightDark();

    /// <summary>
    /// The row of the part that is open, on a wide screen: its title and the line under it on a tint of the button's colour, worked
    /// out from the rule that draws it, for every colour.
    /// </summary>
    [Fact]
    [Trait("Requirement", "SET-6")]
    public void The_open_row_in_settings_is_readable_in_every_colour()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var tint = Regex.Match(css, @"\.nav a\[aria-current=""page""\], a\.profile\[aria-current=""page""\] \{ background: color-mix\(in srgb, var\(--btn\) (\d+)%, var\(--surface\)\)");
        var title = Regex.Match(css, @"\.nav a\[aria-current=""page""\] \.t b \{ color: var\((--[a-z-]+)\); \}");
        Assert.True(tint.Success && title.Success, "the rules of the open row were not found");
        var share = int.Parse(tint.Groups[1].Value, CultureInfo.InvariantCulture) / 100.0;

        var low = new List<string>();
        foreach (var (code, t, _) in Pairs())
            foreach (var light in new[] { true, false })
            {
                string V(string name) => light ? t[name].Light : t[name].Dark;
                var back = Mix(V("--surface"), V("--btn"), share);
                var name = title.Groups[1].Value;
                foreach (var (what, fore) in new[] { ("title", V(name)), ("line under it", V("--muted")) })
                {
                    var ratio = Contrast(fore, back);
                    if (ratio < 4.5) low.Add($"{code} {(light ? "light" : "dark")}: {what} {ratio:0.00}");
                }
            }
        Assert.Empty(low);
    }

    /// <summary>
    /// A phone's conversation is never animated itself: the browser fades a picture of the page (a view transition) in and out.
    /// </summary>
    [Fact]
    [Trait("Requirement", "UX-5")]
    public void A_phones_conversation_fades_as_a_picture_and_is_never_animated_itself()
    {
        var css = Source("wwwroot", "css", "gom.css");
        Assert.Contains("html[data-slide=\"in\"]::view-transition-new(root) { animation: fade-in-snap ", css);
        Assert.Contains("html[data-slide=\"out\"]::view-transition-old(root) { animation: fade-out-snap ", css);
        Assert.Matches(@"@keyframes fade-in-snap \{ from \{ opacity: 0; \} \}", css);
        Assert.DoesNotContain("slide-in-snap", css, StringComparison.Ordinal);
        Assert.DoesNotContain("thread-in", css, StringComparison.Ordinal);
        // No rule gives the conversation pane or a message row an animation or a transition.
        Assert.DoesNotMatch(@"\.thread-pane[^{]*\{[^}]*\b(animation|transition):", css);
        Assert.DoesNotMatch(@"\.mrow[^{,]*\{[^}]*\banimation:[^}]*\b(thread|slide)", css);
    }
}
