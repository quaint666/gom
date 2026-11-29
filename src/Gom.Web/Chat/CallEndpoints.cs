using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Gom.Web.Chat;

/// <summary>
/// One-to-one voice calls between friends. The steps are REST, as sending is (the socket only carries news): start, accept, decline,
/// hang up, a new offer or answer mid-call, and "still here". The server keeps each call's state and checks the two are still friends
/// at every step; the first device to accept wins, and the person's other devices stop ringing. Each call leaves one line in the chat
/// when it ends. Phones carry the protocol's version, since the app and the server are updated at different times.
/// </summary>
public static class CallEndpoints
{
    /// <summary>The call protocol this server speaks. It also takes the one before, while apps catch up.</summary>
    public const int ProtocolVersion = 1;
    /// <summary>An offer or answer with every address in it is a few kilobytes; this is far above that, and stops a flood.</summary>
    public const int MaxSdpChars = 20_000;

    public static bool Supported(int? version) => version == ProtocolVersion || (version == ProtocolVersion - 1 && version >= 1);

    public sealed record StartRequest(Guid? ConversationId, Guid? ClientId, string? Sdp, int? V);
    public sealed record AnswerRequest(string? Sdp, int? V);
    public sealed record SdpRequest(string? Type, string? Sdp);
    /// <param name="ConversationId">Before calling: the chat with the friend to call.</param>
    /// <param name="CallId">Before answering (the call rings for me), or during a long call for a fresh login.</param>
    public sealed record RelayRequest(Guid? ConversationId, Guid? CallId);

    public static void MapCalls(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api/calls").RequireAuthorization()
            .AddEndpointFilter(async (context, next) =>
                context.HttpContext.RequestServices.GetRequiredService<IOptions<CallOptions>>().Value.Enabled ? await next(context) : Results.NotFound());
        api.MapPost("", Start);
        api.MapPost("/relay", Relay);
        api.MapGet("/{id:guid}", Get);
        api.MapPost("/{id:guid}/accept", Accept);
        api.MapPost("/{id:guid}/decline", Decline);
        api.MapPost("/{id:guid}/hangup", HangUp);
        api.MapPost("/{id:guid}/sdp", Renegotiate);
        api.MapPost("/{id:guid}/alive", Alive);
    }

    private static IResult Error(int status, string error) => Results.Json(new { error }, statusCode: status);

