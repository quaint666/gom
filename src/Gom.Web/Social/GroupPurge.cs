using Gom.Web.Chat;
using Gom.Web.Data;
using Gom.Web.Uploads;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Social;

/// <summary>Wakes <see cref="GroupPurger"/> the moment a group is closed, so it does not wait for its next sweep.</summary>
public sealed class GroupPurgeSignal
{
    private readonly SemaphoreSlim _woken = new(0, 1);

    /// <summary>Asks for a sweep now; asking again before it starts changes nothing.</summary>
    public void Wake()
    {
        try { _woken.Release(); } catch (SemaphoreFullException) { }
    }

    /// <summary>Waits for <see cref="Wake"/> or for <paramref name="most"/> to pass; false once <paramref name="stop"/> is called.</summary>
    internal async Task<bool> WaitAsync(TimeSpan most, CancellationToken stop)
    {
        try { await _woken.WaitAsync(most, stop); return true; }
        catch (OperationCanceledException) { return false; }
    }
}

/// <summary>
/// Takes the messages, files and row of every closed group (<see cref="Conversation.ClosedAt"/>) out of the database, one group at a time.
/// Closing is quick and happens in the request; this is the slow part, so a leader who disbands a group of 800,000 messages is not kept
/// waiting a minute for it. The mark is in the database, so a restart in the middle only delays it: the next start sweeps again.
/// </summary>
public static class GroupPurge
{
    /// <summary>How often the sweep runs without being woken (a group closed just before a restart, or a purge that failed).</summary>
    public static readonly TimeSpan Every = TimeSpan.FromMinutes(5);

    // One sweep at a time in this process, so a woken sweep and the timer's never take the same group's batches together.
    private static readonly SemaphoreSlim OneAtATime = new(1, 1);

    /// <summary>Purges every closed group; when it returns, none is left (unless a purge failed, which throws).</summary>
    public static async Task RunOnce(GomDbContext db, IBlobStore blobs, CancellationToken ct)
    {
        await OneAtATime.WaitAsync(ct);
        try
        {
            var closed = await db.Conversations.Where(c => c.ClosedAt != null).OrderBy(c => c.ParentId == null).Select(c => c.Id).ToListAsync(ct);
            foreach (var id in closed) await GroupPurge.PurgeGroup(db, blobs, id, ct);
        }
        finally { OneAtATime.Release(); }
    }

    /// <summary>
    /// The first step of taking a group out of the database, inside the caller's transaction with the group locked, and quick:
    /// nobody is in it any more, so it is gone from every list and a send to it is refused, and it is marked closed (<c>ClosedAt</c>);
    /// nothing else points at it but its messages and uploads. <see cref="GroupPurger"/> then takes those, after the commit and in the
    /// background: the person who asked is not kept waiting, and a restart in the middle only delays it.
    /// </summary>
    internal static async Task CloseGroup(GomDbContext db, Guid id, DateTimeOffset now, CancellationToken ct)
    {
        await db.Conversations.Where(c => c.Id == id).ExecuteUpdateAsync(s => s.SetProperty(c => c.ClosedAt, (DateTimeOffset?)now), ct);
        // An invite that added people to it still works, without the group.
        await db.Links.Where(l => l.GroupId == id).ExecuteUpdateAsync(s => s.SetProperty(l => l.GroupId, (Guid?)null), ct);
        await db.JoinRequests.Where(x => x.ConversationId == id).ExecuteDeleteAsync(ct);
        await db.Bans.Where(x => x.ConversationId == id).ExecuteDeleteAsync(ct);
        await db.Pins.Where(p => p.ConversationId == id).ExecuteDeleteAsync(ct);
        await db.Members.Where(m => m.ConversationId == id).ExecuteDeleteAsync(ct);
        await Threads.Close(db, id, now, ct);
        await Rooms.Close(db, id, ct);
    }

    /// <summary>
    /// Takes a closed group's messages out, MessageTrim.Batch at a time, each in its own short transaction, then the group itself
    /// with the group locked (a send that got in before it closed is taken with it). One transaction for all of it kept the group
    /// locked for 45 s with 900,000 messages: sends to it waited, held every database connection, and the whole site stopped
    /// answering (2026-11-28). Every key is Restrict, so this goes from the leaves inward. It can be stopped at any point (the server
    /// shutting down) and run again: what is gone stays gone, and each batch's files are removed right after its commit, so a stop
    /// leaves no file behind whose row is gone. Run by <see cref="GroupPurger"/>, one group at a time.
    /// </summary>
    internal static async Task PurgeGroup(GomDbContext db, IBlobStore blobs, Guid id, CancellationToken ct)
    {
        while (true)
        {
            var batch = await db.Messages.Where(m => m.ConversationId == id).OrderBy(m => m.Seq).Select(m => m.Id).Take(Uploads.MessageTrim.Batch).ToListAsync(ct);
            if (batch.Count == 0) break;
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            var gone = (await Uploads.MessageTrim.DeleteMessages(db, batch, ct)).Select(a => a.Id).ToList();
            await tx.CommitAsync(ct);
            AttachmentFiles.Forget(blobs, gone);
            if (batch.Count < Uploads.MessageTrim.Batch) break;
        }

        var files = new List<Guid>();
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            await Conversations.Lock(db, id, ct);
            var late = await db.Messages.Where(m => m.ConversationId == id).Select(m => m.Id).ToListAsync(ct);
            if (late.Count > 0) files.AddRange((await Uploads.MessageTrim.DeleteMessages(db, late, ct)).Select(a => a.Id));
            // The uploads of the conversation not in a message, and its picture.
            files.AddRange(await db.Attachments.Where(a => a.ConversationId == id).Select(a => a.Id).ToListAsync(ct));
            if (await db.Conversations.Where(c => c.Id == id).Select(c => c.AvatarId).SingleOrDefaultAsync(ct) is { } picture) files.Add(picture);
            await db.Attachments.Where(a => a.ConversationId == id).ExecuteDeleteAsync(ct);
            await db.Events.Where(e => e.ConversationId == id).ExecuteDeleteAsync(ct);
            await db.Members.Where(m => m.ConversationId == id).ExecuteDeleteAsync(ct);
            await db.Conversations.Where(c => c.Id == id).ExecuteDeleteAsync(ct);
            await tx.CommitAsync(ct);
        }
        AttachmentFiles.Forget(blobs, files);
    }
}

public sealed class GroupPurger(IServiceScopeFactory scopes, GroupPurgeSignal signal, ILogger<GroupPurger> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var p = scope.ServiceProvider;
                await GroupPurge.RunOnce(p.GetRequiredService<GomDbContext>(), p.GetRequiredService<IBlobStore>(), stop);
            }
            catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Purging closed groups failed; it will be tried again"); }
        } while (await signal.WaitAsync(GroupPurge.Every, stop));
    }
}
