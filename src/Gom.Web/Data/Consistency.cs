using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Data;

/// <summary>
/// What should always be true of the data and no constraint can say (it takes counting rows or comparing two tables): a conversation's counter is
/// not behind what was numbered with it, a direct chat has its two people, an open group has its one leader. Each check is a count of the
/// conversations that break its rule, found through the indexes (a look at the highest number of each conversation, not a scan of the
/// messages), so it can run every day. A drift is a bug somewhere else: it is logged, never "fixed" here.
/// </summary>
public static class Consistency
{
    /// <summary>The rules that are broken, each with how many conversations break it; empty when all is well.</summary>
    public static async Task<IReadOnlyList<(string Rule, int Count)>> Problems(GomDbContext db, CancellationToken ct)
    {
        var found = new List<(string, int)>();
        async Task Check(string rule, IQueryable<Guid> broken)
        {
            var count = await broken.CountAsync(ct);
            if (count > 0) found.Add((rule, count));
        }

        // The counter is the last number given: nothing, in messages or events, may be numbered past it (the next send would then repeat a number).
        await Check("a message is numbered past its conversation's counter",
            db.Conversations.Where(c => db.Messages.Where(m => m.ConversationId == c.Id).Max(m => (long?)m.Seq) > c.LastSeq).Select(c => c.Id));
        await Check("an event is numbered past its conversation's counter",
            db.Conversations.Where(c => db.Events.Where(e => e.ConversationId == c.Id).Max(e => (long?)e.Seq) > c.LastSeq).Select(c => c.Id));
        // A person cannot have read or been sent what does not exist yet.
        await Check("a member has read or been sent past the conversation's counter",
            db.Members.Where(m => m.LastReadSeq > db.Conversations.Where(c => c.Id == m.ConversationId).Select(c => c.LastSeq).Single()
                || m.DeliveredSeq > db.Conversations.Where(c => c.Id == m.ConversationId).Select(c => c.LastSeq).Single()).Select(m => m.ConversationId).Distinct());
        await Check("a direct chat does not have exactly two people",
            db.Conversations.Where(c => c.Kind == ConversationKind.Direct && db.Members.Count(m => m.ConversationId == c.Id) != 2).Select(c => c.Id));
        await Check("an open group does not have exactly one leader",
            db.Conversations.Where(c => c.Kind == ConversationKind.Group && c.ClosedAt == null && db.Members.Count(m => m.ConversationId == c.Id && m.Role == GroupRole.Leader) != 1).Select(c => c.Id));
        return found;
    }
}

/// <summary>Runs <see cref="Consistency"/> at start and every day, and says in the log what is wrong.</summary>
public sealed class ConsistencyJanitor(IServiceScopeFactory scopes, ILogger<ConsistencyJanitor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromDays(1));
        try
        {
            do
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var problems = await Consistency.Problems(scope.ServiceProvider.GetRequiredService<GomDbContext>(), stop);
                    foreach (var (rule, count) in problems) log.LogWarning("Data check: {Count} conversations where {Rule}", count, rule);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "The data check failed; it will run again tomorrow"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
