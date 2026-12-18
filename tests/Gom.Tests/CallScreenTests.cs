using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Data;

namespace Gom.Tests;

/// <summary>
/// Screen sharing in a call, the server's half: when a call may carry a screen. It is offered only when every device that would ring
/// can show it, as a second picture stream in the first offer, after the camera's. One person shares at a time, and the server holds who.
/// </summary>
public class CallScreenTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post;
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

    private async Task<Guid> Answered(Pair p, string sdp)
    {
        var id = await Ringing(p, sdp);
        using var r = await Accept(id, p.CB, sdp);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return id;
    }

    private Task<HttpResponseMessage> Share(Guid id, string cookie, bool? on) => app.Call(Post, $"/api/calls/{id}/screen", new { on }, cookie);

    private async Task Shares(Guid id, string cookie, bool on)
    {
        using var r = await Share(id, cookie, on);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
    }

    private async Task<bool> PeerShares(Guid id, string cookie)
    {
        using var r = await app.Call(Get, $"/api/calls/{id}", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty("peerScreen").GetBoolean();
    }

    private Task<HttpResponseMessage> HangUp(Guid id, string cookie) => app.Call(Post, $"/api/calls/{id}/hangup", cookie: cookie);

    private static async Task<string?> Kind(WebSocket ws) => (await CallFixture.NextCall(ws)).GetProperty("kind").GetString();

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    // ---- who can show a screen

    [Theory]
    [Trait("Requirement", "CAL-12")]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(null, false)]
    public async Task Before_calling_a_device_hears_whether_a_screen_can_be_shared(bool? appShows, bool expected) =>
        Assert.Equal(expected, await MayShare(await Friends(appShows)));

    [Theory]
    [Trait("Requirement", "CAL-12")]
    [InlineData("3", true)]
    [InlineData("2", false)]
    public async Task Every_page_that_would_ring_must_show_a_screen(string calls, bool expected)
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, calls);
        Assert.Equal(expected, await MayShare(p));
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task A_page_that_shows_a_screen_still_takes_calls_and_video()
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, "3");
        using var r = await app.Call(Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA);
        Assert.True((await AppFixture.Json(r)).GetProperty("video").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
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
    [Trait("Requirement", "CAL-12")]
    public async Task No_screen_is_offered_where_no_picture_is()
    {
        var p = await Friends(screen: true, video: false);
        Assert.False(await MayShare(p));
    }

    [Theory]
    [Trait("Requirement", "CAL-12")]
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
    [Trait("Requirement", "CAL-12")]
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
    [Trait("Requirement", "SEC-12")]
    public async Task A_call_without_a_screen_does_not_gain_one_later()
    {
        var p = await Friends();
        var id = await Ringing(p, Picture);
        using (var r = await Accept(id, p.CB, Screen)) Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Theory]
    [Trait("Requirement", "SEC-12")]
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
    [Trait("Requirement", "SEC-12")]
    [InlineData("m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n")]
    [InlineData("m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")]
    public async Task Only_a_picture_stream_is_a_screen(string third)
    {
        var p = await Friends();
        using var r = await Start(p, Picture + third);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task A_screen_is_not_offered_to_a_device_that_cannot_show_it()
    {
        var p = await Friends(screen: false);
        using var r = await Start(p, Screen);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    /// <summary>Two picture streams make a long offer, and a computer with many addresses writes each of them once a stream.</summary>
    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task A_screen_offer_from_a_computer_with_many_addresses_is_taken()
    {
        var p = await Friends();
        const string address = "a=candidate:842163049 1 udp 1677729535 192.0.2.1 61000 typ srflx raddr 0.0.0.0 rport 0 generation 0 network-id 1\r\n";
        var sdp = Screen + string.Concat(Enumerable.Repeat(address, 30_000 / address.Length));
        Assert.InRange(sdp.Length, 29_000, 31_000);
        using var r = await Start(p, sdp);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    // ---- who is sharing

    [Fact]
    [Trait("Requirement", "CAL-12")]
    [Trait("Requirement", "CAL-22")]
    public async Task One_person_shares_at_a_time_and_the_other_device_is_told()
    {
        var p = await Friends();
        var id = await Answered(p, Screen);
        using var caller = await app.Page(p.CA, "3");
        await Shares(id, p.CB, true);
        var frame = await CallFixture.NextCall(caller);
        Assert.Equal("screen", frame.GetProperty("kind").GetString());
        Assert.Equal(id, frame.GetProperty("id").GetGuid());
        Assert.Equal(p.Chat, frame.GetProperty("c").GetGuid());
        Assert.True(frame.GetProperty("on").GetBoolean());
        Assert.True(await PeerShares(id, p.CA));
        Assert.False(await PeerShares(id, p.CB));   // your own is not the other side's

        using (var r = await Share(id, p.CA, true))
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal("screen_taken", await ErrorOf(r));
        }
        await Shares(id, p.CA, false);   // not theirs to stop
        Assert.True(await PeerShares(id, p.CA));

        await Shares(id, p.CB, false);
        Assert.False((await CallFixture.NextCall(caller)).GetProperty("on").GetBoolean());
        Assert.False(await PeerShares(id, p.CA));
        await Shares(id, p.CA, true);
        Assert.True(await PeerShares(id, p.CB));
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task Only_the_other_sides_device_in_the_call_is_told_and_only_of_a_change()
    {
        var p = await Friends();
        var id = await Answered(p, Screen);
        using var caller = await app.Page(p.CA, "3");
        using var sharer = await app.Page(p.CB, "3");
        using var tablet = await app.Page(await app.SignIn(p.A.GomId, userAgent: "Tablet"), "3");
        await Shares(id, p.CB, true);
        await Shares(id, p.CB, true);    // claimed again, as after the socket comes back
        await Shares(id, p.CB, false);
        await Shares(id, p.CB, false);
        using (await HangUp(id, p.CA)) { }
        Assert.Equal(["screen", "screen", "ended"], [await Kind(caller), await Kind(caller), await Kind(caller)]);
        Assert.Equal("ended", await Kind(tablet));
        Assert.Equal("ended", await Kind(sharer));
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task Only_a_device_in_an_answered_call_with_a_screen_stream_shares()
    {
        var p = await Friends();
        var id = await Ringing(p, Screen);
        using (var r = await Share(id, p.CA, true)) Assert.Equal("not_in_call", await ErrorOf(r));
        using (var r = await Accept(id, p.CB, Screen)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await Share(id, await app.SignIn(p.B.GomId, userAgent: "Tablet"), true)) Assert.Equal("not_in_call", await ErrorOf(r));
        using (var r = await Share(id, (await app.Member()).Cookie, true)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await Share(id, p.CA, null)) Assert.Equal("missing_fields", await ErrorOf(r));
        using (await HangUp(id, p.CA)) { }
        using (var r = await Share(id, p.CA, true)) Assert.Equal("call_ended", await ErrorOf(r));

        var q = await Friends();
        var video = await Answered(q, Picture);
        using (var r = await Share(video, q.CA, true))
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal("no_screen", await ErrorOf(r));
        }
    }

    [Fact]
    [Trait("Requirement", "CAL-12")]
    public async Task The_end_of_the_call_ends_the_sharing()
    {
        var p = await Friends();
        var id = await Answered(p, Screen);
        await Shares(id, p.CB, true);
        using (await HangUp(id, p.CA)) { }
        Assert.False(await PeerShares(id, p.CA));
    }

    [Fact]
    [Trait("Requirement", "CAL-27")]
    public async Task A_shared_screen_does_not_make_the_line_say_video()
    {
        var p = await Friends();
        var id = await Answered(p, Screen);
        await Shares(id, p.CA, true);
        await Shares(id, p.CA, false);
        using (await HangUp(id, p.CA)) { }
        using var r = await app.Call(Get, $"/api/conversations/{p.Chat}/messages", cookie: p.CA);
        var line = (await AppFixture.Json(r)).GetProperty("messages").EnumerateArray()
            .Single(m => m.TryGetProperty("notice", out var n) && n.ValueKind == JsonValueKind.Object);
        Assert.False(line.GetProperty("notice").GetProperty("call").GetProperty("video").GetBoolean());
    }
}
