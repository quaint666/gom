using static Gom.Web.ApiErrors;
using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>
/// Screen sharing in a call. A screen is a second picture stream, in the first offer and empty until someone shares, so it is offered
/// only when every device that would ring can show it. One person shares at a time, and the server holds who; the other side is told by
/// a frame, and shows that stream only while the server says so.
/// </summary>
public static partial class CallEndpoints
{
    public sealed record ScreenRequest(bool? On);

    /// <summary>Whether every device of theirs that would ring shows a shared screen: their open pages that take calls, and their apps.</summary>
    private static async Task<bool> ShowsScreen(GomDbContext db, CallRelay relay, Guid person, DateTimeOffset now, CancellationToken ct) =>
        relay.PagesTakeScreen(person) && !await (
            from s in db.Sessions
            where s.UserId == person && s.RevokedAt == null && s.ExpiresAt > now
            join d in db.FcmDevices on s.Id equals d.SessionId
            where !d.Screen
            select d.Id).AnyAsync(ct);

    /// <summary>
    /// "I am sharing my screen" (or no longer), from a device in an answered call; the other side's device is told of a change. Refused
    /// while the other side shares. The call's line is left alone: a screen does not make it a video call.
    /// </summary>
    private static async Task<IResult> ShareScreen(Guid id, ScreenRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (request.On is not { } on) return Error(StatusCodes.Status400BadRequest, "missing_fields");
        var call = await Mine(db, id, me, ct);
        if (call is null) return Results.NotFound();
        if (call.State == CallState.Ended) return Error(StatusCodes.Status409Conflict, "call_ended");
        if (!InIt(call, session)) return Error(StatusCodes.Status403Forbidden, "not_in_call");
        if (!call.ScreenSlot) return Error(StatusCodes.Status409Conflict, "no_screen");
        if (!relay.TryScreen(id, me, on, out var changed)) return Error(StatusCodes.Status409Conflict, "screen_taken");
        if (changed)
        {
            var (other, otherSession) = OtherSide(call, me);
            relay.Send(other, Frames.CallScreen(id, call.ConversationId, on), onlySession: otherSession);
        }
        return Results.NoContent();
    }
}
