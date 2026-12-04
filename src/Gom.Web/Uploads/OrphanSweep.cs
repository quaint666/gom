using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Uploads;

/// <summary>
/// Deletes stored files no database row names: a message is deleted first and its files after, so a stop or a failed delete in
/// between leaves files that nothing else would ever remove, though their message is gone for good.
/// </summary>
public static class OrphanCleaner
{
    /// <summary>A file younger than this is left alone: an upload is written before its row.</summary>
    public static readonly TimeSpan MinAge = TimeSpan.FromHours(24);

    /// <summary>
    /// With more files than this to delete, and they are more than half of all, nothing is deleted: far likelier the database is the
    /// wrong one (empty, or restored without its files) than that most files were left behind.
    /// </summary>
    public const int FewFiles = 20;

    /// <summary>Returns how many were deleted.</summary>
    public static async Task<int> RunOnce(GomDbContext db, IBlobStore store, DateTimeOffset now, ILogger log, CancellationToken ct)
    {
        // The files first, the rows after: a row written in between belongs to a file too young to be judged.
        var files = store.List().ToList();
        // A trimmed attachment keeps its row and has no file on purpose, so its row keeps nothing.
        var named = (await db.Attachments.Where(a => a.RemovedAt == null).Select(a => a.Id)
            .Concat(db.Users.Where(u => u.AvatarId != null).Select(u => u.AvatarId!.Value))
            .Concat(db.Users.Where(u => u.CoverId != null).Select(u => u.CoverId!.Value))
            .Concat(db.Conversations.Where(c => c.AvatarId != null).Select(c => c.AvatarId!.Value))
            .Concat(db.CustomStickers.Select(s => s.Id))
            .ToListAsync(ct)).ToHashSet();
        var orphans = files.Where(f => now - f.Written >= MinAge && !named.Contains(Guid.Parse(Path.GetFileNameWithoutExtension(f.Name)))).ToList();
        if (orphans.Count > FewFiles && orphans.Count * 2 > files.Count)
        {
            log.LogWarning("{Orphans} of {Files} stored files are named by no database row: none was deleted. Check that the database and the uploads folder belong together", orphans.Count, files.Count);
            return 0;
        }
        var deleted = 0;
        foreach (var orphan in orphans)
        {
            try { store.Delete(orphan.Name); deleted++; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogWarning(e, "A leftover file could not be deleted; it will be tried again"); }
        }
        return deleted;
    }
}

/// <summary>Runs <see cref="OrphanCleaner"/> at start and once a day.</summary>
public sealed class OrphanJanitor(IServiceScopeFactory scopes, IOptions<UploadOptions> options, TimeProvider clock, ILogger<OrphanJanitor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (string.IsNullOrWhiteSpace(options.Value.Path)) return;
        using var timer = new PeriodicTimer(TimeSpan.FromDays(1));
        try
        {
            do
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var removed = await OrphanCleaner.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), scope.ServiceProvider.GetRequiredService<IBlobStore>(),
                        clock.GetUtcNow(), log, stop);
                    if (removed > 0) log.LogInformation("Removed {Count} stored files that no database row named", removed);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Looking for leftover files failed; it will be tried again"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
