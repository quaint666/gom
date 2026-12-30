using System.Net;

namespace Gom.Tests;

/// <summary>Words that show nothing are no words.</summary>
public class InvisibleMessageTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Patch = HttpMethod.Patch;

    private async Task<Guid> NewChat(string cookie)
    {
        var (b, _) = await app.Member();
        using var me = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        var mine = (await AppFixture.Json(me)).GetProperty("gomId").GetString()!;
        await using var db = app.Db.NewContext();
        await app.Befriend(db.Users.Single(u => u.GomId == mine), b);
        return await app.OpenChat(cookie, b.GomId);
    }

    [Theory]
    [Trait("Requirement", "MSG-70")]
    [InlineData("\u200B")]
    [InlineData("\u2800")]
    [InlineData("\u3164")]
    [InlineData("\uFEFF \u200B\n\u202E")]
    [InlineData("\u00A0\uFE0F")]
    public async Task A_message_of_only_invisible_characters_is_refused_as_empty_sent_or_edited(string words)
    {
        var (_, cookie) = await app.Member();
        var chat = await NewChat(cookie);
        using var kept = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "a\u200B" }, cookie);
        Assert.Equal(HttpStatusCode.OK, kept.StatusCode);
        var id = (await AppFixture.Json(kept)).GetProperty("id").GetGuid();

        using var sent = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = words }, cookie);
        using var edited = await app.Call(Patch, $"/api/conversations/{chat}/messages/{id}", new { body = words }, cookie);

        foreach (var r in new[] { sent, edited })
        {
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Equal("empty_message", (await AppFixture.Json(r)).GetProperty("error").GetString());
        }
    }

    [Fact]
    [Trait("Requirement", "MSG-70")]
    public async Task A_picture_with_an_invisible_caption_goes_with_no_words()
    {
        var (_, cookie) = await app.Member();
        var chat = await NewChat(cookie);
        using var up = await app.CallBytes(Post, $"/api/conversations/{chat}/attachments?name=ghi.txt", [1, 2, 3], cookie);
        var file = (await AppFixture.Json(up)).GetProperty("id").GetGuid();

        using var sent = await app.Call(Post, $"/api/conversations/{chat}/messages",
            new { clientId = Guid.NewGuid(), body = "\u200B", attachments = new[] { file } }, cookie);

        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        Assert.Equal("", (await AppFixture.Json(sent)).GetProperty("body").GetString());
    }
}
