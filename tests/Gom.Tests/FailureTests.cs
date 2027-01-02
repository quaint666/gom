using System.Collections.Concurrent;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>What a failure looks like: to the page, and in the log, where a line starting "fail:" raises an alert.</summary>
public class FailureTests(AppFixture app) : IClassFixture<AppFixture>
{
    private sealed class Capture : ILoggerProvider
    {
        public ConcurrentQueue<(LogLevel Level, string Category, string Text)> Lines { get; } = new();
        public ILogger CreateLogger(string categoryName) => new Named(this, categoryName);
        public void Dispose() { }

        private sealed class Named(Capture all, string category) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
                all.Lines.Enqueue((logLevel, category, formatter(state, exception)));
        }

        /// <summary>The lines the console would start with "fail:" or "crit:".</summary>
        public string[] Failures => [.. Lines.Where(l => l.Level >= LogLevel.Error).Select(l => $"{l.Category}: {l.Text}")];
    }

    private WebApplicationFactory<Program> With(Capture capture) => app.Factory.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(capture)));

    private async Task Sql(FormattableString sql)
    {
        await using var db = app.Db.NewContext();
        await db.Database.ExecuteSqlAsync(sql);
    }

    private async Task<(User User, string Cookie, Guid Chat)> Talking()
    {
        var (a, ca) = await app.Member();
        var (b, _) = await app.Member();
        await app.Befriend(a, b);
        return (a, ca, await app.OpenChat(ca, b.GomId));
    }

    [Fact]
    [Trait("Requirement", "SEC-14")]
    public async Task A_request_the_server_cannot_answer_says_so_with_a_number_that_its_one_fail_line_carries()
    {
        var (_, cookie, chat) = await Talking();
        var capture = new Capture();
        using var factory = With(capture);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        await Sql($"ALTER TABLE messages RENAME TO messages_away");
        try
        {
            using var r = await AppFixture.Send(client, Get, $"/api/conversations/{chat}/messages", cookie: cookie);
            Assert.Equal(HttpStatusCode.InternalServerError, r.StatusCode);
            Assert.Equal("no-store", r.Headers.CacheControl?.ToString());
            var body = await AppFixture.Json(r);
            Assert.Equal("server", body.GetProperty("error").GetString());
            Assert.Equal(["error", "requestId"], body.EnumerateObject().Select(p => p.Name));   // nothing of the fault itself
            var number = body.GetProperty("requestId").GetString();
            Assert.False(string.IsNullOrEmpty(number));
            var mine = capture.Failures.Where(f => f.Contains(number!)).ToArray();
            Assert.Single(mine);
            Assert.Contains("/messages", mine[0]);
            Assert.DoesNotContain(chat.ToString(), mine[0]);   // the route, not the address asked for
        }
        finally
        {
            await Sql($"ALTER TABLE messages_away RENAME TO messages");
        }
    }

    [Fact]
    [Trait("Requirement", "SEC-14")]
    public async Task A_socket_the_server_cannot_answer_is_told_to_come_back_later()
    {
        var (_, cookie, chat) = await Talking();
        var capture = new Capture();
        using var factory = With(capture);
        var sockets = factory.Server.CreateWebSocketClient();
        sockets.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var ws = await sockets.ConnectAsync(new Uri("ws://localhost/ws"), CancellationToken.None);
        var buffer = new byte[16384];
        using var patience = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await ws.ReceiveAsync(buffer, patience.Token);   // ready
        await Sql($"ALTER TABLE message_events RENAME TO message_events_away");
        try
        {
            await ws.SendAsync(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { t = "sync", c = chat, after = 0 })), WebSocketMessageType.Text, true, patience.Token);
            WebSocketReceiveResult got;
            do got = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), patience.Token); while (got.MessageType != WebSocketMessageType.Close);
            Assert.Equal(1013, (int)got.CloseStatus!.Value);
            Assert.NotEmpty(capture.Failures);
        }
        finally { await Sql($"ALTER TABLE message_events_away RENAME TO message_events"); }
    }

    /// <summary>Two requests that arrive together can both try to store the same thing; the app catches the loser, so that is no failure.</summary>
    [Fact]
    [Trait("Requirement", "SEC-14")]
    public async Task A_duplicate_the_app_catches_writes_no_fail_line()
    {
        var user = await app.AddUser();
        var capture = new Capture();
        using var factory = With(capture);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
        db.Users.Add(new User { Id = Guid.NewGuid(), GomId = user.GomId, DisplayName = "x", PasswordHash = user.PasswordHash, CreatedAt = app.Clock.Now });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync(TestContext.Current.CancellationToken));
        Assert.Empty(capture.Failures);
    }

    [Fact]
    // no requirement: numbers and log lines for the operator
    public async Task Listing_conversations_warns_of_nothing()
    {
        var (_, cookie, _) = await Talking();
        var capture = new Capture();
        using var factory = With(capture);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        using var r = await AppFixture.Send(client, Get, "/api/conversations", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.DoesNotContain(capture.Lines, l => l.Level >= LogLevel.Warning && l.Category.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal));
    }

    private sealed class Nowhere : IFrameSink
    {
        public Task SendAsync(ReadOnlyMemory<byte> frame, CancellationToken ct) => Task.CompletedTask;
        public Task CloseAsync(int code, string reason) => Task.CompletedTask;
    }

    /// <summary>Giving up on a send aborts the line, which the reading side then sees too: the server's own reason is the one to write.</summary>
    [Fact]
    // no requirement: numbers and log lines for the operator
    public void A_socket_the_server_cut_is_logged_with_its_reason_even_when_the_line_then_broke()
    {
        var cut = new Connection(Guid.NewGuid(), Guid.NewGuid(), new Nowhere(), 4, TimeSpan.FromSeconds(1), Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance);
        cut.Close(1013, "send timed out");
        var capture = new Capture();
        SocketEndpoint.LogEnd(capture.CreateLogger("x"), cut, "request aborted", null, 7);
        var line = Assert.Single(capture.Lines).Text;
        Assert.Contains("by the server, code 1013, reason send timed out", line);
    }
}
