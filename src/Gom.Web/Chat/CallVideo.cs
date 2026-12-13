using static Gom.Web.ApiErrors;
using Gom.Web.Auth;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>
/// The video half of a call. A call that may carry a picture has a video stream from its first offer, empty until a camera goes on, so
/// either side turns theirs on or off with no new offer or answer; the other side is told by a frame. It may carry one only when every
/// device that would ring takes video, since one from before video refuses such an offer.
/// </summary>
public static partial class CallEndpoints
{
    public sealed record CameraRequest(bool? On);

    /// <summary>
    /// An offer or answer: some text, not too long, as WebRTC writes it (lines of printable ASCII), describing one sound stream, then at
    /// most two pictures (the camera's, then a shared screen's), and nothing else, so the other side's WebRTC is spared everything else it
    /// could be asked to set up. A bare return ends a line here too: stricter than WebRTC reads it. <c>Picture</c>: whether it has the
    /// camera's stream; <c>Screen</c>: the screen's too. Null when it is not an offer or answer.
    /// </summary>
    private static (string Sdp, bool Picture, bool Screen)? CleanSdp(string? sdp)
    {
        if (string.IsNullOrWhiteSpace(sdp) || sdp.Length > MaxSdpChars || !sdp.StartsWith("v=0", StringComparison.Ordinal)) return null;
        foreach (var c in sdp) if (c is not ('\r' or '\n') && (c < ' ' || c > '~')) return null;
        var streams = sdp.Split('\r', '\n').Where(line => line.StartsWith("m=", StringComparison.Ordinal)).ToList();
        if (streams.Count is not (1 or 2 or 3) || !streams[0].StartsWith("m=audio ", StringComparison.Ordinal)) return null;
        if (streams.Skip(1).Any(line => !line.StartsWith("m=video ", StringComparison.Ordinal))) return null;
        return (sdp, streams.Count >= 2, streams.Count == 3);
    }

    /// <summary>Whether every device of theirs that would ring takes video: their open pages that take calls, and their apps.</summary>
    private static async Task<bool> TakesVideo(GomDbContext db, CallRelay relay, Guid person, DateTimeOffset now, CancellationToken ct) =>
        relay.PagesTakeVideo(person) && !await (
            from s in db.Sessions
            where s.UserId == person && s.RevokedAt == null && s.ExpiresAt > now
            join d in db.FcmDevices on s.Id equals d.SessionId
            where !d.Video
            select d.Id).AnyAsync(ct);

    /// <summary>"My camera is on" (or off), from a device in an answered call; the other side's device is told.</summary>
    private static async Task<IResult> Camera(Guid id, CameraRequest request, HttpContext http, GomDbContext db, CallRelay relay, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (request.On is not { } on) return Error(StatusCodes.Status400BadRequest, "missing_fields");
        var call = await Mine(db, id, me, ct);
        if (call is null) return Results.NotFound();
        if (call.State == CallState.Ended) return Error(StatusCodes.Status409Conflict, "call_ended");
        if (!InIt(call, session)) return Error(StatusCodes.Status403Forbidden, "not_in_call");
        if (!call.VideoSlot) return Error(StatusCodes.Status409Conflict, "no_video");
        if (on && !call.Video) await db.Calls.Where(k => k.Id == id && k.State == CallState.Active).ExecuteUpdateAsync(s => s.SetProperty(k => k.Video, true), ct);
        relay.Camera(id, me, on);
        var (other, otherSession) = me == call.CallerId ? (call.CalleeId, call.AnswerSessionId!.Value) : (call.CallerId, call.CallerSessionId);
        relay.Send(other, Frames.CallCamera(id, call.ConversationId, on), onlySession: otherSession);
        return Results.NoContent();
    }
}
