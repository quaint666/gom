using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Gom.Web.Keys;

/// <summary>
/// Turning encryption on is one-way (docs/encryption.md §9): with the setting off, the app does not start once an encrypted message
/// is stored, as nobody could send or read in those chats. If the database cannot be read yet, the next start checks.
/// </summary>
public sealed class EncryptionSwitchStartup(IServiceScopeFactory scopes, IOptions<EncryptionOptions> options, ILogger<EncryptionSwitchStartup> log) : IHostedService
{
    public async Task StartAsync(CancellationToken ct)
    {
        if (options.Value.Enabled) return;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            if (await scope.ServiceProvider.GetRequiredService<GomDbContext>().Messages.AnyAsync(m => m.KeyNumber != null, ct))
                throw new InvalidOperationException("Encrypted messages are stored, so Encryption__Enabled must stay true: turning encryption on is one-way.");
        }
        catch (Exception e) when (TwoStepKeysStartup.IsDatabaseTrouble(e))
        {
            log.LogWarning(e, "Whether encrypted messages are stored could not be read (the database is down or not migrated yet); it is checked at the next start");
        }
    }

    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;
}
