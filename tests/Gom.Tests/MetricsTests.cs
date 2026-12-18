using System.Collections.Concurrent;
using System.Diagnostics.Metrics;
using System.Net;
using System.Net.WebSockets;
using Gom.Web;
using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Uploads;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>Numbers about the running server, for Prometheus: on a port of their own, and about nobody.</summary>
public class MetricsTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const int Port = 9464;

    /// <summary>The in-memory server has no ports: a test names the one a request "arrived on".</summary>
    private sealed class ArrivedOn : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => builder =>
        {
            builder.Use((http, run) =>
            {
                if (int.TryParse(http.Request.Headers["X-Test-Port"], out var port)) http.Connection.LocalPort = port;
                return run(http);
            });
            next(builder);
        };
    }

    private WebApplicationFactory<Program> With(int? port) => app.Factory.WithWebHostBuilder(b =>
    {
        if (port is { } p) b.UseSetting("Metrics:Port", p.ToString());
        b.UseSetting("AllowedHosts", "gom.test;localhost");
        b.ConfigureServices(s => s.AddSingleton<IStartupFilter, ArrivedOn>());
    });

    private static async Task<(HttpStatusCode Status, string Body)> Ask(HttpClient client, string path, int? port, string? cookie = null, string? host = null)
    {
        var request = new HttpRequestMessage(Get, path);
        if (port is { } p) request.Headers.Add("X-Test-Port", p.ToString());
        if (cookie is not null) request.Headers.Add("Cookie", $"{SessionCookie.Name}={cookie}");
        if (host is not null) request.Headers.Host = host;
        using var r = await client.SendAsync(request);
        return (r.StatusCode, await r.Content.ReadAsStringAsync());
    }

    private static HttpClient Client(WebApplicationFactory<Program> factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });

    [Fact]
    [Trait("Requirement", "OPS-4")]
    public async Task The_metrics_port_answers_a_scrape_from_localhost_with_numbers_that_name_nobody()
    {
        var (a, ca) = await app.Member();
        var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        using var factory = With(Port);
        using var client = Client(factory);
        Assert.Equal(HttpStatusCode.OK, (await Ask(client, $"/api/conversations/{chat}/messages", null, ca)).Status);
        var sockets = factory.Server.CreateWebSocketClient();
        sockets.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={ca}"; r.Headers["Origin"] = AppFixture.Origin; r.Host = new Microsoft.AspNetCore.Http.HostString("gom.test"); };
        using var ws = await sockets.ConnectAsync(new Uri("ws://localhost/ws"), TestContext.Current.CancellationToken);
        await ws.ReceiveAsync(new byte[4096], TestContext.Current.CancellationToken);   // ready

        var (status, text) = await Ask(client, "/metrics", Port, host: "localhost:9464");
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Contains("http_server_request_duration", text);
        Assert.Contains("/api/conversations/{id:guid}/messages", text);   // the route, as it is declared
        Assert.Contains("gom_sockets_open", text);
        Assert.Contains("dotnet_", text);
        Assert.Contains("db_client", text);
        foreach (var secret in new[] { chat.ToString(), a.Id.ToString(), a.GomId, ca, "Password", "Username", "Database=", "Host=" })
            Assert.DoesNotContain(secret, text);
    }

    [Fact]
    [Trait("Requirement", "OPS-4")]
    public async Task The_metrics_port_serves_nothing_else_and_the_public_port_never_serves_metrics()
    {
        var (_, cookie) = await app.Member();
        using var factory = With(Port);
        using var client = Client(factory);
        foreach (var path in new[] { "/", "/healthz", "/api/me", "/metrics/x" })
            Assert.Equal(HttpStatusCode.NotFound, (await Ask(client, path, Port, cookie)).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Ask(client, "/metrics", 8080)).Status);
        Assert.Equal(HttpStatusCode.OK, (await Ask(client, "/healthz", 8080)).Status);
    }

    [Fact]
    [Trait("Requirement", "OPS-4")]
    public async Task With_no_port_set_there_are_no_metrics_anywhere()
    {
        using var factory = With(null);
        using var client = Client(factory);
        Assert.Equal(HttpStatusCode.NotFound, (await Ask(client, "/metrics", Port)).Status);
        Assert.Equal(HttpStatusCode.OK, (await Ask(client, "/healthz", Port)).Status);
    }

    [Theory]
    [Trait("Requirement", "OPS-4")]
    [InlineData(null, "8080", "http_ports", "8080;9464")]                                   // the container image
    [InlineData("http://127.0.0.1:5080", "8080", "urls", "http://127.0.0.1:5080;http://*:9464")]
    [InlineData(null, null, "urls", "http://localhost:5000;http://*:9464")]                 // nothing said: the usual address stays
    public void The_metrics_port_is_listened_on_beside_what_the_site_already_listens_on(string? urls, string? httpPorts, string key, string value) =>
        Assert.Equal((key, value), Telemetry.Addresses(urls, httpPorts, Port));

    [Theory]
    // no requirement: operator setup
    [InlineData("0")]
    [InlineData("70000")]
    [InlineData("metrics")]
    public void A_port_that_is_no_port_stops_the_start(string setting)
    {
        var e = Assert.Throws<InvalidOperationException>(() => Telemetry.Port(setting));
        Assert.Contains("Metrics__Port", e.Message);
    }

    private sealed class Heard : IDisposable
    {
        private readonly MeterListener _listener = new();
        public ConcurrentQueue<(string Name, string Tags)> Seen { get; } = new();

        public Heard()
        {
            _listener.InstrumentPublished = (i, l) => { if (i.Meter.Name == Telemetry.Meter) l.EnableMeasurementEvents(i); };
            _listener.SetMeasurementEventCallback<long>((i, _, tags, _) => Seen.Enqueue((i.Name, string.Join(",", tags.ToArray().Select(t => $"{t.Key}={t.Value}")))));
            _listener.Start();
        }

        public void Dispose() => _listener.Dispose();
    }

    private sealed record Done;

    [Fact]
    // no requirement: numbers and log lines for the operator
    public async Task Work_turned_away_as_busy_is_counted()
    {
        using var heard = new Heard();
        var go = new ManualResetEventSlim();
        var pictures = new ImageLimiter(1, TimeSpan.Zero);
        var first = pictures.RunAsync(() => { go.Wait(); return new Done(); });
        Assert.Null(await pictures.RunAsync(() => new Done()));
        var hashes = new HashLimiter(1, TimeSpan.Zero);
        var holding = hashes.RunAsync(() => { go.Wait(); return 1; });
        Assert.Null(await hashes.RunAsync(() => 2));
        go.Set();
        await first; await holding;
        Assert.Contains(heard.Seen, s => s.Name == "gom.pictures.refused");
        Assert.Contains(heard.Seen, s => s.Name == "gom.pictures.waiting");
        Assert.Contains(heard.Seen, s => s.Name == "gom.password_checks.refused");
    }

    private sealed class Nowhere : IFrameSink
    {
        public Task SendAsync(ReadOnlyMemory<byte> frame, CancellationToken ct) => Task.CompletedTask;
        public Task CloseAsync(int code, string reason) => Task.CompletedTask;
    }

    [Fact]
    // no requirement: numbers and log lines for the operator
    public void A_socket_the_server_closes_is_counted_with_its_reason()
    {
        using var heard = new Heard();
        var cut = new Connection(Guid.NewGuid(), Guid.NewGuid(), new Nowhere(), 4, TimeSpan.FromSeconds(1), Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        cut.Close(1013, "send timed out");
        SocketEndpoint.LogEnd(Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance, cut, "", null, 1);
        Assert.Contains(heard.Seen, s => s == ("gom.sockets.closed", "code=1013,reason=send timed out"));
    }
}
