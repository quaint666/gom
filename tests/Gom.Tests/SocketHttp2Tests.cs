using System.Net;
using System.Net.WebSockets;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

/// <summary>
/// A browser that speaks HTTP/2 to the server opens its socket with CONNECT, not GET (RFC 8441). Behind a proxy that talks HTTP/1.1
/// this never happens; Gom serving TLS itself (a laptop, or no proxy) does. On real Kestrel, speaking only HTTP/2.
/// </summary>
[Trait("Requirement", "SEC-13")]
public sealed class SocketHttp2Tests : IClassFixture<AppFixture>, IDisposable
{
    private readonly AppFixture _app;
    private readonly WebApplicationFactory<Program> _real;

    public SocketHttp2Tests(AppFixture app)
    {
        _app = app;
        _real = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("urls", "http://127.0.0.1:0");
            b.UseSetting("Kestrel:EndpointDefaults:Protocols", "Http2");   // without TLS the server cannot agree on a version, so it is told
        });
        _real.UseKestrel(0);
        _real.StartServer();
    }

    public void Dispose() => _real.Dispose();

    private async Task<(ClientWebSocket Socket, HttpStatusCode? Refused)> Open(string cookie, string origin)
    {
        var ws = new ClientWebSocket();
        ws.Options.HttpVersion = HttpVersion.Version20;
        ws.Options.HttpVersionPolicy = HttpVersionPolicy.RequestVersionExact;
        ws.Options.SetRequestHeader("Cookie", $"__Host-gom={cookie}");
        ws.Options.SetRequestHeader("Origin", origin);
        ws.Options.CollectHttpResponseDetails = true;
        var a = _real.ClientOptions.BaseAddress;
        var http = new HttpMessageInvoker(new SocketsHttpHandler());
        try { await ws.ConnectAsync(new Uri($"ws://{a.Host}:{a.Port}/ws"), http, TestContext.Current.CancellationToken); return (ws, null); }
        catch (WebSocketException) { return (ws, ws.HttpStatusCode); }
    }

    [Fact]
    [Trait("Requirement", "SEC-13")]
    public async Task A_socket_opens_over_http2_and_says_it_is_ready()
    {
        var (_, cookie) = await _app.Member();
        var (ws, refused) = await Open(cookie, AppFixture.Origin);
        Assert.Null(refused);
        var buffer = new byte[4096];
        var got = await ws.ReceiveAsync(buffer, TestContext.Current.CancellationToken);
        Assert.Contains("\"ready\"", System.Text.Encoding.UTF8.GetString(buffer, 0, got.Count));
        ws.Dispose();
    }

    [Fact]
    [Trait("Requirement", "SEC-13")]
    public async Task Over_http2_too_another_sites_page_is_refused()
    {
        var (_, cookie) = await _app.Member();
        var (ws, refused) = await Open(cookie, "https://evil.example");
        Assert.Equal(HttpStatusCode.Forbidden, refused);
        ws.Dispose();
    }
}
