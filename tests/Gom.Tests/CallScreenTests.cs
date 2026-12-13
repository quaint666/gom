using System.Net;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Data;

namespace Gom.Tests;

/// <summary>
/// Screen sharing in a call, the server's half: when a call may carry a screen. It is offered only when every device that would ring
/// can show it.
/// </summary>
public class CallScreenTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post;

    private sealed record Pair(User A, string CA, User B, string CB, Guid Chat);

    /// <param name="screen">What B's app says it can do; null: an app from before screen sharing.</param>
    /// <param name="video">Whether B's app takes video.</param>
    private async Task<Pair> Friends(bool? screen = true, bool video = true)
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        await app.App(ca, video: true, screen: true);
        await app.App(cb, video: video, screen: screen);
        return new Pair(a, ca, b, cb, await app.OpenChat(ca, b.GomId));
    }

    private async Task<bool> MayShare(Pair p)
    {
        using var r = await app.Call(Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA);
        return (await AppFixture.Json(r)).GetProperty("screen").GetBoolean();
    }

    // ---- who can show a screen

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(null, false)]
    public async Task Before_calling_a_device_hears_whether_a_screen_can_be_shared(bool? appShows, bool expected) =>
        Assert.Equal(expected, await MayShare(await Friends(appShows)));

    [Theory]
    [InlineData("3", true)]
    [InlineData("2", false)]
    public async Task Every_page_that_would_ring_must_show_a_screen(string calls, bool expected)
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, calls);
        Assert.Equal(expected, await MayShare(p));
    }

    [Fact]
    public async Task A_page_that_shows_a_screen_still_takes_calls_and_video()
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, "3");
        using var r = await app.Call(Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA);
        Assert.True((await AppFixture.Json(r)).GetProperty("video").GetBoolean());
    }

    [Fact]
    public async Task A_page_alone_that_shows_a_screen_can_be_called()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        using var page = await app.Page(cb, "3");
        var chat = await app.OpenChat(ca, b.GomId);
        using var r = await app.Call(Post, "/api/calls/relay", new { conversationId = chat }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task No_screen_is_offered_where_no_picture_is()
    {
        var p = await Friends(screen: true, video: false);
        Assert.False(await MayShare(p));
    }
}
