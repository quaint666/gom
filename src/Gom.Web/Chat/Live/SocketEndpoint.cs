using System.Net.WebSockets;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Chat.Live;

/// <summary>GET /ws: the live connection. The server pushes events; a device asks for what it missed with "sync". Sending stays on REST.</summary>
public static class SocketEndpoint
{
    private const int MaxFrameBytes = 4096;
    private const int SyncPage = 200;

    private sealed class WebSocketSink(WebSocket socket) : IFrameSink
    {
        public Task SendAsync(ReadOnlyMemory<byte> frame, CancellationToken ct) =>
            socket.SendAsync(frame, WebSocketMessageType.Text, true, ct).AsTask();

        public async Task CloseAsync(int code, string reason)
        {
            try
            {
                if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
                    await socket.CloseOutputAsync((WebSocketCloseStatus)code, reason, CancellationToken.None);
            }
            catch { socket.Abort(); }
        }
    }

    /// <summary>
    /// Maps /ws. A socket is asked for with GET over HTTP/1.1 and with CONNECT over HTTP/2 (RFC 8441), so both are taken.
    /// <paramref name="version"/> is the pages' version (<see cref="Assets.Version"/>), told to each connection when it is ready.
    /// </summary>
    public static void MapSocket(this IEndpointRouteBuilder app, string? version, AppReleases releases) =>
        app.MapMethods("/ws", [HttpMethods.Get, HttpMethods.Connect], (HttpContext http, ConnectionRegistry registry, IServiceScopeFactory scopes, IOptions<ChatOptions> options,
            TimeProvider clock, ILoggerFactory loggers, LiveDelivery live) => Handle(http, registry, scopes, options, clock, loggers, live, version, releases)).RequireAuthorization();

    private static async Task<IResult> Handle(HttpContext http, ConnectionRegistry registry, IServiceScopeFactory scopes,
        IOptions<ChatOptions> options, TimeProvider clock, ILoggerFactory loggers, LiveDelivery live, string? version, AppReleases releases)
    {
        if (!http.WebSockets.IsWebSocketRequest) return Results.BadRequest(new { error = "websocket_required" });

        WebSocket socket;
        try { socket = await http.WebSockets.AcceptWebSocketAsync(); }
        catch (InvalidOperationException)
        {
            // The server holds as many sockets as it is set to (Server:MaxSockets): Kestrel refuses the upgrade by throwing, which would be a 500.
            // The request was a proper one, so it is told to come back later; the page reconnects by itself, slowly.
            http.Response.Headers.RetryAfter = "30";
            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }
        using var _ = socket;
        // An app older than the lowest release served (PLT-37, PLT-43): the same code as a page too old, with a reason of its own. The
        // Android app names itself in the address, the Linux app in the upgrade's header.
        if (releases.TooOld(http.Request.Query["app"]) || releases.Refuses(http.Request.Headers))
        {
            await socket.CloseOutputAsync((WebSocketCloseStatus)4426, AppReleases.Refusal, CancellationToken.None);
            return Results.Empty;
        }
        // A page too old for this server: 4426 tells it to stop trying and reload (a refused upgrade would only be retried).
        if (Pages.TooOld(http.Request.Query["page"]))
        {
            await socket.CloseOutputAsync((WebSocketCloseStatus)4426, "update_required", CancellationToken.None);
            return Results.Empty;
        }
        var o = options.Value;
        var connection = new Connection(GomClaims.User(http.User), GomClaims.Session(http.User), new WebSocketSink(socket),
            o.SocketQueue, TimeSpan.FromSeconds(o.SocketSendTimeoutSeconds), loggers.CreateLogger<Connection>())
            {
                // What the page can do, each number with all that the ones below it can: 1 takes calls, 2 their video, 3 shows a shared screen.
                TakesCalls = http.Request.Query["calls"] is [("1" or "2" or "3")], TakesVideo = http.Request.Query["calls"] is [("2" or "3")],
                TakesScreen = http.Request.Query["calls"] == "3",
            };
        registry.Add(connection);
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        var writer = connection.RunWriter();
        using var beating = CancellationTokenSource.CreateLinkedTokenSource(http.RequestAborted);
        var heartbeat = Heartbeat(connection, TimeSpan.FromSeconds(Math.Max(1, o.HeartbeatSeconds)), beating.Token);
        var watching = WatchSession(connection, scopes, clock, TimeSpan.FromSeconds(Math.Max(1, o.SessionCheckSeconds)), beating.Token);
        var lost = "";
        try
        {
            connection.TryEnqueue(Frames.Ready(version));
            if (connection.TakesCalls) await CallRinging.TellIfRinging(connection, scopes, clock, http.RequestAborted);
            await ReceiveLoop(socket, connection, scopes, o, new SyncBucket(clock, o.SyncBurst, o.SyncPerSecond), new SyncBucket(clock, o.TypingBurst, o.TypingPerSecond), live, http.RequestAborted);
        }
        catch (WebSocketException) { lost = "line lost, no close frame"; }
        catch (IOException) { lost = "line lost, no close frame"; }
        catch (OperationCanceledException) { lost = "request aborted"; }
        // Ours, not the client's (the database is away, or a fault): the page is told to come back, slowly, and keeps its place.
        catch (Exception e)
        {
            loggers.CreateLogger("Gom.Web.Chat.Live.Socket").LogError(e, "Socket {RequestId} failed", http.TraceIdentifier);
            connection.Close(1013, "server trouble");
        }
        finally
        {
            registry.Remove(connection);
            await beating.CancelAsync();
            connection.Finish();
            await writer;
            await heartbeat;
            await watching;
            var age = (int)Math.Round(System.Diagnostics.Stopwatch.GetElapsedTime(started).TotalSeconds);
            LogEnd(loggers.CreateLogger("Gom.Web.Chat.Live.Socket"), connection, lost, socket.CloseStatus is { } c ? (int)c : null, age);
        }
        return Results.Empty;
    }

