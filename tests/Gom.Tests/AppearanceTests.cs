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

    private async Task<string?> PaletteOf(string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty("palette").GetString();
    }

    [Fact]
    public async Task Everyone_starts_in_sage_and_a_colour_they_choose_follows_them_to_every_device()
    {
        var (user, cookie) = await app.Member();
        Assert.Equal("sage", await PaletteOf(cookie));
        using (var r = await app.Call(HttpMethod.Put, "/api/me/palette", new { palette = "lotus" }, cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("lotus", await PaletteOf(await app.SignIn(user.GomId)));
    }

    [Theory]
    [InlineData("pink")]
    [InlineData("Sea")]
    [InlineData("")]
    [InlineData(null)]
    public async Task Only_a_colour_Gom_has_is_accepted(string? palette)
    {
        var (_, cookie) = await app.Member();
        using var r = await app.Call(HttpMethod.Put, "/api/me/palette", new { palette }, cookie);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("invalid_palette", (await AppFixture.Json(r)).GetProperty("error").GetString());
        Assert.Equal("sage", await PaletteOf(cookie));
    }

    [Fact]
    public void The_server_the_page_the_stylesheet_and_both_languages_know_the_same_colours_in_the_same_order()
    {
        var page = PageList().Match(Source("Scripts", "theme.ts"));
        Assert.True(page.Success, "PALETTES not found in theme.ts");
        Assert.Equal(Appearance.Palettes, Quoted().Matches(page.Groups[1].Value).Select(m => m.Groups[1].Value));

        var css = Source("wwwroot", "css", "gom.css");
        var blocks = CssBlock().Matches(css).Select(m => m.Groups[1].Value).ToList();
        Assert.Equal(Appearance.Palettes.Skip(1), blocks);   // sage is the default, in its own block
        Assert.Contains(":root, [data-palette=\"sage\"] {", css);

        foreach (var table in new[] { "vi.ts", "en.ts" })
        {
            var names = Names().Match(Source("Scripts", "strings", table));
            Assert.True(names.Success, $"palettes not found in {table}");
            Assert.Equal(Appearance.Palettes, NameKey().Matches(names.Groups[1].Value).Select(m => m.Groups[1].Value));
        }
    }

    [Fact]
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
    public async Task The_server_the_page_the_stylesheet_the_files_and_both_languages_know_the_same_backgrounds()
    {
        var page = PatternList().Match(Source("Scripts", "theme.ts"));
        Assert.True(page.Success, "PATTERNS not found in theme.ts");
        Assert.Equal(Appearance.Patterns, Quoted().Matches(page.Groups[1].Value).Select(m => m.Groups[1].Value));

        var css = Source("wwwroot", "css", "gom.css");
        var tiles = Appearance.Patterns.Skip(1).Except(Appearance.Washes).ToList();
        Assert.Equal(tiles, PatternRule().Matches(css).Select(m => m.Groups[1].Value));   // plain has no tile, a wash has none either
        // The mix the contrast test works out (22% light, 48% dark, 24% pure black) is the one the stylesheet draws.
        Assert.Contains("light-dark(color-mix(in srgb, var(--btn) 22%, var(--bg)), color-mix(in srgb, var(--btn) 48%, var(--bg)))", css);
        Assert.Contains("light-dark(color-mix(in srgb, var(--btn) 22%, var(--bg)), color-mix(in srgb, var(--btn) 24%, var(--bg)))", css);
        foreach (var wash in Appearance.Washes) Assert.Matches($@"\.backdrop\[data-pattern=""{wash}""\] \{{ background: ", css);
        Assert.Equal(Appearance.Patterns.TakeLast(Appearance.Washes.Count), Appearance.Washes);   // the washes come last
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

    /// <summary>
    /// Every colour, light and dark: white on the button, links on the page, the tint's text on the tint, the words and times on your
    /// own bubble, and grey text (a day, a notice) where it crosses the background's pattern, all at least 4.5 to 1 (WCAG AA), worked
    /// out from the stylesheet itself.
    /// </summary>
    [Fact]
    public void Every_colour_is_readable_in_light_in_dark_and_on_pure_black()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var neutrals = Tokens(css[css.IndexOf(":root {", StringComparison.Ordinal)..css.IndexOf("\n}\n", StringComparison.Ordinal)]);
        var sageAt = css.IndexOf(":root, [data-palette=\"sage\"] {", StringComparison.Ordinal);
        var palettes = new Dictionary<string, Dictionary<string, (string Light, string Dark)>>
        {
            ["sage"] = Tokens(css[sageAt..css.IndexOf('}', sageAt)]),
        };
        foreach (Match m in CssBlock().Matches(css)) palettes[m.Groups[1].Value] = Tokens(css[m.Index..css.IndexOf('}', m.Index)]);
        Assert.Equal(Appearance.Palettes.Count, palettes.Count);

        // Pure black replaces the dark half of the neutrals (--black-bg for --bg, and so on); the accents keep their dark values.
        var blackAt = css.IndexOf(":root[data-black] {", StringComparison.Ordinal);
        Assert.True(blackAt >= 0, "no pure black block");
        var black = Tokens(css[blackAt..css.IndexOf('}', blackAt)]).ToDictionary(k => "--" + k.Key["--black-".Length..], k => k.Value.Dark);
        Assert.Equal(["--bg", "--border", "--hover", "--muted", "--press", "--surface", "--text"], black.Keys.Order());

        var low = new List<string>();
        foreach (var (code, t) in palettes)
            foreach (var mode in new[] { "light", "dark", "black" })
            {
                string V(Dictionary<string, (string Light, string Dark)> from, string name) =>
                    mode == "light" ? from[name].Light : mode == "black" && from == neutrals && black.TryGetValue(name, out var b) ? b : from[name].Dark;
                var pairs = new (string What, string Fore, string Back)[]
                {
                    ("white on the button", V(neutrals, "--on-btn"), V(t, "--btn")),
                    ("link on the page", V(t, "--link"), V(neutrals, "--bg")),
                    ("grey text on a card", V(neutrals, "--muted"), V(neutrals, "--surface")),
                    ("tint text on the tint", V(t, "--tint-text"), V(t, "--tint")),
                    ("words on your bubble", V(neutrals, "--text"), V(t, "--out")),
                    ("times on your bubble", V(neutrals, "--muted"), V(t, "--out")),
                    ("grey text on the background's pattern", V(neutrals, "--muted"), V(t, "--pat")),
                    ("grey text on a wash", V(neutrals, "--muted"), Mix(V(neutrals, "--bg"), V(t, "--btn"), mode == "light" ? .22 : mode == "dark" ? .48 : .24)),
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
    /// The gradients are the last eighteen colours, and only they have one (--mine): your own messages in white on it, so white must be at
    /// least 4.5 to 1 on every point of it, worked out in sRGB as browsers draw a linear-gradient by default.
    /// </summary>
    [Fact]
    public void Every_gradient_is_one_of_the_last_eighteen_colours_and_white_is_readable_on_every_point_of_it()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var gradients = new List<string>();
        var low = new List<string>();
        foreach (Match m in CssBlock().Matches(css))
        {
            var t = Tokens(css[m.Index..css.IndexOf('}', m.Index)]);
            if (!t.TryGetValue("--mine", out var mine)) continue;
            gradients.Add(m.Groups[1].Value);
            Assert.Equal("#FFFFFF", t["--mine-ink"].Light);
            var stops = Hex().Matches(mine.Light).Select(h => h.Value).ToArray();
            Assert.True(stops.Length >= 2, $"{m.Groups[1].Value}: a gradient needs two colours or more");
            Assert.Equal(t["--btn"].Light, stops[0]);   // the buttons take the first colour
            for (var s = 0; s + 1 < stops.Length; s++)
                for (var k = 0; k <= 20; k++)
                {
                    var point = Mix(stops[s], stops[s + 1], k / 20.0);
                    var ratio = Contrast("#FFFFFF", point);
                    if (ratio < 4.5) low.Add($"{m.Groups[1].Value} at {point}: {ratio:0.00}");
                }
        }
        Assert.Equal(Appearance.Palettes.Skip(24), gradients);
        Assert.Empty(low);
    }

    /// <summary>
    /// A colour must not vanish against the dark page: its button (and every point of a gradient) is at least 2.2 to 1 against the dark
    /// background, as the least of the colours before it was (Vang, 2.24). A near-black colour was lost there: its dot and its bubble
    /// had no edge. Not the 3 to 1 of WCAG's non-text rule: white on the button needs 4.5 to 1, and the two together leave too narrow a
    /// band for the colours Gom has.
    /// </summary>
    [Fact]
    public void No_colour_and_no_point_of_a_gradient_vanishes_against_the_dark_page()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var neutrals = Tokens(css[css.IndexOf(":root {", StringComparison.Ordinal)..css.IndexOf("\n}\n", StringComparison.Ordinal)]);
        var page = neutrals["--bg"].Dark;
        var sageAt = css.IndexOf(":root, [data-palette=\"sage\"] {", StringComparison.Ordinal);
        var blocks = new List<(string Code, Dictionary<string, (string Light, string Dark)> Tokens)> { ("sage", Tokens(css[sageAt..css.IndexOf('}', sageAt)])) };
        foreach (Match m in CssBlock().Matches(css)) blocks.Add((m.Groups[1].Value, Tokens(css[m.Index..css.IndexOf('}', m.Index)])));
        var low = new List<string>();
        foreach (var (code, t) in blocks)
        {
            var stops = t.TryGetValue("--mine", out var mine) ? Hex().Matches(mine.Light).Select(h => h.Value).ToArray() : [t["--btn"].Dark];
            for (var s = 0; s + 1 < Math.Max(stops.Length, 2); s++)
                for (var k = 0; k <= 20; k++)
                {
                    var point = stops.Length == 1 ? stops[0] : Mix(stops[s], stops[s + 1], k / 20.0);
                    var ratio = Contrast(point, page);
                    if (ratio < 2.2) low.Add($"{code} at {point}: {ratio:0.00}");
                }
        }
        Assert.Empty(low.Distinct());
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
    [GeneratedRegex(@"#[0-9A-Fa-f]{6}")]
    private static partial Regex Hex();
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
    public void The_open_row_in_settings_is_readable_in_every_colour()
    {
        var css = Source("wwwroot", "css", "gom.css");
        var tint = Regex.Match(css, @"\.nav a\[aria-current=""page""\], a\.profile\[aria-current=""page""\] \{ background: color-mix\(in srgb, var\(--btn\) (\d+)%, var\(--surface\)\)");
        var title = Regex.Match(css, @"\.nav a\[aria-current=""page""\] \.t b \{ color: var\((--[a-z-]+)\); \}");
        Assert.True(tint.Success && title.Success, "the rules of the open row were not found");
        var share = int.Parse(tint.Groups[1].Value, CultureInfo.InvariantCulture) / 100.0;

        var neutrals = Tokens(css[css.IndexOf(":root {", StringComparison.Ordinal)..css.IndexOf("\n}\n", StringComparison.Ordinal)]);
        var sageAt = css.IndexOf(":root, [data-palette=\"sage\"] {", StringComparison.Ordinal);
        var palettes = new List<(string, Dictionary<string, (string Light, string Dark)>)> { ("sage", Tokens(css[sageAt..css.IndexOf('}', sageAt)])) };
        foreach (Match m in CssBlock().Matches(css)) palettes.Add((m.Groups[1].Value, Tokens(css[m.Index..css.IndexOf('}', m.Index)])));
        Assert.Equal(Appearance.Palettes.Count, palettes.Count);

        var low = new List<string>();
        foreach (var (code, t) in palettes)
            foreach (var light in new[] { true, false })
            {
                string V(Dictionary<string, (string Light, string Dark)> from, string name) => light ? from[name].Light : from[name].Dark;
                var back = Mix(V(neutrals, "--surface"), V(t, "--btn"), share);
                var name = title.Groups[1].Value;
                foreach (var (what, fore) in new[] { ("title", V(t.ContainsKey(name) ? t : neutrals, name)), ("line under it", V(neutrals, "--muted")) })
                {
                    var ratio = Contrast(fore, back);
                    if (ratio < 4.5) low.Add($"{code} {(light ? "light" : "dark")}: {what} {ratio:0.00}");
                }
            }
        Assert.Empty(low);
    }

    /// <summary>
    /// A gradient is fixed to the screen, and a transform or a fade on a bubble or anything around it ends that: each bubble then
    /// shows the whole gradient, and a phone may leave it so until the page scrolls. So a phone's conversation is never animated
    /// itself: the browser slides a picture of the page (a view transition), in from the right and out again.
    /// </summary>
    [Fact]
    public void A_phones_conversation_slides_as_a_picture_and_is_never_animated_itself()
    {
        var css = Source("wwwroot", "css", "gom.css");
        Assert.Contains("html[data-slide=\"in\"]::view-transition-new(root) { animation: slide-in-snap ", css);
        Assert.Contains("html[data-slide=\"out\"]::view-transition-old(root) { animation: slide-out-snap ", css);
        Assert.Matches(@"@keyframes slide-in-snap \{ from \{ transform: translateX\(\d+px\); opacity: 0; \} \}", css);
        Assert.DoesNotContain("thread-in", css, StringComparison.Ordinal);
        // No rule gives the conversation pane or a message row an animation or a transition.
        Assert.DoesNotMatch(@"\.thread-pane[^{]*\{[^}]*\b(animation|transition):", css);
        Assert.DoesNotMatch(@"\.mrow[^{,]*\{[^}]*\banimation:[^}]*\b(thread|slide)", css);
    }
}
