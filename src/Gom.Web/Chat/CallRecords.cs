using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Chat;

/// <summary>A call as it is kept: ending it, taking records away, and the words its state and outcome are sent as.</summary>
public static class CallRecords
{
    public static string Name(CallState state) => state switch { CallState.Ringing => "ringing", CallState.Active => "active", _ => "ended" };

    public static string Name(CallOutcome outcome) => outcome switch
    {
        CallOutcome.Completed => "completed", CallOutcome.Missed => "missed", CallOutcome.Declined => "declined", CallOutcome.Busy => "busy", _ => "failed",
    };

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
            push.Enqueue(new Push.PushJob(call.ConversationId, notice.Seq, call.CallerId, caller, 0, 0, MessageId: notice.Id, MissedCall: true, VideoCall: call.Video));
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
