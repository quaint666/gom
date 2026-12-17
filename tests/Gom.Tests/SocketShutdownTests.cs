using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace Gom.Tests;

/// <summary>A server that is stopping tells its sockets (1012), so pages reconnect at once and do not find out a minute later.</summary>
public class SocketShutdownTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static async Task<JsonElement?> Next(WebSocket ws, TimeSpan within)
    {
        using var cts = new CancellationTokenSource(within);
        var buffer = new byte[16384];
        var text = new StringBuilder();
        WebSocketReceiveResult r;
        do
        {
            r = await ws.ReceiveAsync(buffer, cts.Token);
            if (r.MessageType == WebSocketMessageType.Close) return null;
            text.Append(Encoding.UTF8.GetString(buffer, 0, r.Count));
        } while (!r.EndOfMessage);
        return JsonDocument.Parse(text.ToString()).RootElement.Clone();
    }

    [Fact]
    [Trait("Requirement", "DLV-8")]
    public async Task Every_open_socket_is_closed_with_1012_when_the_server_stops()
    {
        var (_, cookie) = await app.Member();
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var ws = await client.ConnectAsync(new Uri("ws://localhost/ws"), CancellationToken.None);
        Assert.Equal("ready", (await Next(ws, TimeSpan.FromSeconds(5)))!.Value.GetProperty("t").GetString());

        app.Factory.Services.GetRequiredService<IHostApplicationLifetime>().StopApplication();

        while (await Next(ws, TimeSpan.FromSeconds(5)) is not null) { }
        Assert.Equal(1012, (int?)ws.CloseStatus);
    }
}
