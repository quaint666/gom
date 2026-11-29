using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.Extensions.Options;

namespace Gom.Web.Chat;

public sealed class CallJanitor(IServiceScopeFactory scopes, IOptions<CallOptions> options, CallRelay relay, TimeProvider clock, ILogger<CallJanitor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        if (!options.Value.Enabled) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        try
        {
            do
            {
                try
                {
                    await using var scope = scopes.CreateAsyncScope();
                    await CallSweeper.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), relay, scope.ServiceProvider.GetRequiredService<LiveDelivery>(),
                        scope.ServiceProvider.GetRequiredService<Push.PushQueue>(),
                        clock.GetUtcNow(), options.Value, stop);
                }
                catch (Exception e) when (e is not OperationCanceledException) { log.LogWarning(e, "Ending stale calls failed; it will be tried again"); }
            } while (await timer.WaitForNextTickAsync(stop));
        }
        catch (OperationCanceledException) { }
    }
}