    private static IResult TooMany(HttpContext http, TimeSpan wait)
    {
        http.Response.Headers.RetryAfter = ((int)Math.Ceiling(wait.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
        return Error(StatusCodes.Status429TooManyRequests, "too_many_calls");
    }

    public static string Name(CallState state) => state switch { CallState.Ringing => "ringing", CallState.Active => "active", _ => "ended" };

    public static string Name(CallOutcome outcome) => outcome switch
    {
        CallOutcome.Completed => "completed", CallOutcome.Missed => "missed", CallOutcome.Declined => "declined", CallOutcome.Busy => "busy", _ => "failed",
    };

    /// <summary>An offer or answer: some text, not too long, as WebRTC writes it (lines of printable ASCII). Null when it is not.</summary>
    private static string? CleanSdp(string? sdp)
    {
        if (string.IsNullOrWhiteSpace(sdp) || sdp.Length > MaxSdpChars || !sdp.StartsWith("v=0", StringComparison.Ordinal)) return null;
        foreach (var c in sdp) if (c is not ('\r' or '\n') && (c < ' ' || c > '~')) return null;
        return sdp;
    }

    private static Task<bool> Friends(GomDbContext db, Guid a, Guid b, CancellationToken ct)
    {
        var (low, high) = Friendship.Order(a, b);
        return db.Friendships.AnyAsync(f => f.UserLow == low && f.UserHigh == high && f.Status == FriendStatus.Accepted, ct);
    }

    /// <summary>
    /// The friend I may call in this chat, or why there is none: not my chat, not one-to-one, no longer friends, or nothing of theirs can
    /// take a call now: an open page that takes calls, or the Android app signed in once apps take calls (docs/voice-calls.md, 2b).
    /// </summary>
    private static async Task<(Guid Peer, IResult? Refused)> Callee(GomDbContext db, CallRelay relay, bool apps, Guid conversation, Guid me, DateTimeOffset now, CancellationToken ct)
    {
        var access = await Access.Of(db, conversation, me, ct);
        if (access is null) return (default, Results.NotFound());
        if (access.Kind != ConversationKind.Direct) return (default, Error(StatusCodes.Status400BadRequest, "invalid_call"));
        var peer = await db.Members.Where(m => m.ConversationId == conversation && m.UserId != me).Select(m => m.UserId).SingleAsync(ct);
        if (!await Friends(db, me, peer, ct)) return (default, Error(StatusCodes.Status403Forbidden, "not_friends"));
        var reachable = relay.OnAPage(peer) || (apps && await (
            from s in db.Sessions
            where s.UserId == peer && s.RevokedAt == null && s.ExpiresAt > now
            join d in db.FcmDevices on s.Id equals d.SessionId
            select d.Id).AnyAsync(ct));
        if (!reachable) return (default, Error(StatusCodes.Status409Conflict, "cannot_take_calls"));
        return (peer, null);
    }

    /// <summary>What a device of one of the two may know of a call. The offer and answer go only to the devices that need them.</summary>
    private static object Describe(Call k, Guid me, Guid session, CallRelay relay, CallOptions o, string? callerName, Guid? callerAvatar)
    {
        var d = relay.Of(k.Id);
        var callee = me == k.CalleeId;
        var inIt = session == k.CallerSessionId || session == k.AnswerSessionId;
        return new
        {
            id = k.Id, conversationId = k.ConversationId, state = Name(k.State), outcome = k.Outcome is { } x ? Name(x) : null,
            // The caller's picture, for the app's ringing screen (the two are friends, who may see each other's pictures).
            callerId = k.CallerId, calleeId = k.CalleeId, caller = new { id = k.CallerId, displayName = callerName, avatar = callerAvatar },
            createdAt = k.CreatedAt, answeredAt = k.AnsweredAt, endedAt = k.EndedAt, v = k.Version,
            // The person called needs the offer to answer (any of their devices while it rings); afterwards only the two devices in it.
            offer = callee && (k.State == CallState.Ringing || (k.State == CallState.Active && inIt)) ? d?.Offer : null,
            answer = !callee && k.State == CallState.Active && inIt ? d?.Answer : null,
            // The newest mid-call offer or answer from the other side, for a device that missed its frame.
            sdp = k.State == CallState.Active && inIt && d?.LastFrom is { } from && from != me ? new { type = d.LastType, sdp = d.LastSdp, rev = d.Rev } : null,
            ringSeconds = o.RingSeconds, aliveSeconds = o.AliveSeconds,
        };
    }

    private static async Task<IResult> Described(GomDbContext db, Call k, Guid me, Guid session, CallRelay relay, CallOptions o, CancellationToken ct)
    {
        var caller = await db.Users.Where(u => u.Id == k.CallerId).Select(u => new { u.DisplayName, u.AvatarId }).SingleAsync(ct);
        return Results.Ok(Describe(k, me, session, relay, o, caller.DisplayName, caller.AvatarId));
    }

    private static async Task<IResult> Start(StartRequest request, HttpContext http, GomDbContext db, CallLimiter limiter, CallRelay relay, LiveDelivery live, Push.PushQueue push,
        TimeProvider clock, IOptions<CallOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var o = options.Value;
        if (!Supported(request.V)) return Error(StatusCodes.Status400BadRequest, "unsupported_version");
        if (request.ConversationId is not { } conversation || request.ClientId is not { } clientId || clientId == Guid.Empty)
            return Error(StatusCodes.Status400BadRequest, "missing_fields");
        if (CleanSdp(request.Sdp) is not { } sdp) return Error(StatusCodes.Status400BadRequest, "invalid_sdp");

        // The same start sent again (a retry after a lost answer) is the same call.
        if (await db.Calls.AsNoTracking().SingleOrDefaultAsync(k => k.CallerId == me && k.ClientId == clientId, ct) is { } again)
            return await Described(db, again, me, session, relay, o, ct);

        var (peer, refused) = await Callee(db, relay, o.AppsTakeCalls, conversation, me, clock.GetUtcNow(), ct);
        if (refused is not null) return refused;

        // They are calling me at this moment: that call is the one, so this device shows it as incoming.
        var crossing = await db.Calls.AsNoTracking().Where(k => k.CallerId == peer && k.CalleeId == me && k.State == CallState.Ringing).Select(k => (Guid?)k.Id).FirstOrDefaultAsync(ct);
        if (crossing is { } theirs) return Results.Json(new { error = "call_waiting", id = theirs }, statusCode: StatusCodes.Status409Conflict);

        if (limiter.TryTake(me) is { } wait) return TooMany(http, wait);

        var now = clock.GetUtcNow();
        var call = new Call
        {
            Id = Guid.NewGuid(), ConversationId = conversation, CallerId = me, CalleeId = peer, CallerSessionId = session, ClientId = clientId,
            Version = request.V!.Value, State = CallState.Ringing, CreatedAt = now,
        };
        // One row per person in a call: the key refuses a second call for either of them, atomically.
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            db.Calls.Add(call);
            db.CallParties.AddRange(new CallParty { UserId = me, CallId = call.Id }, new CallParty { UserId = peer, CallId = call.Id });
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
            }
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                await tx.RollbackAsync(ct);
                db.ChangeTracker.Clear();
                if (await db.Calls.AsNoTracking().SingleOrDefaultAsync(k => k.CallerId == me && k.ClientId == clientId, ct) is { } raced)
                    return await Described(db, raced, me, session, relay, o, ct);
                if (await db.CallParties.AnyAsync(p => p.UserId == me, ct)) return Error(StatusCodes.Status409Conflict, "in_call");
                // The person called is in another call: the caller hears "busy", and for them it is a missed call.
                call.State = CallState.Ringing;
                db.Calls.Add(call);
                await db.SaveChangesAsync(ct);
                relay.Claim(call.Id, me, session);
                await EndAsync(db, relay, live, push, call.Id, CallOutcome.Busy, now, ct);
                var busy = await db.Calls.AsNoTracking().SingleAsync(k => k.Id == call.Id, ct);
                return await Described(db, busy, me, session, relay, o, ct);
            }
        }
        relay.Offer(call.Id, sdp);
        relay.Claim(call.Id, me, session);
        var caller = await db.Users.Where(u => u.Id == me).Select(u => new { u.Id, u.DisplayName, u.AvatarId }).SingleAsync(ct);
        relay.Send(peer, Frames.CallIncoming(call.Id, conversation, new MessageEndpoints.PersonDto(caller.Id, caller.DisplayName)));
        relay.Wake(new Push.CallPush(call.Id, peer, Ring: true, Until: now.AddSeconds(o.RingSeconds)));
        return Results.Ok(Describe(call, me, session, relay, o, caller.DisplayName, caller.AvatarId));
    }

    /// <summary>
    /// The servers for one device's connection, asked for before it builds its offer or answer (every address goes in it at once), and
    /// again before the login runs out in a long call (<c>seconds</c>). <c>relay</c> false: no relay this time, a direct connection only.
    /// Only for a call I may make, one ringing for me, or one I am in; counted as calls are.
    /// </summary>
    private static async Task<IResult> Relay(RelayRequest request, HttpContext http, GomDbContext db, CallRelay relay, TurnLogins turn, TurnLimiter limiter,
        TimeProvider clock, IOptions<CallOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        Guid? inCall = null;
        if (request.CallId is { } id)
        {
            var call = await Mine(db, id, me, ct);
            if (call is null) return Results.NotFound();
            if (call.State == CallState.Ended) return Error(StatusCodes.Status409Conflict, "call_ended");
            if (InIt(call, session)) inCall = id;
            else if (!(call.State == CallState.Ringing && call.CalleeId == me)) return Error(StatusCodes.Status403Forbidden, "not_in_call");
        }
        else if (request.ConversationId is { } conversation)
        {
            if ((await Callee(db, relay, options.Value.AppsTakeCalls, conversation, me, clock.GetUtcNow(), ct)).Refused is { } refused) return refused;
        }
        else return Error(StatusCodes.Status400BadRequest, "missing_fields");

        if (limiter.TryTake(me) is { } wait) return TooMany(http, wait);
        var login = await turn.IssueAsync(me, ct);
        if (login.Username is { } name)
        {
            if (inCall is { } call) relay.Issued(call, name);
            else relay.Issued(me, session, name, clock.GetUtcNow());
        }
        return Results.Ok(new { iceServers = login.IceServers, relay = login.Username is not null, seconds = login.Seconds });
    }

    /// <summary>The call, for one of its two people (anyone else: not found).</summary>
    private static Task<Call?> Mine(GomDbContext db, Guid id, Guid me, CancellationToken ct) =>
        db.Calls.AsNoTracking().SingleOrDefaultAsync(k => k.Id == id && (k.CallerId == me || k.CalleeId == me), ct);

    private static async Task<IResult> Get(Guid id, HttpContext http, GomDbContext db, CallRelay relay, IOptions<CallOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var call = await Mine(db, id, me, ct);
        return call is null ? Results.NotFound() : await Described(db, call, me, GomClaims.Session(http.User), relay, options.Value, ct);
    }

    /// <summary>A call that rang past its time is missed, whatever arrives after; the janitor would end it within seconds anyway.</summary>
    private static bool RangOut(Call k, DateTimeOffset now, CallOptions o) => k.State == CallState.Ringing && now - k.CreatedAt >= TimeSpan.FromSeconds(o.RingSeconds);

    private static async Task<IResult> Accept(Guid id, AnswerRequest request, HttpContext http, GomDbContext db, CallRelay relay, LiveDelivery live, Push.PushQueue push, TimeProvider clock,
        IOptions<CallOptions> options, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var o = options.Value;
        if (!Supported(request.V)) return Error(StatusCodes.Status400BadRequest, "unsupported_version");
        if (CleanSdp(request.Sdp) is not { } sdp) return Error(StatusCodes.Status400BadRequest, "invalid_sdp");
        var call = await Mine(db, id, me, ct);
        if (call is null || call.CalleeId != me) return Results.NotFound();
        var now = clock.GetUtcNow();
        if (call.State == CallState.Ringing && RangOut(call, now, o)) { await EndAsync(db, relay, live, push, id, CallOutcome.Missed, now, ct); return Error(StatusCodes.Status409Conflict, "call_ended"); }
        if (call.State == CallState.Ringing && !await Friends(db, call.CallerId, me, ct)) { await EndAsync(db, relay, live, push, id, CallOutcome.Failed, now, ct); return Error(StatusCodes.Status403Forbidden, "not_friends"); }
        // Without the caller's offer (the server restarted while it rang) there is nothing to answer: the call fails, and is tried again.
        if (call.State == CallState.Ringing && relay.Of(id)?.Offer is null) { await EndAsync(db, relay, live, push, id, CallOutcome.Failed, now, ct); return Error(StatusCodes.Status409Conflict, "call_ended"); }

        // The first device to answer wins; the others hear it was answered elsewhere.
        var won = await db.Calls.Where(k => k.Id == id && k.State == CallState.Ringing).ExecuteUpdateAsync(s => s
            .SetProperty(k => k.State, CallState.Active).SetProperty(k => k.AnswerSessionId, session).SetProperty(k => k.AnsweredAt, now)
            .SetProperty(k => k.CallerSeenAt, now).SetProperty(k => k.CalleeSeenAt, now), ct);
        if (won == 0)
        {
            var state = await db.Calls.Where(k => k.Id == id).Select(k => k.State).SingleAsync(ct);
            return Error(StatusCodes.Status409Conflict, state == CallState.Active ? "call_answered" : "call_ended");
        }
        relay.Answer(id, sdp);
        relay.Claim(id, me, session);
        relay.Send(call.CallerId, Frames.CallAccepted(id, call.ConversationId, sdp), onlySession: call.CallerSessionId);
        relay.Send(me, Frames.CallAnsweredElsewhere(id, call.ConversationId), exceptSession: session);
        relay.Wake(new Push.CallPush(id, me, Ring: false, Until: now, Outcome: "answered", ExceptSession: session));
        var now2 = await db.Calls.AsNoTracking().SingleAsync(k => k.Id == id, ct);
        return await Described(db, now2, me, session, relay, o, ct);
    }

    private static async Task<IResult> Decline(Guid id, HttpContext http, GomDbContext db, CallRelay relay, LiveDelivery live, Push.PushQueue push, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var call = await Mine(db, id, me, ct);
        if (call is null || call.CalleeId != me) return Results.NotFound();
        if (call.State == CallState.Ringing) await EndAsync(db, relay, live, push, id, CallOutcome.Declined, clock.GetUtcNow(), ct);
        return Results.NoContent();
    }

    /// <summary>
    /// Either side ends it. While it rings: the caller giving up makes it a missed call; the person called hanging up declines it.
    /// Once answered: only a device in the call can end it (another of the callee's devices has nothing to hang up). Ended already: nothing.
    /// </summary>
    private static async Task<IResult> HangUp(Guid id, HttpContext http, GomDbContext db, CallRelay relay, LiveDelivery live, Push.PushQueue push, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var call = await Mine(db, id, me, ct);
        if (call is null) return Results.NotFound();
        var now = clock.GetUtcNow();
        switch (call.State)
        {
            case CallState.Ringing:
                await EndAsync(db, relay, live, push, id, me == call.CallerId ? CallOutcome.Missed : CallOutcome.Declined, now, ct);
                break;
            case CallState.Active when session == call.CallerSessionId || session == call.AnswerSessionId:
                await EndAsync(db, relay, live, push, id, CallOutcome.Completed, now, ct);
                break;
            case CallState.Active:
                return Error(StatusCodes.Status403Forbidden, "not_in_call");
        }
        return Results.NoContent();
    }

    /// <summary>The two devices in an answered call, the only ones that may speak for it.</summary>
    private static bool InIt(Call k, Guid session) => k.State == CallState.Active && (session == k.CallerSessionId || session == k.AnswerSessionId);

    /// <summary>A new offer or answer mid-call (an ICE restart after a network change, or fresh relay logins): passed to the other device.</summary>
    private static async Task<IResult> Renegotiate(Guid id, SdpRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (request.Type is not ("offer" or "answer")) return Error(StatusCodes.Status400BadRequest, "invalid_sdp");
        if (CleanSdp(request.Sdp) is not { } sdp) return Error(StatusCodes.Status400BadRequest, "invalid_sdp");
        var call = await Mine(db, id, me, ct);
        if (call is null) return Results.NotFound();
        if (call.State == CallState.Ended) return Error(StatusCodes.Status409Conflict, "call_ended");
        if (!InIt(call, session)) return Error(StatusCodes.Status403Forbidden, "not_in_call");
        var rev = relay.Renegotiate(id, me, request.Type, sdp);
        var (other, otherSession) = me == call.CallerId ? (call.CalleeId, call.AnswerSessionId!.Value) : (call.CallerId, call.CallerSessionId);
        relay.Send(other, Frames.CallSdp(id, call.ConversationId, request.Type, sdp, rev), onlySession: otherSession);
        return Results.Ok(new { rev });
    }

    /// <summary>"Still here", from a device in the call, every <see cref="CallOptions.AliveSeconds"/>. Ended already: it is told so.</summary>
    private static async Task<IResult> Alive(Guid id, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        var call = await Mine(db, id, me, ct);
        if (call is null) return Results.NotFound();
        if (call.State == CallState.Ended) return Error(StatusCodes.Status409Conflict, "call_ended");
        if (!InIt(call, session)) return Error(StatusCodes.Status403Forbidden, "not_in_call");
        var now = clock.GetUtcNow();
        if (me == call.CallerId) await db.Calls.Where(k => k.Id == id && k.State == CallState.Active).ExecuteUpdateAsync(s => s.SetProperty(k => k.CallerSeenAt, now), ct);
        else await db.Calls.Where(k => k.Id == id && k.State == CallState.Active).ExecuteUpdateAsync(s => s.SetProperty(k => k.CalleeSeenAt, now), ct);
        return Results.NoContent();
    }

    /// <summary>
    /// Ends a call once, however many ask at the same moment: its state, who is in a call, and the line in the chat in one transaction
    /// (the conversation locked as a send locks it); then, after the commit, both people's devices hear it and the line goes out as any
    /// notice does. <paramref name="at"/> is when it ended (for a call that went silent, when it was last heard from). False when it had
    /// ended already.
    /// </summary>
    public static async Task<bool> EndAsync(GomDbContext db, CallRelay relay, LiveDelivery live, Push.PushQueue push, Guid id, CallOutcome outcome, DateTimeOffset at, CancellationToken ct)
    {
        Message notice;
        Call call;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            var conversation = await db.Calls.Where(k => k.Id == id).Select(k => (Guid?)k.ConversationId).SingleOrDefaultAsync(ct);
            if (conversation is null) return false;
            await Conversations.Lock(db, conversation.Value, ct);
            var ended = await db.Calls.Where(k => k.Id == id && k.State != CallState.Ended).ExecuteUpdateAsync(s => s
                .SetProperty(k => k.State, CallState.Ended).SetProperty(k => k.Outcome, outcome).SetProperty(k => k.EndedAt, at), ct);
            if (ended == 0) return false;
            await db.CallParties.Where(p => p.CallId == id).ExecuteDeleteAsync(ct);
            call = await db.Calls.AsNoTracking().SingleAsync(k => k.Id == id, ct);
            notice = await Notices.Write(db, call.ConversationId, call.CallerId, NoticeKind.Call, null, "", at, ct);
            await db.Calls.Where(k => k.Id == id).ExecuteUpdateAsync(s => s.SetProperty(k => k.MessageId, notice.Id), ct);
            // Unlike other notices, a call's line is what last happened here: the conversation rises in the list.
            await db.Conversations.Where(c => c.Id == call.ConversationId).ExecuteUpdateAsync(s => s.SetProperty(c => c.LastMessageAt, at), ct);
            await tx.CommitAsync(ct);
        }
        relay.Forget(id);
        var frame = Frames.CallEnded(id, call.ConversationId, Name(outcome));
        relay.Send(call.CallerId, frame);
        relay.Send(call.CalleeId, frame);
        // A phone still ringing from a push stops (and says "missed" when it was); an answered call's other devices were told at the answer.
        if (call.AnsweredAt is null) relay.Wake(new Push.CallPush(id, call.CalleeId, Ring: false, Until: at, Outcome: Name(outcome)));
        await Notices.Publish(db, live, notice, ct);
        if (outcome is CallOutcome.Missed or CallOutcome.Busy)
        {
            var caller = await db.Users.Where(u => u.Id == call.CallerId).Select(u => u.DisplayName).SingleAsync(ct);
            push.Enqueue(new Push.PushJob(call.ConversationId, notice.Seq, call.CallerId, caller, 0, 0, MessageId: notice.Id, MissedCall: true));
        }
        return true;
    }

    /// <summary>
    /// Takes away call records with their lines in the chat (an account deleted: docs/voice-calls.md, decision 16). Inside the caller's
    /// transaction; returns the calls that had not ended, so their other side can be told after the commit.
    /// </summary>
    public static async Task<List<(Guid Id, Guid Conversation, Guid Caller, Guid Callee)>> DeleteRecords(GomDbContext db, Guid person, CancellationToken ct)
    {
        var calls = await db.Calls.Where(k => k.CallerId == person || k.CalleeId == person)
            .Select(k => new { k.Id, k.ConversationId, k.CallerId, k.CalleeId, k.State, k.MessageId }).ToListAsync(ct);
        if (calls.Count == 0) return [];
        var ids = calls.Select(k => k.Id).ToList();
        var lines = calls.Where(k => k.MessageId != null).Select(k => k.MessageId!.Value).ToList();
        await db.CallParties.Where(p => ids.Contains(p.CallId)).ExecuteDeleteAsync(ct);
        await db.Calls.Where(k => ids.Contains(k.Id)).ExecuteDeleteAsync(ct);
        await db.Hides.Where(h => lines.Contains(h.MessageId)).ExecuteDeleteAsync(ct);
        await db.Events.Where(e => lines.Contains(e.MessageId)).ExecuteDeleteAsync(ct);
        await db.Messages.Where(m => lines.Contains(m.Id)).ExecuteDeleteAsync(ct);
        return [.. calls.Where(k => k.State != CallState.Ended).Select(k => (k.Id, k.ConversationId, k.CallerId, k.CalleeId))];
    }
}
