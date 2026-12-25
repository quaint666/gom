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
    /// <summary>What a sealed key takes in the database.</summary>
    public const int SealedBytes = 1 + NonceBytes + Totp.KeyBytes + TagBytes;

    private readonly byte[] master;
    /// <summary>The key in use before the last change, while some stored keys may still be sealed under it.</summary>
    private readonly byte[]? previous;

    private TwoStepKeys(byte[] master, byte[]? previous) => (this.master, this.previous) = (master, previous);

    /// <summary>
    /// The settings <c>TwoStep:EncryptionKey</c> (32 random bytes, base64: <c>openssl rand -base64 32</c>; required) and
    /// <c>TwoStep:PreviousEncryptionKey</c> (the one before it, only while changing keys).
    /// </summary>
    public static TwoStepKeys Parse(string? base64, string? previousBase64 = null) =>
        new(Read(base64, "TwoStep__EncryptionKey"), string.IsNullOrWhiteSpace(previousBase64) ? null : Read(previousBase64, "TwoStep__PreviousEncryptionKey"));

    private static byte[] Read(string? base64, string setting)
    {
        var bytes = new byte[MasterBytes];
        if (string.IsNullOrWhiteSpace(base64) || !Convert.TryFromBase64String(base64.Trim(), bytes, out var written) || written != MasterBytes)
            throw new InvalidOperationException($"{setting} must be set to 32 random bytes, base64-encoded (for example the output of: openssl rand -base64 32).");
        return bytes;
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

    /// <summary>The key, or null if the stored value is not one this server's keys sealed for this person.</summary>
    public byte[]? Open(byte[] stored, Guid userId) => Open(master, stored, userId) ?? (previous is null ? null : Open(previous, stored, userId));

    /// <summary>The stored value sealed again under the current key, when it is still under the previous one; else null.</summary>
    public byte[]? Resealed(byte[] stored, Guid userId) =>
        Open(master, stored, userId) is null && previous is not null && Open(previous, stored, userId) is { } key ? Seal(key, userId) : null;

    private static byte[]? Open(byte[] under, byte[] stored, Guid userId)
    {
        if (stored.Length != SealedBytes || stored[0] != Version) return null;
        var key = new byte[Totp.KeyBytes];
        try
        {
            using var aes = new AesGcm(under, TagBytes);
            aes.Decrypt(stored.AsSpan(1, NonceBytes), stored.AsSpan(1 + NonceBytes, Totp.KeyBytes), stored.AsSpan(SealedBytes - TagBytes, TagBytes), key, userId.ToByteArray());
            return key;
        }
        catch (CryptographicException) { return null; }
    }
}

/// <summary>
/// At start: the key must be set (the app refuses to start without it) and must open every key already stored. A wrong one, or a
/// key still stored unsealed (Gom 1.8 and 1.9 sealed those; an old backup restored may hold one), stops the start instead of locking
/// out everyone it concerns. Keys still sealed under the previous key are sealed again under the current one. If the database cannot be read yet (down, or not migrated) the check waits for the next start; the
/// health check says when the database is down.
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
            if (stored.Any(row => keys.Open(row.TwoStepKey!, row.Id) is null))
                throw new InvalidOperationException("TwoStep__EncryptionKey does not open every two-step key already stored: it is not the key they were sealed with, or one is still stored unsealed (start Gom 1.9 once, which seals them). Set the right key (or name the one before it as TwoStep__PreviousEncryptionKey), or turn two-step off for those people with --two-step-off.");
            var resealed = 0;
            foreach (var row in stored)
                if (keys.Resealed(row.TwoStepKey!, row.Id) is { } fresh)
                    // Only what was read: a key changed or turned off meanwhile is left as it is.
                    resealed += await db.Users.Where(u => u.Id == row.Id && u.TwoStepKey == row.TwoStepKey)
                        .ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, fresh), ct);
            if (resealed > 0) log.LogInformation("Sealed {Count} two-step keys again under the current TwoStep__EncryptionKey", resealed);
        }
        catch (Exception e) when (IsDatabaseTrouble(e))
        {
            log.LogWarning(e, "The two-step keys could not be read (the database is down or not migrated yet); they are checked at the next start");
        }
    }

    /// <summary>The database said no: its own error, or EF's retry wrapper around one.</summary>
    internal static bool IsDatabaseTrouble(Exception e)
    {
        for (var x = e; x is not null; x = x.InnerException) if (x is System.Data.Common.DbException) return true;
        return false;
    }

    public Task StopAsync(CancellationToken ct) => Task.CompletedTask;
}
