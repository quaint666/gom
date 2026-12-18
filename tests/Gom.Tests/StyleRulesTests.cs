using System.Globalization;
using System.Text.RegularExpressions;

namespace Gom.Tests;

/// <summary>
/// The look's rules (docs/redesign.md sections 4 and 12), checked on the stylesheet's parts: a colour is written only in the tokens
/// file, a corner is 8, 16, 24 or round, no text is under 13 px, nothing is !important, and no movement lasts over 200 ms (waiting ones,
/// that repeat, excepted). A part that has not been restyled yet is listed in <see cref="NotYet"/>; the PR that restyles it takes it off
/// the list, so the list only shrinks.
/// </summary>
public partial class StyleRulesTests
{
    /// <summary>The parts still in the old look. Remove a part here in the same PR that restyles it.</summary>
    private static readonly string[] NotYet = [];

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_requests_row_lines_up_a_card_with_a_cover_has_no_gutter_and_an_open_row_menu_hides_the_time()
    {
        var dir = StylesDir();
        // Both classes: the row is also a ".item.board", whose margin pushed it out to the side when this one lost to it.
        Assert.Matches(@"\.item\.requests-row \{[^}]*margin: 0;", File.ReadAllText(Path.Combine(dir, "31-contacts.css")));
        // A kept gutter stopped a card's cover short of its right edge.
        Assert.Matches(@"dialog\.pcard:not\(:has\(\.pf-cover\)\)[^{}]*\{ scrollbar-gutter: stable; \}", File.ReadAllText(Path.Combine(dir, "10-base.css")));
        Assert.Matches(@"@media not \(\(hover: hover\) and \(pointer: fine\)\) \{[\s\S]*?\.row:has\(\.row-more\[aria-expanded=""true""\]\) \.tm \{ visibility: hidden; \}", File.ReadAllText(Path.Combine(dir, "20-shell.css")));
    }


    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_shared_screen_fills_a_computers_window_with_room_for_two_lines_of_note_and_a_phones_is_as_it_was()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "80-calls.css"));
        // A computer's window (from 900 px): the call is as wide and tall as the window allows, not 1100 by 92vh.
        Assert.Matches(@"@media \(min-width: 900px\) \{[^@]*?\.call-box\.with-picture\[data-screen\] \{ inline-size: min\(1500px, 96vw\); block-size: 96vh; \}", css);
        // The line above the buttons is two lines at most there, and the screen keeps room for two (it was room for one, so three lines sat on the picture).
        Assert.Matches(@"@media \(min-width: 900px\) \{[^@]*?\.call-box\[data-screen\] \.call-note \{ max-inline-size: min\(560px, 100%\); \}", css);
        Assert.Matches(@"\.call-box\[data-screen\]:has\(\.call-note\) \.call-stage \{ inset-block-end: 204px; \}", css);
        Assert.Matches(@"@media \(min-width: 900px\) \{ \.call-box\[data-screen\]:has\(\.call-turn\):has\(\.call-note\) \.call-stage \{ inset-block-end: 268px; \} \}", css);
        // A phone and a tablet (under 900 px) keep what they had: the stage's room above and below, and the tiles under the screen.
        Assert.Matches(@"\.call-box\[data-screen\] \.call-stage \{ position: absolute; inset: 76px 0 144px; overflow: hidden; \}", css);
        Assert.Matches(@"@media \(max-width: 899px\) \{\s*\.call-box\[data-screen\] \.call-self \{ inset-block: auto 150px; inset-inline: 50% auto; margin-inline-start: 6px; \}", css);
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void On_a_computer_with_a_pointer_their_screen_takes_the_whole_box_and_the_name_and_buttons_lie_over_it_and_fade_and_a_touch_screen_keeps_its_room()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "80-calls.css"));
        var start = css.IndexOf("@media (min-width: 900px) and (hover: hover) {", StringComparison.Ordinal);
        Assert.True(start >= 0, "the rules for a computer with a pointer are in their own media query");
        var block = css[start..css.IndexOf("\n}\n", start, StringComparison.Ordinal)];
        // The stage has no room kept above and below (the controls lie over it), also with a note and a turn button.
        Assert.Contains(".call-box[data-screen] .call-stage, .call-box[data-screen]:has(.call-note) .call-stage, .call-box[data-screen]:has(.call-turn):has(.call-note) .call-stage { inset-block: 0; }", block);
        // The name at the top and the buttons at the bottom, over the picture, on a shade, centred (the 128 px cap of a picture's name would push it aside).
        Assert.Matches(@"\.call-box\[data-screen\] \.call-who \{ position: absolute; inset-block-start: 0; inset-inline: 0;[^}]*max-inline-size: none;[^}]*linear-gradient", block);
        Assert.Matches(@"\.call-box\[data-screen\] \.call-ctl \{ position: absolute; inset-block-end: 0; inset-inline: 0;[^}]*linear-gradient", block);
        // They fade (and stop taking presses) when the page marks the box idle; a focused button does not keep them (the app focuses one itself).
        Assert.Contains(".call-box[data-screen][data-idle] :is(.call-who, .call-ctl, .call-min, .call-tools) { opacity: 0; pointer-events: none; }", block);
        Assert.DoesNotContain("focus-visible", block);
        // Nothing of this is outside that media query: a phone, a tablet and a touch screen keep the stage's room above and below.
        Assert.DoesNotContain("[data-idle]", css[..start] + css[(start + block.Length)..]);
        Assert.Matches(@"\.call-box\[data-screen\] \.call-stage \{ position: absolute; inset: 76px 0 144px; overflow: hidden; \}", css);
    }

    private static string StylesDir()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        return Path.Combine(dir!.FullName, "src", "Gom.Web", "Styles");
    }

    /// <summary>Each checked part with its text, comments removed.</summary>
    private static IEnumerable<(string Name, string Css)> Parts() =>
        Directory.GetFiles(StylesDir(), "*.css").Order().Select(f => (Path.GetFileName(f), Comments().Replace(File.ReadAllText(f), "")))
            .Where(p => !NotYet.Contains(p.Item1));

    /// <summary>Every declaration of a part: property and value (a nested block's too, since the text is read flat).</summary>
    private static IEnumerable<(string Name, string Property, string Value)> Declarations() =>
        Parts().SelectMany(p => Declaration().Matches(p.Css).Select(m => (p.Name, m.Groups[1].Value.Trim().ToLowerInvariant(), m.Groups[2].Value.Trim())));

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_list_of_parts_not_yet_restyled_names_parts_that_exist()
    {
        var all = Directory.GetFiles(StylesDir(), "*.css").Select(f => Path.GetFileName(f)).ToHashSet();
        Assert.All(NotYet, n => Assert.Contains(n, all));
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_colour_is_written_only_in_the_tokens_file()
    {
        var found = Parts().Where(p => p.Name != "00-tokens.css")
            .SelectMany(p => Colour().Matches(p.Css).Select(m => $"{p.Name}: {m.Value}")).Distinct().ToList();
        Assert.Empty(found);
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_corner_is_8_16_24_or_round()
    {
        var bad = new List<string>();
        foreach (var (name, property, value) in Declarations().Where(d => d.Property.Contains("radius", StringComparison.Ordinal)))
            foreach (var part in value.Split(' ', StringSplitOptions.RemoveEmptyEntries))
                if (!Corner().IsMatch(part)) bad.Add($"{name}: {property}: {value}");
        Assert.Empty(bad.Distinct());
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void No_text_is_under_13_px()
    {
        var bad = Declarations().Where(d => d.Property == "font-size" && FontPx().Match(d.Value) is { Success: true } m
            && double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) < 13).Select(d => $"{d.Name}: {d.Value}").Distinct().ToList();
        Assert.Empty(bad);
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void Nothing_is_important()
    {
        Assert.Empty(Declarations().Where(d => d.Value.Contains("!important", StringComparison.Ordinal)).Select(d => $"{d.Name}: {d.Property}"));
    }

    [Fact]
    [Trait("Requirement", "UX-5")]
    public void No_movement_lasts_over_200_ms_unless_it_waits_and_repeats()
    {
        var bad = new List<string>();
        foreach (var (name, property, value) in Declarations().Where(d => d.Property is "transition" or "animation" or "animation-duration" or "transition-duration" or "--dur"))
        {
            if (value.Contains("infinite", StringComparison.Ordinal)) continue;
            foreach (Match m in Time().Matches(value))
            {
                var ms = double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture) * (m.Groups[2].Value == "s" ? 1000 : 1);
                if (ms > 200) bad.Add($"{name}: {property}: {m.Value}");
            }
        }
        Assert.Empty(bad.Distinct());
    }

    /// <summary>The page's base rules (the body's font and colours, the icons' stroke, the hidden-for-the-eye class) come after the tokens.</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_base_rules_are_there()
    {
        var tokens = File.ReadAllText(Path.Combine(StylesDir(), "00-tokens.css"));
        Assert.Contains("font-family: \"Be Vietnam Pro\"", tokens);
        Assert.Matches(@"\.i \{[^}]*stroke: currentColor; fill: none", tokens);
        Assert.Contains(".sr-only {", tokens);
    }

    /// <summary>The foot bar rests at the bottom of its column while the list is still coming (it once sat at the top of an empty one).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_foot_bar_rests_at_the_bottom_whatever_is_loaded()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "25-tabbar.css"));
        Assert.Matches(@"\.tabbar \{[^}]*margin-block-start: auto;", css);
        Assert.Matches(@"\.has-foot \{[^}]*min-block-size: 100dvh;", css);
    }

    /// <summary>The cards of one row are as tall as the tallest (a card with a short preview once came out shorter than its neighbour).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_cards_of_a_row_are_equally_tall()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "27-cards.css"));
        Assert.Matches(@"\.hcard-cell \{[^}]*display: flex;", css);
        Assert.Matches(@"\.hcard \{[^}]*flex: 1;", css);
    }

    /// <summary>The 3 px accent line runs across the top of the list column too, so an installed app's title bar and the page meet in one straight line (it was lost once, with the side rail).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_accent_line_runs_across_the_top_of_every_desktop_column()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "60-desktop.css"));
        Assert.Matches(@"\.list-pane, \.info \{ border-block-start: 3px solid var\(--btn\); \}", css);
        Assert.Matches(@"\.thread-pane\.none \{ border-block-start: 3px solid var\(--btn\); \}", css);
        Assert.Matches(@"\.list-pane::before \{[^}]*block-size: 3px;", css);
    }

    [Fact]
    [Trait("Requirement", "MSG-22")]
    public void The_typing_line_takes_no_height_of_its_own_so_the_thread_does_not_jump()
    {
        var thread = File.ReadAllText(Path.Combine(StylesDir(), "30-thread.css"));
        Assert.Matches(@"(?m)^\.typing \{ position: absolute;", thread);
        Assert.Matches(@"(?m)^\.msgs \{[^}]*padding: 12px 12px 26px;", thread);
    }

    /// <summary>H's screenshots: an empty "typing" strip left a gap above the composer; the round actions' words were hidden on a wide screen; a scrolling column widened when its scrollbar came and went; the look dialog's title sat against the close button.</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_things_that_looked_wrong_stay_fixed()
    {
        var dir = StylesDir();
        var thread = File.ReadAllText(Path.Combine(dir, "30-thread.css"));
        Assert.Matches(@"\.typing:empty \{ display: none; \}", thread);

        var desktop = File.ReadAllText(Path.Combine(dir, "60-desktop.css"));
        Assert.DoesNotMatch(@"\.info-actions \.lbl \{ display: none; \}", desktop);

        var basecss = File.ReadAllText(Path.Combine(dir, "10-base.css"));
        Assert.Matches(@"scrollbar-width: thin", basecss);
        Assert.Matches(@"\.items, \.msgs, [^}]*scrollbar-gutter: stable", basecss);

        // The left column is one width in Chats, Contacts and Settings (it grew when changing place).
        var all = string.Join('\n', Directory.GetFiles(dir, "*.css").Select(File.ReadAllText));
        Assert.Matches(@":root \{ --column: 360px; \}", all);
        Assert.DoesNotMatch(@"grid-template-columns: \d+px minmax\(0, 1fr\)", all);

        // A touch shows no blue box or ring; the foot bar of Settings and Contacts rests at the bottom whatever has loaded (H: it jumped).
        Assert.Matches(@"\* \{ -webkit-tap-highlight-color: transparent; \}", basecss);
        Assert.Matches(@":focus:not\(:focus-visible\) \{ outline: 0; \}", basecss);
        var dialogs = File.ReadAllText(Path.Combine(dir, "90-dialogs.css"));
        Assert.Matches(@"\.settings-menu \{ display: flex; flex-direction: column; min-block-size: 100dvh; \}", dialogs);

        // H: no pill slides between choices or places; the lit choice just switches, with a fade.
        var seg = File.ReadAllText(Path.Combine(dir, "26-segmented.css"));
        Assert.DoesNotContain("translate", seg);
        Assert.DoesNotContain("seg-pill", seg);
        // Inside a .field or .card the generic "label" rule (display: block, a bottom margin) must not beat the choice's own labels (H: the words sat at the top).
        Assert.Matches(@"(?m)^\.seg \.seg-opt \{ position: relative; display: grid;", seg);
        Assert.DoesNotMatch(@"(?m)^\.seg-opt \{", seg);
        Assert.DoesNotMatch("view-transition-name: tab-pill", string.Join('\n', Directory.GetFiles(dir, "*.css").Select(File.ReadAllText)));

        var pages = File.ReadAllText(Path.Combine(dir, "40-pages.css"));
        Assert.Matches(@"\.pcard\.look \.look-head \{ justify-content: space-between;", pages);
        Assert.DoesNotMatch(@"\.look-body \{ block-size:", pages);
    }

    /// <summary>Yes-or-no settings are switches (the knob slides, the track fills, a tick shows), not tick boxes; a list to pick several from keeps its boxes (H: some parts still used the old design).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_yes_or_no_setting_is_a_switch_and_a_list_of_people_keeps_its_boxes()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "26-switch.css"));
        Assert.Contains("input[type=\"checkbox\"] { appearance: none;", css);
        Assert.Contains(".gswitch > input[type=\"checkbox\"]", css);   // the group's join-approval switch too
        Assert.Contains("translate: 20px 0;", css);
        Assert.Contains("content: \"\\2713\";", css);
    }

    /// <summary>The button that does a dangerous thing is solid red with white words and its own hover and press colours; one that only leads to it (opens a question, waits for the typed confirmation, or the quieter capsule) is outlined red (H).</summary>
    [Fact]
    [Trait("Requirement", "UX-10")]
    public void A_dangerous_button_is_solid_red_and_one_that_leads_to_it_is_outlined()
    {
        var dialogs = File.ReadAllText(Path.Combine(StylesDir(), "90-dialogs.css"));
        Assert.Matches(@"\.btn\.danger, \.btn\.secondary\.danger \{ background: var\(--danger\); color: var\(--on-danger\);", dialogs);
        Assert.Matches(@"\.btn\.danger:hover[^{]*\{ background: var\(--danger-hover\);", dialogs);
        Assert.Matches(@"\.btn\.danger:active[^{]*\{ background: var\(--danger-press\);", dialogs);
        Assert.Matches(@"\.btn\.danger-text, [^{]*\.btn\.danger\.ask, \.btn\.danger\.arm:disabled \{ background: transparent; color: var\(--err-text\); border: 1\.5px solid var\(--err-text\);", dialogs);
        var tokens = File.ReadAllText(Path.Combine(StylesDir(), "00-tokens.css"));
        Assert.Contains("--danger: ", tokens);
        Assert.Contains("--danger-press: ", tokens);
    }

    /// <summary>On a wide screen the bar of Settings and Contacts stays put and only the page under it scrolls, so the scrollbar starts below the bar (H: stray pixels at the window's top edge in the installed app).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_pane_beside_the_menu_scrolls_under_its_bar_not_as_a_whole()
    {
        var dialogs = File.ReadAllText(Path.Combine(StylesDir(), "90-dialogs.css"));
        Assert.Matches(@"\.settings-pane \{ display: flex; flex-direction: column; min-block-size: 0; overflow: hidden; \}", dialogs);
        Assert.Matches(@"\.settings-pane > \.page \{[^}]*overflow-y: auto;[^}]*scrollbar-gutter: stable;", dialogs);
        Assert.DoesNotMatch(@"\.settings-pane \{[^}]*overflow-y: auto", dialogs);
    }

    /// <summary>Dark is a little deeper than each pair's own dark half, by a slider (H): five blocks mix the dark surfaces with black by --lift, only when pure black is off; the default is the same in the stylesheet, the script and the first-paint file.</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void Dark_is_mixed_with_black_by_a_depth_the_slider_sets()
    {
        var tokens = File.ReadAllText(Path.Combine(StylesDir(), "00-tokens.css"));
        var blocks = Regex.Matches(tokens, @":root:not\(\[data-black\]\)[^{]*\{ (--black-bg: color-mix\(in srgb, #[0-9A-Fa-f]{6} var\(--lift\), #000\);[^}]*)\}");
        Assert.Equal(5, blocks.Count);
        foreach (Match b in blocks) foreach (var v in new[] { "bg", "surface", "border", "hover", "press", "pat", "card" }) Assert.Contains($"--black-{v}: color-mix(in srgb, #", b.Groups[1].Value);
        var web = Path.GetFullPath(Path.Combine(StylesDir(), ".."));
        var theme = File.ReadAllText(Path.Combine(web, "Scripts", "theme.ts"));
        var def = Regex.Match(theme, @"LIFT_DEFAULT = (\d+)").Groups[1].Value;
        Assert.Contains($":root {{ --lift: {def}%; }}", tokens);
        var init = File.ReadAllText(Path.Combine(web, "wwwroot", "theme-init.js"));
        Assert.Contains("gom-dark-lift", init);
        Assert.Contains("gom-dark-lift", theme);
    }

    /// <summary>A dangerous row in a list (remove a friend, block, leave, disband) is a calm row with red icon and words and a faint red wash under the pointer and the finger, not a solid red one (H); and a choice among many is a row that opens a sheet with its chosen option filled.</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_dangerous_row_is_calm_and_a_picker_fills_its_chosen_option()
    {
        var desktop = File.ReadAllText(Path.Combine(StylesDir(), "60-desktop.css"));
        Assert.Matches(@"\.gnav \.danger, [^{]*\{ color: var\(--err-text\); \}", desktop);
        Assert.DoesNotMatch(@"\.gnav \.danger[^{]*\{ background: var\(--danger\)", desktop);
        Assert.Matches(@"\.gnav \.danger:active \{ background: color-mix\(in srgb, var\(--danger\) 16%", desktop);
        Assert.Matches(@"@media \(hover: hover\) \{\s*\.gnav \.danger:hover \{ background: color-mix", desktop);
        var dialogs = File.ReadAllText(Path.Combine(StylesDir(), "90-dialogs.css"));
        Assert.Matches(@"\.pick-opt\[aria-pressed=""true""\] \{ background: var\(--btn\); color: var\(--on-btn\);", dialogs);
    }

    /// <summary>The chosen option is filled (segmented, and the rows of a choice list: no radio dot), the switch's knob is white in every mode, and no page swipes sideways (H).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_chosen_option_is_filled_the_knob_is_white_and_nothing_swipes_sideways()
    {
        var seg = File.ReadAllText(Path.Combine(StylesDir(), "26-segmented.css"));
        Assert.Matches(@"\.seg \.seg-opt:has\(input:checked\) \{ background: var\(--btn\); color: var\(--on-btn\);", seg);
        var pages = File.ReadAllText(Path.Combine(StylesDir(), "40-pages.css"));
        Assert.Matches(@"\.choice:has\(input:checked\) \{[^}]*background: var\(--btn\); color: var\(--on-btn\);", pages);
        Assert.Matches(@"\.choice input \{ position: absolute; opacity: 0;", pages);
        var sw = File.ReadAllText(Path.Combine(StylesDir(), "26-switch.css"));
        Assert.Contains("border-radius: 50%; background: var(--on-btn);", sw);
        var baseCss = File.ReadAllText(Path.Combine(StylesDir(), "10-base.css"));
        Assert.Contains("html, body { overflow-x: clip; }", baseCss);
        Assert.Matches(@"\.page \{ inline-size: 100%; max-inline-size: 440px;", baseCss);
    }

    /// <summary>On a phone the menu of Settings and of Contacts is fixed to the window and its list scrolls inside, so the page behind never moves (H: a slight swipe up was felt).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_phone_menus_of_settings_and_contacts_scroll_inside_and_the_page_does_not()
    {
        var css = File.ReadAllText(Path.Combine(StylesDir(), "90-dialogs.css"));
        Assert.Contains(".settings[data-open=\"\"] { position: fixed; inset: 0;", css);
        Assert.Contains(".settings[data-open=\"\"] .settings-menu .page { overflow-y: auto;", css);
    }

    /// <summary>A menu item and a list row are lit by :hover only on a pointer that can hover, so after a held finger lifts the item under it does not stay lit as if chosen (H).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void A_touch_does_not_leave_a_menu_item_or_a_row_lit()
    {
        var thread = File.ReadAllText(Path.Combine(StylesDir(), "30-thread.css"));
        Assert.Contains("@media (hover: hover) { .mi:hover {", thread);
        Assert.DoesNotMatch(@"(?m)^\.mi:hover", thread);
        var shell = File.ReadAllText(Path.Combine(StylesDir(), "20-shell.css"));
        Assert.Contains("@media (hover: hover) { .item:hover {", shell);
        Assert.DoesNotMatch(@"(?m)^\.item:hover", shell);
    }

    /// <summary>A sticker sent as an answer sat at the left edge of the quote above it, away from the side your messages are on (H).</summary>
    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void Your_sticker_under_a_quote_stays_on_your_side()
    {
        Assert.Contains(".mrow.out.sticker .bub { display: flex; flex-direction: column; align-items: flex-end; }", File.ReadAllText(Path.Combine(StylesDir(), "30-thread.css")));
    }

    [Fact]
    // no requirement: the look, from design/design-notes.md
    public void The_day_of_what_is_on_the_screen_stays_at_the_top_of_the_thread()
    {
        Assert.Matches(@"\.day \{ position: sticky; inset-block-start: 4px;", File.ReadAllText(Path.Combine(StylesDir(), "30-thread.css")));
    }

    [GeneratedRegex(@"/\*.*?\*/", RegexOptions.Singleline)]
    private static partial Regex Comments();
    [GeneratedRegex(@"(?<![\w-])([a-zA-Z-]+)\s*:\s*([^;{}]+?)\s*(?=;|\})")]
    private static partial Regex Declaration();
    [GeneratedRegex(@"#[0-9A-Fa-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(")]
    private static partial Regex Colour();
    [GeneratedRegex(@"^(0|8px|16px|24px|999px|50%|100%|inherit|0px|var\(--r-[a-z]+\)|/)$")]
    private static partial Regex Corner();
    [GeneratedRegex(@"^([0-9.]+)px$")]
    private static partial Regex FontPx();
    [GeneratedRegex(@"(?<![\w.-])([0-9.]+)(ms|s)\b")]
    private static partial Regex Time();
}
