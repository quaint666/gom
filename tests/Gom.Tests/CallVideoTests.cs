using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Data;

namespace Gom.Tests;

/// <summary>
/// Video in a call, the server's half: when a call may carry a picture, the two cameras going on and off, and what the chat line and
/// the notices then say. A call that may carry a picture is set up with one from the start, so a camera needs no new offer.
/// </summary>
public class CallVideoTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post;
    private const string Sound = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    private const string Picture = Sound + "m=video 9 UDP/TLS/RTP/SAVPF 96\r\n";

    private sealed record Pair(User A, string CA, User B, string CB, Guid Chat);

    /// <param name="video">What B's app says it can do; null: an app from before video.</param>
    private async Task<Pair> Friends(bool? video = true)
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        await app.App(ca, video: true);
        await app.App(cb, video: video);
        return new Pair(a, ca, b, cb, await app.OpenChat(ca, b.GomId));
    }

    private Task<HttpResponseMessage> Start(Pair p, string sdp = Picture, bool? video = null) =>
        app.Call(Post, "/api/calls", new { conversationId = p.Chat, clientId = Guid.NewGuid(), sdp, v = CallEndpoints.ProtocolVersion, video }, p.CA);

    private async Task<Guid> Ringing(Pair p, string sdp = Picture, bool? video = null)
    {
        using var r = await Start(p, sdp, video);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Accept(Guid id, string cookie, string sdp) =>
        app.Call(Post, $"/api/calls/{id}/accept", new { sdp, v = CallEndpoints.ProtocolVersion }, cookie);

    private async Task<Guid> Answered(Pair p, string sdp = Picture, bool? video = null)
    {
        var id = await Ringing(p, sdp, video);
        using var r = await Accept(id, p.CB, sdp);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return id;
    }

    private Task<HttpResponseMessage> Camera(Guid id, string cookie, bool? on) => app.Call(Post, $"/api/calls/{id}/camera", new { on }, cookie);

    private async Task<JsonElement> Read(Guid id, string cookie)
    {
        using var r = await app.Call(Get, $"/api/calls/{id}", cookie: cookie);
        return await AppFixture.Json(r);
    }

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    private async Task<bool> MayCarryVideo(Pair p)
    {
        using var r = await app.Call(Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA);
        return (await AppFixture.Json(r)).GetProperty("video").GetBoolean();
    }

    private async Task<bool> LineSaysVideo(Pair p)
    {
        using var r = await app.Call(Get, $"/api/conversations/{p.Chat}/messages", cookie: p.CA);
        return (await AppFixture.Json(r)).GetProperty("messages").EnumerateArray()
            .Single(m => m.TryGetProperty("notice", out var n) && n.ValueKind == JsonValueKind.Object)
            .GetProperty("notice").GetProperty("call").GetProperty("video").GetBoolean();
    }

    // ---- who can take a picture

    [Theory]
    [Trait("Requirement", "CAL-11")]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(null, false)]
    public async Task Before_calling_a_device_hears_whether_the_call_may_carry_video(bool? appTakes, bool expected) =>
        Assert.Equal(expected, await MayCarryVideo(await Friends(appTakes)));

    [Theory]
    [Trait("Requirement", "CAL-11")]
    [InlineData("2", true)]
    [InlineData("1", false)]
    public async Task Every_page_that_would_ring_must_take_video_too(string calls, bool expected)
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, calls);
        Assert.Equal(expected, await MayCarryVideo(p));
    }

    [Fact]
    [Trait("Requirement", "CAL-11")]
    public async Task One_app_from_before_video_keeps_the_call_to_sound()
    {
        var p = await Friends();
        await app.App(await app.SignIn(p.B.GomId, userAgent: "Old phone"));
        Assert.False(await MayCarryVideo(p));
        using var r = await Start(p);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    // ---- offers and answers

    [Theory]
    [Trait("Requirement", "CAL-11")]
    [InlineData("m=video 9 UDP/TLS/RTP/SAVPF 96\r\n", "")]                                  // a picture alone
    [InlineData(Sound, "m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n")]                             // sound twice
    [InlineData(Picture, "m=video 9 UDP/TLS/RTP/SAVPF 96\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n")]   // three pictures (two: a camera and a screen)
    [InlineData(Picture, "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n")]          // and a data channel
    public async Task A_video_offer_is_sound_then_its_pictures_and_nothing_else(string start, string more)
    {
        var p = await Friends();
        using var r = await Start(p, (start.StartsWith("v=0", StringComparison.Ordinal) ? start : "v=0\r\n" + start) + more);
        Assert.Equal("invalid_sdp", await ErrorOf(r));
    }

    [Theory]
    [Trait("Requirement", "CAL-11")]
    [InlineData(Picture, Sound)]
    [InlineData(Sound, Picture)]
    public async Task The_answer_and_any_later_offer_carry_what_the_first_offer_did(string first, string other)
    {
        var p = await Friends();
        var id = await Ringing(p, first);
        using (var r = await Accept(id, p.CB, other)) Assert.Equal("invalid_sdp", await ErrorOf(r));
        using (var r = await Accept(id, p.CB, first)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await app.Call(Post, $"/api/calls/{id}/sdp", new { type = "offer", sdp = other }, p.CA)) Assert.Equal("invalid_sdp", await ErrorOf(r));
        using (var r = await app.Call(Post, $"/api/calls/{id}/sdp", new { type = "offer", sdp = first }, p.CA)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    // ---- cameras

    [Theory]
    [Trait("Requirement", "CAL-27")]
    [InlineData(Picture, true, true)]
    [InlineData(Picture, null, false)]
    [InlineData(Sound, true, false)]
    public async Task The_ringing_screen_hears_that_a_call_is_a_video_call(string sdp, bool? asked, bool expected)
    {
        var p = await Friends();
        using var page = await app.Page(p.CB, "2");
        var id = await Ringing(p, sdp, asked);
        Assert.Equal(expected, (await CallFixture.NextCall(page)).GetProperty("video").GetBoolean());
        Assert.Equal(expected, (await Read(id, p.CB)).GetProperty("video").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "CAL-11")]
    public async Task A_camera_going_on_or_off_is_told_to_the_other_device_only_and_waits_for_one_that_missed_it()
    {
        var p = await Friends();
        var id = await Answered(p);
        using var caller = await app.Page(p.CA);
        Assert.False((await Read(id, p.CA)).GetProperty("peerCamera").GetBoolean());

        using (var r = await Camera(id, p.CB, true)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var frame = await CallFixture.NextCall(caller);
        Assert.Equal("camera", frame.GetProperty("kind").GetString());
        Assert.True(frame.GetProperty("on").GetBoolean());
        Assert.True((await Read(id, p.CA)).GetProperty("peerCamera").GetBoolean());
        Assert.False((await Read(id, p.CB)).GetProperty("peerCamera").GetBoolean());   // your own is not the other side's

        using (var r = await Camera(id, p.CB, false)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.False((await CallFixture.NextCall(caller)).GetProperty("on").GetBoolean());
        Assert.False((await Read(id, p.CA)).GetProperty("peerCamera").GetBoolean());

        using (var r = await Camera(id, p.CA, true)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.True((await Read(id, p.CB)).GetProperty("peerCamera").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "CAL-11")]
    public async Task Only_a_device_in_an_answered_video_call_speaks_of_its_camera()
    {
        var p = await Friends();
        var ringing = await Ringing(p);
        using (var r = await Camera(ringing, p.CA, true)) Assert.Equal("not_in_call", await ErrorOf(r));
        using (var r = await Accept(ringing, p.CB, Picture)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await Camera(ringing, await app.SignIn(p.B.GomId, userAgent: "Tablet"), true)) Assert.Equal("not_in_call", await ErrorOf(r));
        using (var r = await Camera(ringing, (await app.Member()).Cookie, true)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await Camera(ringing, p.CA, null)) Assert.Equal("missing_fields", await ErrorOf(r));
        using (await app.Call(Post, $"/api/calls/{ringing}/hangup", cookie: p.CA)) { }
        using (var r = await Camera(ringing, p.CA, true)) Assert.Equal("call_ended", await ErrorOf(r));

        var q = await Friends();
        var voice = await Answered(q, Sound);
        using (var r = await Camera(voice, q.CA, true)) Assert.Equal("no_video", await ErrorOf(r));
    }

    // ---- what is kept and told

    [Theory]
    [Trait("Requirement", "CAL-27")]
    [InlineData(true, false, true)]    // started with the camera
    [InlineData(false, true, true)]    // turned on during the call
    [InlineData(false, false, false)]  // never on
    public async Task The_line_says_video_when_a_camera_was_ever_on(bool atStart, bool later, bool expected)
    {
        var p = await Friends();
        var id = await Answered(p, video: atStart);
        if (later)
        {
            using (var r = await Camera(id, p.CB, true)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
            using (var r = await Camera(id, p.CB, false)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        }
        using (await app.Call(Post, $"/api/calls/{id}/hangup", cookie: p.CA)) { }
        Assert.Equal(expected, await LineSaysVideo(p));
    }

    [Fact]
    [Trait("Requirement", "CAL-27")]
    public async Task A_video_call_is_named_as_one_while_it_rings_and_when_it_is_missed()
    {
        var p = await Friends();
        using var browser = new FakeBrowser();
        var second = await app.SignIn(p.B.GomId, userAgent: "Laptop");
        using (var r = await app.Call(HttpMethod.Put, "/api/push", browser.Subscription("name"), second)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var id = await Ringing(p, video: true);

        async Task<string?> Words()
        {
            using var r = await app.Call(Get, $"/api/push/notice?call={id}", cookie: p.CB);
            return (await AppFixture.Json(r)).GetProperty("body").GetString();
        }
        Assert.Equal("Cuộc gọi video đến", await Words());
        using (await app.Call(Post, $"/api/calls/{id}/hangup", cookie: p.CA)) { }
        Assert.Equal("Cuộc gọi video nhỡ", await Words());
        Assert.Equal("Cuộc gọi video nhỡ", browser.Read((await app.Push.Next(browser.Endpoint)).Body).GetProperty("body").GetString());
    }
}
