using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// The server's share of a person's keys (docs/encryption.md §3 to §6): public keys, devices, and a backup it cannot open. It checks
/// sizes and whose they are, never the signatures: that is the devices' work, since a server that could be trusted to check them would
/// need no checking. A request with a field named nowhere here is refused, so nothing secret can arrive unnoticed.
/// </summary>
public static class KeyEndpoints
{
    private const int KeyBytes = 32, CertificateBytes = 64, WrappedKeyBytes = 60, MinData = 28, MaxData = 1 << 20;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record DeviceRequest(Guid Id, string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record SetUpRequest(string? AccountKey, string? WrappedKey, string? Data, DeviceRequest? Device);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record StartOverRequest(string? Password, string? AccountKey, string? WrappedKey, string? Data, DeviceRequest? Device);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record JoinDeviceRequest(string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record NewBackupRequest(string? Password, string? WrappedKey, string? Data, int Version);

    /// <summary>A setup's bytes, once every one of them has the size it must have.</summary>
    private sealed record Fresh(byte[] AccountKey, byte[] WrappedKey, byte[] Data, Guid DeviceId, byte[] DeviceKey, byte[] Certificate);

    public static void MapKeys(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/keys", Read).RequireAuthorization();
        app.MapPut("/api/keys", SetUp).RequireAuthorization();
        app.MapPost("/api/keys/reset", StartOver).RequireAuthorization();
        app.MapPut("/api/keys/devices/{id:guid}", Join).RequireAuthorization();
        app.MapPut("/api/keys/backup", NewBackup).RequireAuthorization();
    }

    private static async Task<IResult> Read(Guid? device, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        var accountKey = await db.AccountKeys.Where(k => k.UserId == me).Select(k => k.PublicKey).SingleOrDefaultAsync(ct);
        var backup = await db.KeyBackups.Where(b => b.UserId == me)
            .Select(b => new { wrappedKey = b.WrappedKey, data = b.Data, version = b.Version, updatedAt = b.UpdatedAt }).SingleOrDefaultAsync(ct);
        var mine = await db.Devices.Where(d => d.Id == device && d.UserId == me).Select(d => new { d.RemovedAt }).SingleOrDefaultAsync(ct);
        return Results.Ok(new { accountKey, backup, device = mine is null ? "unknown" : mine.RemovedAt is null ? "known" : "removed" });
    }

    private static async Task<IResult> SetUp(SetUpRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (Parse(request.AccountKey, request.WrappedKey, request.Data, request.Device) is not { } fresh) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        if (await Held(db, me, fresh, ct) is { } held) return held;
        if (await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId, ct)) return Results.NotFound();
        Add(db, me, GomClaims.Session(http.User), fresh, 1, clock.GetUtcNow());
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Another setup was saved between the look and this one.
            db.ChangeTracker.Clear();
            return await Held(db, me, fresh, ct) ?? Error(StatusCodes.Status409Conflict, "keys_exist");
        }
        return Results.NoContent();
    }

