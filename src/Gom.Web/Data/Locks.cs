using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Data;

/// <summary>
/// Locks for limits that count what is there: taken inside the caller's transaction, before counting, and held until the new row is
/// committed, so requests sent at the same moment cannot all count the same rows and pass the limit together.
/// </summary>
public static class Locks
{
    /// <summary>What one person has (pinned chats, the day's uploads). Their row, in the mode that lets rows pointing at them be written.</summary>
    public static Task<int> Person(GomDbContext db, Guid id, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM users WHERE id = {id} FOR NO KEY UPDATE", ct);

    /// <summary>
    /// Holds one person's password and two-step as they are while a session is added for them: a change (<see cref="Person"/>)
    /// waits, and then ends that session with the rest; one already under way is waited for.
    /// </summary>
    public static Task<int> PersonUnchanged(GomDbContext db, Guid id, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM users WHERE id = {id} FOR SHARE", ct);

    /// <summary>A conversation's numbers, in the mode a send's counter takes: a key step and a send wait for each other.</summary>
    public static Task<int> Conversation(GomDbContext db, Guid id, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM conversations WHERE id = {id} FOR NO KEY UPDATE", ct);

    /// <summary>What one sticker pack holds (its count and its places). Its row, in the mode that lets rows pointing at it be written.</summary>
    public static Task<int> Pack(GomDbContext db, Guid id, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM sticker_packs WHERE id = {id} FOR NO KEY UPDATE", ct);

    /// <summary>The day's messages to the owner, from everyone together: no row stands for them.</summary>
    public static Task<int> ContactMessages(GomDbContext db, CancellationToken ct) => Named(db, 1, ct);

    /// <summary>The list of people waiting to join: no row stands for it.</summary>
    public static Task<int> WaitingList(GomDbContext db, CancellationToken ct) => Named(db, 2, ct);

    private static Task<int> Named(GomDbContext db, long name, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({name})", ct);
}
