using System.Net;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Data;

namespace Gom.Tests;

/// <summary>
/// Screen sharing in a call, the server's half: when a call may carry a screen. It is offered only when every device that would ring
/// can show it, as a second picture stream in the first offer, after the camera's.
/// </summary>
public class CallScreenTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post;
    private const string Sound = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    private const string Picture = Sound + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n";
    private const string Screen = Picture + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n";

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

    private Task<HttpResponseMessage> Start(Pair p, string sdp) =>
        app.Call(Post, "/api/calls", new { conversationId = p.Chat, clientId = Guid.NewGuid(), sdp, v = CallEndpoints.ProtocolVersion }, p.CA);

    private async Task<Guid> Ringing(Pair p, string sdp)
    {
        using var r = await Start(p, sdp);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Accept(Guid id, string cookie, string sdp) =>
        app.Call(Post, $"/api/calls/{id}/accept", new { sdp, v = CallEndpoints.ProtocolVersion }, cookie);

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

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

    [Theory]
    [InlineData(Screen, true)]
    [InlineData(Picture, false)]
    public async Task Before_answering_a_device_hears_whether_this_call_carries_a_screen(string sdp, bool expected)
    {
        var p = await Friends();
        var id = await Ringing(p, sdp);
        using var r = await app.Call(Post, "/api/calls/relay", new { callId = id }, p.CB);
        Assert.Equal(expected, (await AppFixture.Json(r)).GetProperty("screen").GetBoolean());
    }

    // ---- offers and answers

    [Fact]
    public async Task An_offer_may_hold_sound_a_camera_and_a_screen_and_every_later_one_the_same()
    {
        var p = await Friends();
        var id = await Ringing(p, Screen);
        using (var r = await Accept(id, p.CB, Picture)) Assert.Equal("invalid_sdp", await ErrorOf(r));
        using (var r = await Accept(id, p.CB, Screen)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await app.Call(Post, $"/api/calls/{id}/sdp", new { type = "offer", sdp = Picture }, p.CA)) Assert.Equal("invalid_sdp", await ErrorOf(r));
        using (var r = await app.Call(Post, $"/api/calls/{id}/sdp", new { type = "offer", sdp = Screen }, p.CA)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task A_call_without_a_screen_does_not_gain_one_later()
    {
        var p = await Friends();
        var id = await Ringing(p, Picture);
        using (var r = await Accept(id, p.CB, Screen)) Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Theory]
    [InlineData("m=video 9 UDP/TLS/RTP/SAVPF 96\r\n")]
    [InlineData("m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n")]
    [InlineData("m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")]
    public async Task Nothing_follows_the_screen(string more)
    {
        var p = await Friends();
        using var r = await Start(p, Screen + more);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Theory]
    [InlineData("m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n")]
    [InlineData("m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")]
    public async Task Only_a_picture_stream_is_a_screen(string third)
    {
        var p = await Friends();
        using var r = await Start(p, Picture + third);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Fact]
    public async Task A_screen_is_not_offered_to_a_device_that_cannot_show_it()
    {
        var p = await Friends(screen: false);
        using var r = await Start(p, Screen);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    /// <summary>Two picture streams make a long offer, and a computer with many addresses writes each of them once a stream.</summary>
    [Fact]
    public async Task A_screen_offer_from_a_computer_with_many_addresses_is_taken()
    {
        var p = await Friends();
        const string address = "a=candidate:842163049 1 udp 1677729535 192.0.2.1 61000 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-id 1\r\n";
        var sdp = Screen + string.Concat(Enumerable.Repeat(address, 30_000 / address.Length));
        Assert.InRange(sdp.Length, 29_000, 31_000);
        using var r = await Start(p, sdp);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }
}