    /// <summary>The answer when the person has keys already: fine if they are these (an answer lost on the way), else no.</summary>
    private static async Task<IResult?> Held(GomDbContext db, Guid me, Fresh fresh, CancellationToken ct)
    {
        var key = await db.AccountKeys.Where(k => k.UserId == me).Select(k => k.PublicKey).SingleOrDefaultAsync(ct);
        if (key is null) return null;
        var same = key.SequenceEqual(fresh.AccountKey) && await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId && d.UserId == me, ct);
        return same ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "keys_exist");
    }

    private static async Task<IResult> StartOver(StartOverRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Error("missing_fields");
        if (Parse(request.AccountKey, request.WrappedKey, request.Data, request.Device) is not { } fresh) return Error("invalid_key_data");
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, request.Password, ct) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        if (await db.Devices.AnyAsync(d => d.Id == fresh.DeviceId && d.UserId != me, ct)) return Results.NotFound();

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var version = await db.KeyBackups.Where(b => b.UserId == me).Select(b => b.Version).SingleOrDefaultAsync(ct);
        await db.Devices.Where(d => d.UserId == me).ExecuteDeleteAsync(ct);
        await db.KeyBackups.Where(b => b.UserId == me).ExecuteDeleteAsync(ct);
        await db.AccountKeys.Where(k => k.UserId == me).ExecuteDeleteAsync(ct);
        Add(db, me, GomClaims.Session(http.User), fresh, version + 1, clock.GetUtcNow());
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Join(Guid id, JoinDeviceRequest request, HttpContext http, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        if (Bytes(request.PublicKey, KeyBytes) is not { } key || Bytes(request.Certificate, CertificateBytes) is not { } certificate) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        if (!await db.AccountKeys.AnyAsync(k => k.UserId == me, ct)) return Error(StatusCodes.Status409Conflict, "no_keys");
        var device = await db.Devices.SingleOrDefaultAsync(d => d.Id == id, ct);
        if (device is null)
            db.Devices.Add(new Device { Id = id, UserId = me, SessionId = session, PublicKey = key, Certificate = certificate, CreatedAt = clock.GetUtcNow() });
        else if (device.UserId != me) return Results.NotFound();
        else if (device.RemovedAt is not null) return Error(StatusCodes.Status409Conflict, "device_removed");
        else (device.SessionId, device.PublicKey, device.Certificate) = (session, key, certificate);
        await db.SaveChangesAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> NewBackup(NewBackupRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, TimeProvider clock, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.Password)) return Error("missing_fields");
        if (Bytes(request.WrappedKey, WrappedKeyBytes) is not { } wrapped || Bytes(request.Data, MinData, MaxData) is not { } data) return Error("invalid_key_data");
        if (await MyPassword.Check(http, db, passwords, limiter, throttle, request.Password, ct) is { } refused) return refused;
        var me = GomClaims.User(http.User);
        var now = clock.GetUtcNow();
        var changed = await db.KeyBackups.Where(b => b.UserId == me && b.Version == request.Version).ExecuteUpdateAsync(s => s
            .SetProperty(b => b.WrappedKey, wrapped).SetProperty(b => b.Data, data)
            .SetProperty(b => b.Version, b => b.Version + 1).SetProperty(b => b.UpdatedAt, now), ct);
        return changed == 1 ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "backup_changed");
    }

    private static void Add(GomDbContext db, Guid me, Guid session, Fresh fresh, int version, DateTimeOffset now)
    {
        db.AccountKeys.Add(new AccountKey { UserId = me, PublicKey = fresh.AccountKey, CreatedAt = now });
        db.KeyBackups.Add(new KeyBackup { UserId = me, WrappedKey = fresh.WrappedKey, Data = fresh.Data, Version = version, UpdatedAt = now });
        db.Devices.Add(new Device { Id = fresh.DeviceId, UserId = me, SessionId = session, PublicKey = fresh.DeviceKey, Certificate = fresh.Certificate, CreatedAt = now });
    }

    private static Fresh? Parse(string? accountKey, string? wrappedKey, string? data, DeviceRequest? device) =>
        Bytes(accountKey, KeyBytes) is { } account && Bytes(wrappedKey, WrappedKeyBytes) is { } wrapped && Bytes(data, MinData, MaxData) is { } sealedData
        && device is not null && device.Id != Guid.Empty && Bytes(device.PublicKey, KeyBytes) is { } key && Bytes(device.Certificate, CertificateBytes) is { } certificate
            ? new Fresh(account, wrapped, sealedData, device.Id, key, certificate)
            : null;

    private static byte[]? Bytes(string? text, int length) => Bytes(text, length, length);

    /// <summary>Base64 of between <paramref name="min"/> and <paramref name="max"/> bytes, or null.</summary>
    private static byte[]? Bytes(string? text, int min, int max)
    {
        if (text is null || text.Length > (max + 2) / 3 * 4) return null;
        var buffer = new byte[text.Length / 4 * 3 + 3];
        return Convert.TryFromBase64String(text, buffer, out var written) && written >= min && written <= max ? buffer[..written] : null;
    }
}
