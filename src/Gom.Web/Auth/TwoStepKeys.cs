using System.Security.Cryptography;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Auth;

/// <summary>
/// Two-step keys at rest (H): a person's key is kept sealed with AES-256-GCM under the server's own key (<c>TwoStep__EncryptionKey</c>),
/// so a copy of the database alone (a backup, a leaked dump) does not give anyone the codes. A stored key is version 1, a 12-byte
/// nonce, the sealed key and a 16-byte tag; the person's id is bound to it, so a row copied onto another account does not open.
/// What it does not guard against: someone with the database and the server's configuration both.
/// </summary>
public sealed class TwoStepKeys
{
    private const byte Version = 1;
    private const int NonceBytes = 12;
    private const int TagBytes = 16;
    public const int MasterBytes = 32;
    /// <summary>What a sealed key takes in the database; a key from before this was 20 bytes, raw (<see cref="Totp.KeyBytes"/>).</summary>
    public const int SealedBytes = 1 + NonceBytes + Totp.KeyBytes + TagBytes;

    private readonly byte[] master;

    private TwoStepKeys(byte[] master) => this.master = master;

    /// <summary>The setting <c>TwoStep:EncryptionKey</c>: 32 random bytes, base64 (<c>openssl rand -base64 32</c>). Required.</summary>
    public static TwoStepKeys Parse(string? base64)
    {
        const string Bad = "TwoStep__EncryptionKey must be set to 32 random bytes, base64-encoded (for example the output of: openssl rand -base64 32).";
        var bytes = new byte[MasterBytes];
        if (string.IsNullOrWhiteSpace(base64) || !Convert.TryFromBase64String(base64.Trim(), bytes, out var written) || written != MasterBytes)
            throw new InvalidOperationException(Bad);
        return new TwoStepKeys(bytes);
    }

    public byte[] Seal(byte[] key, Guid userId)
    {
        var stored = new byte[SealedBytes];
        stored[0] = Version;
        var nonce = stored.AsSpan(1, NonceBytes);
        RandomNumberGenerator.Fill(nonce);
        using var aes = new AesGcm(master, TagBytes);
        aes.Encrypt(nonce, key, stored.AsSpan(1 + NonceBytes, key.Length), stored.AsSpan(SealedBytes - TagBytes, TagBytes), userId.ToByteArray());
        return stored;
    }

    /// <summary>
    /// The key, or null if the stored value is not one this server's key sealed for this person. A key from before sealing (raw, 20
    /// bytes) is still taken until <see cref="TwoStepKeysStartup"/> has sealed it; it cannot be written again.
    /// </summary>
    public byte[]? Open(byte[] stored, Guid userId)
    {
        if (stored.Length == Totp.KeyBytes) return stored;
        if (stored.Length != SealedBytes || stored[0] != Version) return null;
        var key = new byte[Totp.KeyBytes];
        try
        {
            using var aes = new AesGcm(master, TagBytes);
            aes.Decrypt(stored.AsSpan(1, NonceBytes), stored.AsSpan(1 + NonceBytes, Totp.KeyBytes), stored.AsSpan(SealedBytes - TagBytes, TagBytes), key, userId.ToByteArray());
            return key;
        }
        catch (CryptographicException) { return null; }
    }

    public static bool IsSealed(byte[] stored) => stored.Length == SealedBytes;
}

/// <summary>
/// At start: the key must be set (the app refuses to start without it), it must open the keys already stored (a wrong one stops the
/// start, instead of locking out everyone who has two-step on), and keys from before sealing are sealed, once. If the database cannot be
/// read yet (down, or not migrated) the check waits for the next start; the health check says when the database is down.
/// </summary>
public sealed class TwoStepKeysStartup(IServiceScopeFactory scopes, TwoStepKeys keys, ILogger<TwoStepKeysStartup> log) : IHostedService
{
    public async Task StartAsync(CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<GomDbContext>();
            var stored = await db.Users.Where(u => u.TwoStepKey != null).Select(u => new { u.Id, u.TwoStepKey }).ToListAsync(ct);
            foreach (var row in stored.Where(r => TwoStepKeys.IsSealed(r.TwoStepKey!)))
                if (keys.Open(row.TwoStepKey!, row.Id) is null)
                    throw new InvalidOperationException("TwoStep__EncryptionKey does not open the two-step keys already stored: it is not the key they were sealed with. Set the right one, or turn two-step off for those people with --two-step-off.");
            var raw = stored.Where(r => r.TwoStepKey!.Length == Totp.KeyBytes).ToList();
            foreach (var row in raw)
                await db.Users.Where(u => u.Id == row.Id && u.TwoStepKey == row.TwoStepKey).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, keys.Seal(row.TwoStepKey!, row.Id)), ct);
            if (raw.Count > 0) log.LogInformation("Sealed {Count} two-step key(s) that were stored raw.", raw.Count);
        }
        catch (Exception e) when (IsDatabaseTrouble(e))
        {
            log.LogWarning(e, "The two-step keys could not be read (the database is down or not migrated yet); they are checked at the next start");
        }
    }

    /// <summary>The database said no: its own error, or EF's retry wrapper around one.</summary>
    private static bool IsDatabaseTrouble(Exception e)
    {
        for (var x = e; x is not null; x = x.InnerException) if (x is System.Data.Common.DbException) return true;
        return false;
    }

    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;
}
