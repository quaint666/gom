using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Keys;

/// <summary>
/// Deletes a step's welcome once it is <see cref="EncryptionOptions.WelcomeDays"/> old (E2E-92). The step stays: a device that
/// missed it joins by itself from the group information.
/// </summary>
public static class WelcomeCleaner
{
    public static Task<int> RunOnce(GomDbContext db, DateTimeOffset now, int keepDays, CancellationToken ct)
    {
        var cutoff = now.AddDays(-keepDays);
        return db.KeySteps.Where(s => s.Welcome != null && s.CreatedAt < cutoff).ExecuteUpdateAsync(s => s.SetProperty(x => x.Welcome, (byte[]?)null), ct);
    }
}

/// <summary>Runs <see cref="WelcomeCleaner"/> at start and every hour.</summary>
public sealed class WelcomeJanitor(IServiceScopeFactory scopes, IOptions<EncryptionOptions> options, TimeProvider clock, ILogger<WelcomeJanitor> log) : BackgroundService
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
                    var removed = await WelcomeCleaner.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), clock.GetUtcNow(), options.Value.WelcomeDays, stop);
                    if (removed > 0) log.LogInformation("Deleted {Count} welcomes past their time", removed);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Deleting old welcomes failed; it will be tried again"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
