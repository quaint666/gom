using System.Net;
using System.Net.WebSockets;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

/// <summary>The server's own limit on open sockets (<c>Server:MaxSockets</c>), on real Kestrel: past it a new one is refused with 503, and the rest keep working.</summary>
public sealed class SocketLimitTests : IClassFixture<AppFixture>, IDisposable
{
    private readonly AppFixture _app;
    private readonly WebApplicationFactory<Program> _real;

    public SocketLimitTests(AppFixture app)
    {
        _app = app;
        _real = app.Factory.WithWebHostBuilder(b =>
        {
            b.UseSetting("urls", "http://127.0.0.1:0");   // its own free port: the default :5000 is taken when two real-server tests overlap
            b.UseSetting("Server:MaxSockets", "2");
            b.UseSetting("Chat:MaxSocketsPerUser", "10");
        });
        _real.UseKestrel(0);
        _real.StartServer();
    }

    public void Dispose() => _real.Dispose();

    private async Task<(ClientWebSocket Socket, HttpStatusCode? Refused)> Open(string cookie)
    {
        var ws = new ClientWebSocket();
        ws.Options.SetRequestHeader("Cookie", $"__Host-gom={cookie}");
        ws.Options.SetRequestHeader("Origin", AppFixture.Origin);
        ws.Options.CollectHttpResponseDetails = true;   // so a refusal says its status
        var a = _real.ClientOptions.BaseAddress;
        try { await ws.ConnectAsync(new Uri($"ws://{a.Host}:{a.Port}/ws"), CancellationToken.None); return (ws, null); }
        catch (WebSocketException e) { _ = e; return (ws, ws.HttpStatusCode); }
    }

    [Fact]
    [Trait("Requirement", "SEC-16")]
    public async Task A_socket_past_the_servers_limit_is_refused_with_503_and_one_that_is_closed_frees_its_place()
    {
        var (_, cookie) = await _app.Member();
        var (first, none1) = await Open(cookie); Assert.Null(none1);
        var (second, none2) = await Open(cookie); Assert.Null(none2);

        var (third, refused) = await Open(cookie);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused);
        Assert.Equal("30", third.HttpResponseHeaders!["Retry-After"].Single());
        third.Dispose();

        // The two that are open still work, and closing one makes room.
        Assert.Equal(WebSocketState.Open, first.State);
        await first.CloseAsync(WebSocketCloseStatus.NormalClosure, "", CancellationToken.None);
        first.Dispose();
        HttpStatusCode? again = HttpStatusCode.ServiceUnavailable;
        for (var i = 0; i < 40 && again is not null; i++)
        {
            var (fourth, code) = await Open(cookie);
            again = code;
            if (code is null) { fourth.Dispose(); break; }
            fourth.Dispose();
            await Task.Delay(50, cancellationToken: TestContext.Current.CancellationToken);
        }
        Assert.Null(again);
        second.Dispose();
    }
}

public class ServerLimitsTests
{
    [Fact]
    [Trait("Requirement", "SEC-16")]
    public void The_defaults_leave_room_under_an_open_files_limit_of_65536_and_warn_under_1024()
    {
        var limits = new Gom.Web.ServerLimits();
        Assert.Equal(4000, limits.MaxConnections);
        Assert.Equal(2000, limits.MaxSockets);
        Assert.Null(limits.Warning(65_536));
        Assert.Null(limits.Warning(null));   // not readable here: no claim
        var warning = limits.Warning(1024);
        Assert.NotNull(warning);
        Assert.Contains("1024", warning);
        Assert.Contains("6256", warning);   // 4000 + 2000 + 256
    }

    [Fact]
    [Trait("Requirement", "SEC-16")]
    public async Task The_open_files_limit_is_read_from_the_process_limits_file()
    {
        var file = Path.GetTempFileName();
        try
        {
            await File.WriteAllTextAsync(file, "Limit                     Soft Limit           Hard Limit           Units\nMax open files            1024                 524288               files\n", cancellationToken: TestContext.Current.CancellationToken);
            Assert.Equal(1024, Gom.Web.ServerLimits.OpenFilesLimit(file));
            await File.WriteAllTextAsync(file, "Max open files            unlimited            unlimited            files\n", cancellationToken: TestContext.Current.CancellationToken);
            Assert.Equal(long.MaxValue, Gom.Web.ServerLimits.OpenFilesLimit(file));
            Assert.Null(Gom.Web.ServerLimits.OpenFilesLimit(file + ".missing"));
        }
        finally { File.Delete(file); }
    }
}
