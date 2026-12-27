using Gom.Web.Auth;

namespace Gom.Tests;

public class GomIdTests
{
    [Theory]
    [Trait("Requirement", "ACC-2")]
    [InlineData("abc")]
    [InlineData("me_2")]
    [InlineData("a1234567890123456789")] // 20 characters
    public void Accepts_lowercase_letters_digits_and_underscore_from_3_to_20(string id) =>
        Assert.True(GomId.IsValid(id));

    [Theory]
    [Trait("Requirement", "ACC-2")]
    [InlineData("ab")]                      // too short
    [InlineData("a12345678901234567890")]   // 21 characters
    [InlineData("Abc")]                     // uppercase
    [InlineData("a-b")]
    [InlineData("a b")]
    [InlineData("mẹ_ơi")]                   // non-ASCII
    [InlineData("")]
    public void Rejects_everything_else(string id) =>
        Assert.False(GomId.IsValid(id));

    [Theory]
    [Trait("Requirement", "ACC-2")]
    [InlineData("admin")]
    [InlineData("ops")]
    [InlineData("gom")]
    public void Rejects_reserved_words(string id) =>
        Assert.False(GomId.IsValid(id));
}

public class PasswordPolicyTests
{
    private static PasswordProblem Check(string password, bool twoStep = false, string gomId = "minh") => PasswordPolicy.Check(password, gomId, twoStep);

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public void Accepts_a_long_enough_password_with_spaces() => Assert.Equal(PasswordProblem.None, Check("bánh mì trứng 2026"));

    [Theory]
    [Trait("Requirement", "ACC-5")]
    [InlineData(14, false, PasswordProblem.TooShort)]
    [InlineData(15, false, PasswordProblem.None)]
    [InlineData(9, true, PasswordProblem.TooShort)]
    [InlineData(10, true, PasswordProblem.None)]
    public void Needs_15_characters_or_10_with_two_step(int length, bool twoStep, PasswordProblem expected) =>
        Assert.Equal(expected, Check("vqzkwjxhfnrtmpb"[..length], twoStep));

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public void Counts_characters_not_bytes() =>
        // 14 Vietnamese letters are 14 characters even though they take more than 15 bytes.
        Assert.Equal(PasswordProblem.TooShort, Check(new string('ặ', 14)));

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public void Rejects_more_than_128_characters() => Assert.Equal(PasswordProblem.TooLong, Check(new string('x', 129)));

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public void Accepts_exactly_128_characters() => Assert.Equal(PasswordProblem.None, Check(new string('x', 128)));

    [Theory]
    [Trait("Requirement", "ACC-5")]
    [InlineData("qwertyuiopasdfghjkl", false)]
    [InlineData("QwertyUiopAsdfghjkl", false)]
    [InlineData("manchesterunited", false)]
    [InlineData("password123", true)]
    [InlineData("vietnam2026", true)]
    public void Rejects_common_and_leaked_passwords_in_any_case(string password, bool twoStep) =>
        Assert.Equal(PasswordProblem.TooCommon, Check(password, twoStep));

    [Theory]
    [Trait("Requirement", "ACC-34")]
    [InlineData("contrase\u00F1a")]
    [InlineData("contrasen\u0303a")]   // the same word, its letter typed as two
    public void A_common_password_is_known_however_its_letters_are_typed(string password) =>
        Assert.Equal(PasswordProblem.TooCommon, Check(password, twoStep: true));

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public void Knows_thousands_of_passwords() => Assert.True(PasswordPolicy.CommonCount >= 3000, $"{PasswordPolicy.CommonCount}");

    [Theory]
    [Trait("Requirement", "ACC-5")]
    [InlineData("gom12345678901234")]
    [InlineData("GOM-gom-gom-gom-2026")]
    [InlineData("minh.minh.minh.2024")]
    [InlineData("2026!!minhgom!!2026")]
    public void Rejects_a_password_made_only_of_the_Gom_ID_or_gom(string password) => Assert.Equal(PasswordProblem.HasName, Check(password));

    [Theory]
    [Trait("Requirement", "ACC-5")]
    [InlineData("gom nhà mình vui lắm")]
    [InlineData("minh thích ăn phở bò")]
    [InlineData("482915736028417395")]   // no name in it: not this rule's business
    public void Allows_the_name_inside_a_longer_phrase(string password) => Assert.Equal(PasswordProblem.None, Check(password));
}

public class PasswordServiceTests
{
    // Few iterations keep the tests fast; the real count comes from configuration.
    private static PasswordService Service(int iterations = 1_000) => new(iterations);

    [Fact]
    // no requirement: the password hasher's own parts
    public void A_hashed_password_verifies()
    {
        var hash = Service().Hash("correct horse battery");
        Assert.Equal(PasswordCheck.Ok, Service().Verify(hash, "correct horse battery"));
    }

    [Fact]
    // no requirement: the password hasher's own parts
    public void A_wrong_password_fails()
    {
        var hash = Service().Hash("correct horse battery");
        Assert.Equal(PasswordCheck.Wrong, Service().Verify(hash, "correct horse batterY"));
    }

    [Fact]
    // no requirement: the password hasher's own parts
    public void The_same_password_gets_a_different_hash_each_time() =>
        Assert.NotEqual(Service().Hash("correct horse battery"), Service().Hash("correct horse battery"));

    [Fact]
    // no requirement: the password hasher's own parts
    public void A_hash_made_with_fewer_iterations_is_flagged_for_rehash()
    {
        var old = Service(1_000).Hash("correct horse battery");
        Assert.Equal(PasswordCheck.OkRehash, Service(2_000).Verify(old, "correct horse battery"));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public void Burning_time_for_a_missing_user_takes_a_real_checks_work()
    {
        // Used when the Gom ID does not exist, so timing does not reveal it.
        var service = new PasswordService(200_000);
        var hash = service.Hash("x-correct-password");
        service.BurnTime("warm-up");

        var real = System.Diagnostics.Stopwatch.StartNew();
        service.Verify(hash, "other-password");
        real.Stop();

        var burn = System.Diagnostics.Stopwatch.StartNew();
        service.BurnTime("other-password");
        burn.Stop();

        Assert.True(burn.Elapsed > real.Elapsed / 2, $"burn {burn.Elapsed.TotalMilliseconds} ms, real check {real.Elapsed.TotalMilliseconds} ms");
    }
}

public class TokenTests
{
    [Fact]
    [Trait("Requirement", "ACC-8")]
    public void A_token_is_43_url_safe_characters_and_never_repeats()
    {
        var a = Tokens.New();
        var b = Tokens.New();
        Assert.Matches("^[A-Za-z0-9_-]{43}$", a.Token);
        Assert.NotEqual(a.Token, b.Token);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public void The_stored_hash_is_32_bytes_and_matches_the_token()
    {
        var t = Tokens.New();
        Assert.Equal(32, t.Hash.Length);
        Assert.Equal(t.Hash, Tokens.Hash(t.Token));
    }

    [Fact]
    // no requirement: the token maker's own parts
    public void Different_tokens_have_different_hashes() =>
        Assert.NotEqual(Tokens.Hash("a"), Tokens.Hash("b"));
}
