using System.Diagnostics.Metrics;
using OpenTelemetry.Metrics;

namespace Gom.Web;

/// <summary>
/// Numbers about the running server, for Prometheus, only when <c>Metrics__Port</c> is set. They are answered at /metrics on that
/// port, which serves nothing else; the site's own port never serves them. What ASP.NET Core, .NET and the database driver count is
/// taken as it is; Gom adds the counts below. No label ever holds a person, a conversation or an address.
/// </summary>
public static class Telemetry
{
    public const string Meter = "Gom";

    private static readonly Meter Gom = new(Meter);
    public static readonly UpDownCounter<long> SocketsOpen = Gom.CreateUpDownCounter<long>("gom.sockets.open", description: "Live connections open now");
    public static readonly Counter<long> SocketsClosed = Gom.CreateCounter<long>("gom.sockets.closed", description: "Live connections the server closed, by code and its reason");
    public static readonly Counter<long> PushDropped = Gom.CreateCounter<long>("gom.push.dropped", description: "Notifications dropped because their queue was full");
    public static readonly Counter<long> PushFailed = Gom.CreateCounter<long>("gom.push.failed", description: "Notifications a push service did not take");
    public static readonly Counter<long> PasswordChecksRefused = Gom.CreateCounter<long>("gom.password_checks.refused", description: "Password checks turned away because too many were running");
    public static readonly UpDownCounter<long> PicturesWaiting = Gom.CreateUpDownCounter<long>("gom.pictures.waiting", description: "Pictures waiting to be made");
    public static readonly Counter<long> PicturesRefused = Gom.CreateCounter<long>("gom.pictures.refused", description: "Pictures turned away after waiting too long");

    /// <summary>The setting <c>Metrics:Port</c>, or null when it is not set.</summary>
    public static int? Port(string? setting)
    {
        if (string.IsNullOrWhiteSpace(setting)) return null;
        return int.TryParse(setting, out var port) && port is > 0 and <= 65535 ? port
            : throw new InvalidOperationException("Metrics__Port must be a port number (1 to 65535), or not set.");
    }

    /// <summary>
    /// Which listening setting to change, and to what, so the metrics port is listened on beside what the site already listens on:
    /// a list of addresses where one is given, else the container image's list of ports.
    /// </summary>
    public static (string Key, string Value) Addresses(string? urls, string? httpPorts, int port) =>
        string.IsNullOrWhiteSpace(urls) && !string.IsNullOrWhiteSpace(httpPorts) ? ("http_ports", $"{httpPorts};{port}")
        : ("urls", $"{(string.IsNullOrWhiteSpace(urls) ? "http://localhost:5000" : urls)};http://*:{port}");

    private static readonly string[] DatabaseLabels = ["db.client.connection.state", "db.system.name", "db.operation.name", "error.type"];

    public static void AddTelemetry(this WebApplicationBuilder builder, int port)
    {
        var (key, value) = Addresses(builder.Configuration["urls"], builder.Configuration["http_ports"], port);
        builder.WebHost.UseSetting(key, value);
        builder.Services.AddOpenTelemetry().WithMetrics(metrics => metrics
            .AddMeter("Microsoft.AspNetCore.Hosting", "Microsoft.AspNetCore.Server.Kestrel", "System.Runtime", "Npgsql", Meter)
            // The database driver names each pool after its connection string (host, user and database; no password): only the labels
            // listed here are kept.
            .AddView(i => i.Meter.Name == "Npgsql" ? new MetricStreamConfiguration { TagKeys = DatabaseLabels } : null)
            .AddPrometheusExporter());
    }

    /// <summary>Everything that arrives on the metrics port ends here: a scrape of /metrics, or not found.</summary>
    public static void UseTelemetry(this WebApplication app, int port)
    {
        app.UseOpenTelemetryPrometheusScrapingEndpoint(http => http.Connection.LocalPort == port && http.Request.Path.Value == "/metrics");
        app.UseWhen(http => http.Connection.LocalPort == port, only => only.Run(http =>
        {
            http.Response.StatusCode = StatusCodes.Status404NotFound;
            return Task.CompletedTask;
        }));
    }
}
