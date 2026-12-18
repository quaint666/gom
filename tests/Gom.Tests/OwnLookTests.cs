using System.Net;
using System.Text.Json;

namespace Gom.Tests;

/// <summary>A person's own colour and background for a conversation, and whether its words are hidden on their card: theirs alone.</summary>
public class OwnLookTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Put = HttpMethod.Put, Get = HttpMethod.Get;

    private async Task<(string CA, string CB, Guid Chat)> Pair()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        return (ca, cb, await app.OpenChat(ca, b.GomId));
    }

    private async Task<HttpStatusCode> Set(string cookie, Guid chat, string what, object body)
    {
        using var r = await app.Call(Put, $"/api/conversations/{chat}/{what}", body, cookie);
        return r.StatusCode;
    }

    private async Task<(string? Mine, string? MyPattern, bool Hidden, string? Shared)> Listed(string cookie, Guid chat)
    {
        using var r = await app.Call(Get, "/api/conversations", cookie: cookie);
        var c = (await AppFixture.Json(r)).EnumerateArray().Single(x => x.GetProperty("id").GetGuid() == chat);
        return (c.GetProperty("myPalette").GetString(), c.GetProperty("myPattern").GetString(), c.GetProperty("wordsHidden").GetBoolean(), c.GetProperty("palette").GetString());
    }

    [Fact]
    [Trait("Requirement", "SET-7")]
    public async Task Your_own_look_is_seen_by_you_alone_and_stays_when_the_shared_one_changes()
    {
        var (ca, cb, chat) = await Pair();

        Assert.Equal(HttpStatusCode.NoContent, await Set(ca, chat, "my-look", new { palette = "troi", pattern = "nonla" }));
        Assert.Equal(HttpStatusCode.NoContent, await Set(cb, chat, "look", new { palette = "man", pattern = (string?)null }));

        Assert.Equal(("troi", "nonla", false, "man"), await Listed(ca, chat));
        Assert.Equal((null, null, false, "man"), await Listed(cb, chat));
    }

    [Fact]
    [Trait("Requirement", "SET-7")]
    public async Task Both_empty_follows_the_shared_one_again()
    {
        var (ca, _, chat) = await Pair();
        await Set(ca, chat, "my-look", new { palette = "troi", pattern = "nonla" });

        Assert.Equal(HttpStatusCode.NoContent, await Set(ca, chat, "my-look", new { palette = (string?)null, pattern = (string?)null }));

        Assert.Equal((null, null, false, null), await Listed(ca, chat));
    }

    [Fact]
    [Trait("Requirement", "SET-7")]
    public async Task Your_own_look_writes_no_line_in_the_conversation()
    {
        var (ca, _, chat) = await Pair();
        await Set(ca, chat, "my-look", new { palette = "troi", pattern = "nonla" });

        using var r = await app.Call(Get, $"/api/conversations/{chat}/messages", cookie: ca);

        Assert.Empty((await AppFixture.Json(r)).GetProperty("messages").EnumerateArray());
    }

    [Fact]
    [Trait("Requirement", "MSG-51")]
    public async Task Hiding_the_words_is_yours_alone_and_can_be_undone()
    {
        var (ca, cb, chat) = await Pair();

        Assert.Equal(HttpStatusCode.NoContent, await Set(ca, chat, "words-hidden", new { on = true }));
        Assert.True((await Listed(ca, chat)).Hidden);
        Assert.False((await Listed(cb, chat)).Hidden);

        await Set(ca, chat, "words-hidden", new { on = false });
        Assert.False((await Listed(ca, chat)).Hidden);
    }

    [Fact]
    [Trait("Requirement", "SET-7")]
    public async Task Only_a_member_sets_them_and_only_to_known_values()
    {
        var (ca, _, chat) = await Pair();
        var (_, outsider) = await app.Member();

        Assert.Equal(HttpStatusCode.NotFound, await Set(outsider, chat, "my-look", new { palette = "troi" }));
        Assert.Equal(HttpStatusCode.NotFound, await Set(outsider, chat, "words-hidden", new { on = true }));
        Assert.Equal(HttpStatusCode.BadRequest, await Set(ca, chat, "my-look", new { palette = "not-a-colour" }));
        Assert.Equal(HttpStatusCode.BadRequest, await Set(ca, chat, "my-look", new { pattern = "not-a-pattern" }));
        Assert.Equal(HttpStatusCode.BadRequest, await Set(ca, chat, "words-hidden", new { }));
        using var anonymous = await app.Call(Put, $"/api/conversations/{chat}/my-look", new { palette = "troi" });
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        Assert.Equal((null, null, false, null), await Listed(ca, chat));
    }
}
