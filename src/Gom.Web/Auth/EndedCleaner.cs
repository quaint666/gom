using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Auth;

/// <summary>
/// Deletes what has ended and nobody needs: sessions that were revoked or ran out, and invite and reset links that were revoked, ran out or
/// were used up, once they have been over for <see cref="AuthOptions.KeepEndedDays"/> (a grace, so a recent one can still be looked at). A
/// session's notification registrations go with it (their key cascades); an invite's uses go first.
/// </summary>
public static class EndedCleaner
{
    public static async Task<(int Sessions, int Links)> RunOnce(GomDbContext db, DateTimeOffset now, int keepDays, CancellationToken ct)
    {
        var cutoff = now.AddDays(-keepDays);
        var sessions = await db.Sessions.Where(s => s.RevokedAt < cutoff || s.ExpiresAt < cutoff).ExecuteDeleteAsync(ct);
        var ended = db.Links.Where(l => l.RevokedAt < cutoff || l.ExpiresAt < cutoff || l.ConsumedAt < cutoff);
        await db.InviteUses.Where(u => ended.Any(l => l.Id == u.LinkId)).ExecuteDeleteAsync(ct);
        var links = await ended.ExecuteDeleteAsync(ct);
        // A new sign-in can only be answered by a session older than it: with none left, nobody ever will.
        await db.AccountNotices.Where(n => n.Kind == AccountEvent.SignIn
            && !db.Sessions.Any(s => s.UserId == n.UserId && s.CreatedAt < n.At && s.RevokedAt == null && s.ExpiresAt > now)).ExecuteDeleteAsync(ct);
        var forgotten = now.AddDays(-DeviceCookie.Days);
        await db.KnownDevices.Where(d => d.LastSeenAt < forgotten).ExecuteDeleteAsync(ct);
        // A count untouched for SignInAttempts.KeepDays is forgotten, and an ended session's at once. A closed one stays closed. Whether an
        // account has the ID plays no part, so the two cannot be told apart.
        var stale = now.AddDays(-SignInAttempts.KeepDays);
        await db.SignInCounts.Where(c => (c.LastAt < stale && c.Failures < SignInAttempts.Most)
            || (c.Device.StartsWith("session:") && !db.Sessions.Any(x => c.Device == "session:" + x.Id.ToString() && x.RevokedAt == null && x.ExpiresAt > now))).ExecuteDeleteAsync(ct);
        return (sessions, links);
    }
}

/// <summary>Runs <see cref="EndedCleaner"/> at start and every hour.</summary>
public sealed class EndedJanitor(IServiceScopeFactory scopes, IOptions<AuthOptions> options, TimeProvider clock, ILogger<EndedJanitor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        try
        {
            do
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    var (sessions, links) = await EndedCleaner.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), clock.GetUtcNow(), options.Value.KeepEndedDays, stop);
                    if (sessions + links > 0) log.LogInformation("Deleted {Sessions} ended sessions and {Links} ended links", sessions, links);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Deleting ended sessions and links failed; it will be tried again"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
