using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Gom.Web.Chat;

namespace Gom.Tests;

/// <summary>
/// Who can be called with no app signed in (docs/voice-calls.md, section 2b): a person with a page open that said, as its socket
/// connected, that it takes calls.
/// </summary>
public class WebCallTests(CallFixture app) : IClassFixture<CallFixture>
{
    private const string Offer = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";

    private async Task<(string CA, string CB, string GomIdB, Guid Chat)> Friends()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        return (ca, cb, b.GomId, await app.OpenChat(ca, b.GomId));
    }

    private Task<HttpResponseMessage> Start(string cookie, Guid chat) =>
        app.Call(HttpMethod.Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Offer, v = CallEndpoints.ProtocolVersion }, cookie);

    private async Task<WebSocket> Page(string cookie, string query = "")
    {
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        var ws = await client.ConnectAsync(new Uri("ws://localhost/ws" + query), CancellationToken.None);
        Assert.Equal("ready", (await Next(ws)).GetProperty("t").GetString());
        return ws;
    }

    private static async Task<JsonElement> Next(WebSocket ws)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var buffer = new byte[65536];
        var r = await ws.ReceiveAsync(buffer, cts.Token);
        return JsonDocument.Parse(Encoding.UTF8.GetString(buffer, 0, r.Count)).RootElement.Clone();
    }

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    [Fact]
    [Trait("Requirement", "CAL-18")]
    public void The_page_speaks_the_servers_call_protocol()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        var api = File.ReadAllText(Path.Combine(dir!.FullName, "src", "Gom.Web", "Scripts", "api.ts"));
        Assert.Equal(CallEndpoints.ProtocolVersion, int.Parse(Regex.Match(api, @"export const CALL_PROTOCOL = (\d+);").Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture));
    }

    [Fact]
    [Trait("Requirement", "CAL-9")]
    public async Task Only_an_open_page_that_takes_calls_makes_its_person_callable()
    {
        var p = await Friends();
        using var plain = await Page(p.CB);        // a page that did not say it takes calls does not count
        using (var r = await Start(p.CA, p.Chat)) { Assert.Equal(HttpStatusCode.Conflict, r.StatusCode); Assert.Equal("cannot_take_calls", await ErrorOf(r)); }
        using (var r = await app.Call(HttpMethod.Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA)) Assert.Equal("cannot_take_calls", await ErrorOf(r));

        using var page = await Page(p.CB, "?calls=1");
        using (var r = await app.Call(HttpMethod.Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await Start(p.CA, p.Chat)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var ring = await Next(page);
        Assert.Equal(("call", "incoming"), (ring.GetProperty("t").GetString(), ring.GetProperty("kind").GetString()));
    }

    [Fact]
    [Trait("Requirement", "CAL-9")]
    public async Task Once_that_page_closes_its_person_cannot_be_called()
    {
        var p = await Friends();
        var page = await Page(p.CB, "?calls=1");
        await page.CloseAsync(WebSocketCloseStatus.NormalClosure, "", CancellationToken.None);
        page.Dispose();
        HttpStatusCode status = default;
        for (var i = 0; i < 50; i++)   // the server lets go of the socket off the request path
        {
            using var r = await app.Call(HttpMethod.Post, "/api/calls/relay", new { conversationId = p.Chat }, p.CA);
            if ((status = r.StatusCode) == HttpStatusCode.Conflict) break;
            await Task.Delay(20, cancellationToken: TestContext.Current.CancellationToken);
        }
        Assert.Equal(HttpStatusCode.Conflict, status);
    }

    [Fact]
    [Trait("Requirement", "MSG-46")]
    public async Task A_calls_line_in_a_chat_whose_messages_disappear_stays()
    {
        var p = await Friends();
        using (var set = await app.Call(HttpMethod.Put, $"/api/conversations/{p.Chat}/disappear", new { seconds = 900 }, p.CA))
            Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
        using var page = await Page(p.CB, "?calls=1");
        Guid call;
        using (var started = await Start(p.CA, p.Chat))
            call = (await AppFixture.Json(started)).GetProperty("id").GetGuid();
        using (var hungUp = await app.Call(HttpMethod.Post, $"/api/calls/{call}/hangup", cookie: p.CA))
            Assert.Equal(HttpStatusCode.NoContent, hungUp.StatusCode);

        using var history = await app.Call(HttpMethod.Get, $"/api/conversations/{p.Chat}/messages", cookie: p.CA);
        var line = (await AppFixture.Json(history)).GetProperty("messages").EnumerateArray().Single(m => m.GetProperty("notice").ValueKind == JsonValueKind.Object
            && m.GetProperty("notice").GetProperty("type").GetString() == "call");

        Assert.Equal(JsonValueKind.Null, line.GetProperty("expiresAt").ValueKind);
    }
}
