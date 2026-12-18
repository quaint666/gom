using System.Net;
using System.Text.Json;

namespace Gom.Tests;

/// <summary>"Giới thiệu": what a person says about themself, seen by those who may see who they are.</summary>
public class AboutTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Put = HttpMethod.Put;
    private const string Family = "\U0001F468\u200D\U0001F469\u200D\U0001F467";   // three people joined into one picture

    private async Task<HttpResponseMessage> Say(string cookie, string? about) => await app.Call(Put, "/api/me/about", new { about }, cookie);

    private async Task<string?> Mine(string cookie)
    {
        using var me = await app.Call(Get, "/api/me", cookie: cookie);
        return (await AppFixture.Json(me)).GetProperty("about").GetString();
    }

    [Theory]
    [Trait("Requirement", "ACC-19")]
    [InlineData("  Thích cà phê sáng.  ", "Thích cà phê sáng.")]
    [InlineData("một\r\nhai\nba", "một\nhai\nba")]
    [InlineData("1\n2\n3\n4\n5", "1\n2\n3\n4\n5")]
    [InlineData("Nhà " + Family, "Nhà " + Family)]
    public async Task It_is_kept_trimmed_with_its_lines_and_joined_emoji(string typed, string kept)
    {
        var (_, ca) = await app.Member();
        using var r = await Say(ca, typed);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(kept, (await AppFixture.Json(r)).GetProperty("about").GetString());
        Assert.Equal(kept, await Mine(ca));
    }

    [Fact]
    [Trait("Requirement", "ACC-19")]
    public async Task Two_hundred_characters_are_taken_and_one_more_is_not()
    {
        var (_, ca) = await app.Member();
        using (var most = await Say(ca, new string('ạ', 200))) Assert.Equal(HttpStatusCode.OK, most.StatusCode);
        using var more = await Say(ca, new string('ạ', 201));
        Assert.Equal(HttpStatusCode.BadRequest, more.StatusCode);
        Assert.Equal("invalid_about", (await AppFixture.Json(more)).GetProperty("error").GetString());
        Assert.Equal(new string('ạ', 200), await Mine(ca));
    }

    [Theory]
    [Trait("Requirement", "ACC-19")]
    [InlineData("1\n2\n3\n4\n5\n6")]        // six lines
    [InlineData("a\u0007b")]                // a control character
    [InlineData("a\u202Eb")]                // turns the writing around
    [InlineData("a\u200Db")]                // the joiner, not between emoji
    [InlineData("a\u2028b")]                // another kind of line break
    public async Task Too_many_lines_or_hidden_characters_are_refused(string typed)
    {
        var (_, ca) = await app.Member();
        using var r = await Say(ca, typed);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-19")]
    public async Task More_than_the_column_holds_is_refused_not_an_error()
    {
        var (_, ca) = await app.Member();
        using var r = await Say(ca, string.Concat(Enumerable.Repeat(Family, 150)));   // 150 characters to a reader, 1200 units to the database
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }

    [Theory]
    [Trait("Requirement", "ACC-19")]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  \n ")]
    [InlineData("\u200D")]
    public async Task Nothing_takes_it_away(string? typed)
    {
        var (_, ca) = await app.Member();
        (await Say(ca, "có")).Dispose();
        using var r = await Say(ca, typed);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(JsonValueKind.Null, (await AppFixture.Json(r)).GetProperty("about").ValueKind);
        Assert.Null(await Mine(ca));
    }

    [Fact]
    [Trait("Requirement", "SEC-9")]
    public async Task A_friends_card_shows_it_and_a_stranger_gets_no_card()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (_, stranger) = await app.Member();
        await app.Befriend(a, b);
        (await Say(ca, "Ở Đà Lạt")).Dispose();
        using (var card = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb)) Assert.Equal("Ở Đà Lạt", (await AppFixture.Json(card)).GetProperty("about").GetString());
        using var none = await app.Call(Get, $"/api/people/{a.Id}", cookie: stranger);
        Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);
    }
}
