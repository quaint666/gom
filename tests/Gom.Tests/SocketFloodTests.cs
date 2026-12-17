using System.Net.WebSockets;
using System.Text;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

/// <summary>
/// A flood on a real socket (Kestrel on a port, not the in-memory server): the in-memory one sends instantly, so it never showed
/// that closing a busy socket aborted it, and the client heard 1006 ("line lost") instead of the 1013 ("try again later") it is owed.
/// </summary>
public sealed class SocketFloodTests : IClassFixture<AppFixture>, IDisposable
{
    private readonly AppFixture _app;
    private readonly WebApplicationFactory<Program> _real;

    public SocketFloodTests(AppFixture app)
    {
        _app = app;
        _real = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("urls", "http://127.0.0.1:0");   // its own free port: the default :5000 is taken when two real-server tests overlap
            b.UseSetting("Chat:SyncPerSecond", "1");   // the default burst, a slow refill
        });
        _real.UseKestrel(0);
        _real.StartServer();
    }

    public void Dispose() => _real.Dispose();

    [Theory]
    [Trait("Requirement", "DLV-7")]
    [InlineData(1)] [InlineData(2)] [InlineData(3)] [InlineData(4)] [InlineData(5)] [InlineData(6)]   // the old failure came and went, so several runs
    public async Task A_socket_that_floods_asks_is_closed_with_1013_on_a_real_connection_not_dropped(int run)
    {
        _ = run;
        var (a, ca) = await _app.Member(); var (b, _) = await _app.Member();
        await _app.Befriend(a, b);
        var chat = await _app.OpenChat(ca, b.GomId);

        using var ws = new ClientWebSocket();
        ws.Options.SetRequestHeader("Cookie", $"__Host-gom={ca}");
        ws.Options.SetRequestHeader("Origin", AppFixture.Origin);
        var address = _real.ClientOptions.BaseAddress;
        await ws.ConnectAsync(new Uri($"ws://{address.Host}:{address.Port}/ws"), CancellationToken.None);

        // Far more than the burst, sent without waiting for an answer.
        var ask = Encoding.UTF8.GetBytes($$"""{"t":"sync","c":"{{chat}}","after":0}""");
        for (var i = 0; i < 60; i++)
        {
            try { await ws.SendAsync(ask, WebSocketMessageType.Text, true, CancellationToken.None); }
            catch (WebSocketException) { break; }   // already closed by the server
        }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var buffer = new byte[16384];
        try { while (ws.State is WebSocketState.Open or WebSocketState.CloseSent) await ws.ReceiveAsync(buffer, timeout.Token); }
        catch (WebSocketException e) { Assert.Fail("The line was dropped without a close (" + e.Message + ")"); }

        Assert.Equal(1013, (int?)ws.CloseStatus);
    }
}