    /// <summary>Who ended it, with what code and how old it was: facts only. What a client writes as its reason is never logged.</summary>
    public static void LogEnd(ILogger log, Connection connection, string lost, int? clientCode, int age)
    {
        // The server's own reason first: giving up on a send aborts the line, which the reading side then reports as well.
        if (connection.ClosedByServer)
        {
            Telemetry.SocketsClosed.Add(1, new("code", connection.CloseCode), new("reason", connection.CloseReason));
            log.LogInformation("Socket closed: by the server, code {Code}, reason {Reason}, after {AgeSeconds} s", connection.CloseCode, connection.CloseReason, age);
        }
        else if (lost != "") log.LogInformation("Socket closed: {Who}, after {AgeSeconds} s", lost, age);
        else log.LogInformation("Socket closed: by the client, code {Code}, after {AgeSeconds} s", clientCode ?? 1005, age);
    }

    /// <summary>Closes the socket (4401, "go to sign-in") once its session is no longer live: expired, ended, or its person locked.</summary>
    private static async Task WatchSession(Connection connection, IServiceScopeFactory scopes, TimeProvider clock, TimeSpan every, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(every);
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                bool live;
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
                    var now = clock.GetUtcNow();
                    live = await (from s in db.Sessions where s.Id == connection.SessionId && s.RevokedAt == null && s.ExpiresAt > now
                                  join u in db.Users.Unlocked() on s.UserId equals u.Id select s.Id).AnyAsync(ct);
                }
                catch (Exception e) when (e is not OperationCanceledException) { continue; }   // the database is away: keep the socket, ask again later
                if (!live) { connection.Close(ConnectionRegistry.SessionEnded, "session ended"); return; }
            }
        }
        catch (OperationCanceledException) { }
    }

    /// <summary>Sends "still here" at a steady pace until the connection ends, so a quiet line is never silent.</summary>
    private static async Task Heartbeat(Connection connection, TimeSpan every, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(every);
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
                if (!connection.TryEnqueue(Frames.Heartbeat())) return;
        }
        catch (OperationCanceledException) { }
    }

    private static async Task ReceiveLoop(WebSocket socket, Connection connection, IServiceScopeFactory scopes, ChatOptions o, SyncBucket bucket, SyncBucket typingBucket, LiveDelivery live, CancellationToken ct)
    {
        var buffer = new byte[MaxFrameBytes];
        var bad = 0;
        var slow = 0;
        while (socket.State == WebSocketState.Open)
        {
            var result = await socket.ReceiveAsync(buffer, ct);
            if (result.MessageType == WebSocketMessageType.Close) return;
            if (result.MessageType == WebSocketMessageType.Binary) { connection.Close(1003, "text only"); return; }
            if (!result.EndOfMessage) { connection.Close(1009, "frame too big"); return; }

            var (asked, problem) = Parse(buffer.AsMemory(0, result.Count));
            if (asked is null)
            {
                connection.TryEnqueue(problem!);
                // A client that keeps sending what we cannot read is broken or hostile: it is let go.
                if (++bad >= o.MaxBadFrames) { connection.Close(1008, "too many bad frames"); return; }
                continue;
            }
            // "Typing" is only a hint: over the pace it is dropped without a word (it never counts against the socket), and one that cannot be
            // delivered is dropped too.
            if (asked.Typing)
            {
                if (typingBucket.TryTake())
                {
                    await using var typed = scopes.CreateAsyncScope();
                    await live.TypingAsync(typed.ServiceProvider.GetRequiredService<GomDbContext>(), asked.Conversation, connection.UserId, ct);
                }
                continue;
            }
            // Each ask costs a few queries, so a socket may only make so many. The page waits a moment and asks again; one that
            // does not wait, and keeps asking, is let go (1013: try again later, so the page reconnects by itself, slowly).
            if (!bucket.TryTake())
            {
                connection.TryEnqueue(Frames.Error("slow_down", asked.Conversation));
                if (++slow >= o.MaxSlowSyncs) { connection.Close(1013, "too many requests"); return; }
                continue;
            }
            slow = 0;
            connection.TryEnqueue(await Answer(asked, connection.UserId, scopes, ct));
        }
    }

    private sealed record Asked(Guid Conversation, long After, bool Typing = false);

    /// <summary>What a "sync" or "typing" frame says, or the error frame to send back when it cannot be read.</summary>
    private static (Asked? Asked, byte[]? Problem) Parse(ReadOnlyMemory<byte> frame)
    {
        Guid conversation;
        long after;
        try
        {
            using var doc = JsonDocument.Parse(frame);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("t", out var t) || t.ValueKind != JsonValueKind.String || t.GetString() is not ("sync" or "typing"))
                return (null, Frames.Error("bad_request"));
            if (!root.TryGetProperty("c", out var c) || c.ValueKind != JsonValueKind.String || !Guid.TryParse(c.GetString(), out conversation))
                return (null, Frames.Error("bad_request"));
            if (t.GetString() == "typing") return (new Asked(conversation, 0, Typing: true), null);
            if (!root.TryGetProperty("after", out var a) || a.ValueKind != JsonValueKind.Number || !a.TryGetInt64(out after) || after < 0)
                return (null, Frames.Error("bad_request", conversation));
        }
        // A string holding half a surrogate pair parses, and is only refused when read.
        catch (Exception e) when (e is JsonException or InvalidOperationException) { return (null, Frames.Error("bad_request")); }
        return (new Asked(conversation, after), null);
    }

    private static async Task<byte[]> Answer(Asked asked, Guid me, IServiceScopeFactory scopes, CancellationToken ct)
    {
        var (conversation, after, _) = asked;

        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
        // Membership on every ask: "not a member" and "no such conversation" look the same.
        var access = await Access.Of(db, conversation, me, ct);
        if (access is null) return Frames.Error("not_found", conversation);
        var floor = Math.Max(after, access.SeesAfter);   // never what was said before they joined

        var rows = await (
            from e in db.Events.AsNoTracking()
            where e.ConversationId == conversation && e.Seq > floor
            orderby e.Seq
            join m in db.Messages on e.MessageId equals m.Id
            where m.Seq > access.SeesAfter && !db.Hides.Any(h => h.UserId == me && h.MessageId == m.Id)
            join u in db.Users on m.SenderId equals u.Id
            select new { e.Seq, e.Kind, Message = m, u.Id, u.DisplayName }).Take(SyncPage + 1).ToListAsync(ct);

        var page = rows.Take(SyncPage).ToList();
        var replies = await Replies.For(db, page.Select(r => r.Message), me, access.SeesAfter, ct);
        var reactions = await Reactions.For(db, conversation, page.Where(r => r.Message.DeletedAt == null).Select(r => r.Message.Id), ct);
        var withFiles = await MessageAttachments.For(db, page.Where(r => r.Message.DeletedAt == null).Select(r => r.Message.Id), ct);
        var events = page.Select(r => new EventDto(r.Seq, r.Kind.ToString().ToLowerInvariant(),
            MessageDto.From(r.Message, new PersonDto(r.Id, r.DisplayName), replies.GetValueOrDefault(r.Message.Id), reactions.GetValueOrDefault(r.Message.Id), withFiles.GetValueOrDefault(r.Message.Id)))).ToList();
        return Frames.Events(conversation, events, rows.Count > SyncPage);
    }
}
