using Gom.Web.Auth;

namespace Gom.Tests;

public class DisplayNameTests
{
    [Theory]
    [Trait("Requirement", "ACC-4")]
    [InlineData(null, "fallback_id")]
    [InlineData("", "fallback_id")]
    [InlineData("   ", "fallback_id")]
    [InlineData("  Mẹ Lan ", "Mẹ Lan")]
    public void Falls_back_to_the_ID_or_trims(string? input, string expected) =>
        Assert.Equal(expected, DisplayName.Normalize(input, "fallback_id"));

    [Fact]
    [Trait("Requirement", "ACC-4")]
    public void Accepts_exactly_60_characters() =>
        Assert.NotNull(DisplayName.Normalize(new string('x', 60), "f"));

    [Fact]
    [Trait("Requirement", "ACC-4")]
    public void Counts_what_a_person_sees_not_bytes() =>
        Assert.NotNull(DisplayName.Normalize(string.Concat(Enumerable.Repeat("ặ", 60)), "f"));

    [Fact]
    [Trait("Requirement", "ACC-4")]
    public void Rejects_more_than_60_characters() =>
        Assert.Null(DisplayName.Normalize(new string('x', 61), "f"));

    [Theory]
    [InlineData("two\nlines")]
    [InlineData("tab\there")]
    [InlineData("bell\a")]
    [InlineData("zero​width")]
    [InlineData("right‮to-left")]
    [Trait("Requirement", "ACC-20")]
    public void Rejects_control_and_invisible_formatting_characters(string input) =>
        Assert.Null(DisplayName.Normalize(input, "f"));

    [Theory]
    [InlineData("Nhà \U0001F468‍\U0001F469‍\U0001F467")]      // a family
    [InlineData("❤️‍\U0001F525")]                        // a heart on fire
    [InlineData("\U0001F468\U0001F3FD‍\U0001F4BB")]                // someone at a computer, with a skin tone
    [InlineData("\U0001F3F3️‍\U0001F308")]                    // the rainbow flag
    [Trait("Requirement", "ACC-20")]
    public void Takes_emoji_joined_into_one(string input) => Assert.Equal(input, DisplayName.Normalize(input, "f"));

    [Theory]
    [InlineData("M‍e")]                    // between letters it only makes a second name that looks the same
    [InlineData("Me‍")]
    [InlineData("‍Me")]
    [InlineData("‍")]
    [InlineData("\U0001F468‍")]
    [InlineData("\U0001F468‍a")]
    [Trait("Requirement", "ACC-20")]
    public void The_joiner_is_taken_between_emoji_only(string input) => Assert.Null(DisplayName.Normalize(input, "f"));

    [Fact]
    [Trait("Requirement", "ACC-4")]
    public void More_than_the_column_holds_is_refused()   // 31 flags: 31 characters to a reader, 62 to the database
    {
        Assert.NotNull(DisplayName.Normalize(string.Concat(Enumerable.Repeat("\U0001F1FB\U0001F1F3", 30)), "f"));
        Assert.Null(DisplayName.Normalize(string.Concat(Enumerable.Repeat("\U0001F1FB\U0001F1F3", 31)), "f"));
    }

    [Fact]
    [Trait("Requirement", "INV-7")]
    public void The_join_note_takes_joined_emoji_too_and_no_more_than_its_column()
    {
        const string family = "\U0001F468‍\U0001F469‍\U0001F467";
        Assert.Equal("Con của " + family, SignUpEndpoints.CleanNote("Con của " + family));
        Assert.Null(SignUpEndpoints.CleanNote("a‍b"));
        Assert.Null(SignUpEndpoints.CleanNote(string.Concat(Enumerable.Repeat(family, 150))));
    }
}
