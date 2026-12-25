using System.Net;
using System.Net.WebSockets;
using Gom.Web.Chat;

namespace Gom.Tests;

/// <summary>A page that was not there when a call started to ring: it is told as it connects (CAL-38).</summary>
public class CallRingReconnectTests(CallFixture app) : IClassFixture<CallFixture>
{
    private const string Offer = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";

    private async Task<(string Caller, string Callee, Guid Call, Guid Chat)> Ringing()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        await app.App(cb);   // so that they can be called with no page open
        using var r = await app.Call(HttpMethod.Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Offer, v = CallEndpoints.ProtocolVersion }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (ca, cb, (await AppFixture.Json(r)).GetProperty("id").GetGuid(), chat);
    }

    /// <summary>Nothing about a call comes within half a second (the conversation's own news may).</summary>
    private static async Task NoCall(WebSocket ws)
    {
        try
        {
            while (true) Assert.NotEqual("call", (await CallFixture.Next(ws, TimeSpan.FromMilliseconds(500))).GetProperty("t").GetString());
        }
        catch (OperationCanceledException) { }
    }

    [Fact]
    [Trait("Requirement", "CAL-38")]
    public async Task A_page_that_opens_while_a_call_rings_rings()
    {
        var (_, callee, call, chat) = await Ringing();
        using var page = await app.Page(callee, "1");
        var frame = await CallFixture.NextCall(page);
        Assert.Equal(("incoming", call, chat), (frame.GetProperty("kind").GetString(), frame.GetProperty("id").GetGuid(), frame.GetProperty("c").GetGuid()));
        Assert.False(frame.GetProperty("video").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "CAL-38")]
    public async Task Neither_the_callers_page_nor_one_that_takes_no_calls_rings()
    {
        var (caller, callee, _, _) = await Ringing();
        using var mine = await app.Page(caller, "1");
        using var quiet = await app.Page(callee);
        await NoCall(mine);
        await NoCall(quiet);
    }

    // no requirement: the id the Linux app needs, so a mention from someone blocked stays silent (PLT-12 is checked on the page)
    [Fact]
    public async Task The_blocked_list_says_who_each_one_is()
    {
        var (_, ca) = await app.Member();
        var (b, _) = await app.Member();
        using (var r = await app.Call(HttpMethod.Post, $"/api/blocks/{b.GomId}", cookie: ca)) Assert.True(r.IsSuccessStatusCode);
        using var list = await app.Call(HttpMethod.Get, "/api/blocks", cookie: ca);
        Assert.Equal(b.Id, Assert.Single((await AppFixture.Json(list)).EnumerateArray()).GetProperty("id").GetGuid());
    }

    [Fact]
    [Trait("Requirement", "CAL-38")]
    public async Task A_call_that_is_over_does_not_ring_again()
    {
        var (_, callee, call, _) = await Ringing();
        using (var r = await app.Call(HttpMethod.Post, $"/api/calls/{call}/decline", cookie: callee)) Assert.True(r.IsSuccessStatusCode);
        using var page = await app.Page(callee, "1");
        await NoCall(page);
    }

    [Fact]
    [Trait("Requirement", "CAL-38")]
    public async Task A_call_that_has_rung_its_time_out_does_not_ring()
    {
        var (_, callee, _, _) = await Ringing();
        app.Clock.Advance(TimeSpan.FromSeconds(46));
        using var page = await app.Page(callee, "1");
        await NoCall(page);
    }
}
