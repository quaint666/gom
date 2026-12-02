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
            var closed = await db.Conversations.Where(c => c.ClosedAt != null).Select(c => c.Id).ToListAsync(ct);
            foreach (var id in closed) await GroupEndpoints.PurgeGroup(db, blobs, id, ct);
        }
        finally { OneAtATime.Release(); }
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
