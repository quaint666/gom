using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// Passing earlier keys to a member who set up later (docs/encryption.md §7): their account publishes an encryption key, another
/// member's device seals content keys to it, and only they are given them. In a group between those the last step lists, friends or
/// not, and never a key from before the receiver joined (E2E-86). The server reads and checks none of it beyond sizes and
/// whose it is. Rows are added and never changed, so nothing already handed over can be overwritten.
/// </summary>
public static class HandoverEndpoints
{
    /// <summary>An X25519 encapsulated key, a 32 byte key sealed with AES-256-GCM, and its tag.</summary>
    private const int SealedBytes = 80, SignatureBytes = 64, CertificateBytes = 64, MaxAtOnce = 100;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record EncryptionKeyRequest(string? AccountKey, string? PublicKey, string? Certificate);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record Handed(int Number, string? Sealed, string? Signature);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record HandRequest(Guid To, string? AccountKey, Handed[]? Keys);

    public static void MapHandovers(this IEndpointRouteBuilder app)
    {
        app.MapPut("/api/keys/encryption", Publish).RequireAuthorization();
        app.MapGet("/api/keys/handover/{id:guid}", Read).RequireAuthorization();
        app.MapGet("/api/keys/handover", ReadAll).RequireAuthorization();
        app.MapPost("/api/keys/handover/{id:guid}", Hand).RequireAuthorization();
    }

    /// <summary>For each of these people, the chat's key numbers that neither their backup nor a handover has for them.</summary>
    internal static async Task<Dictionary<Guid, int[]>> Lacking(GomDbContext db, Guid conversation, int newest, IReadOnlyList<AccountKey> accounts, CancellationToken ct)
    {
        var lacking = new Dictionary<Guid, int[]>();
        foreach (var account in accounts)
        {
            var has = await db.ContentKeys.Where(k => k.UserId == account.UserId && k.Generation == account.Generation && k.ConversationId == conversation).Select(k => k.Number)
                .Union(db.KeyHandovers.Where(k => k.UserId == account.UserId && k.Generation == account.Generation && k.ConversationId == conversation).Select(k => k.Number))
                .ToListAsync(ct);
            lacking[account.UserId] = [.. Enumerable.Range(1, newest).Except(has)];
        }
        return lacking;
    }

    /// <summary>
    /// The same in a group, for the caller: each other listed person's numbers since they joined that neither their backup nor the
    /// caller's own earlier handovers have, as [first, last] ranges. What others handed them does not count, so that one member's
    /// wrong key does not stop the rest.
    /// </summary>
    internal static async Task<Dictionary<Guid, int[][]>> LackingInGroup(GomDbContext db, Guid me, ChatKeys keys, IReadOnlyList<AccountKey> accounts, CancellationToken ct)
    {
        if (!keys.People.Contains(me)) return [];
        var others = accounts.Where(a => a.UserId != me && keys.People.Contains(a.UserId)).ToList();
        var ids = others.Select(a => a.UserId).ToList();
        var joined = await db.Members.Where(m => m.ConversationId == keys.ConversationId && ids.Contains(m.UserId)).ToDictionaryAsync(m => m.UserId, m => m.JoinedKey, ct);
        var backed = await db.ContentKeys.Where(k => k.ConversationId == keys.ConversationId && ids.Contains(k.UserId))
            .Select(k => new { k.UserId, k.Generation, k.Number }).ToListAsync(ct);
        var handed = await db.GroupHandovers.Where(k => k.ConversationId == keys.ConversationId && ids.Contains(k.UserId) && db.Devices.Any(d => d.Id == k.DeviceId && d.UserId == me))
            .Select(k => new { k.UserId, k.Generation, k.Number }).ToListAsync(ct);
        var has = backed.Concat(handed).ToLookup(k => (k.UserId, k.Generation), k => k.Number);
        return others.Where(a => joined.ContainsKey(a.UserId))
            .ToDictionary(a => a.UserId, a => Ranges(joined[a.UserId] + 1, keys.Number, has[(a.UserId, a.Generation)].ToHashSet()));
    }

    private static int[][] Ranges(int first, int last, HashSet<int> without)
    {
        var ranges = new List<int[]>();
        for (var number = first; number <= last; number++)
        {
            if (without.Contains(number)) continue;
            if (ranges.Count > 0 && ranges[^1][1] == number - 1) ranges[^1][1] = number;
            else ranges.Add([number, number]);
        }
        return [.. ranges];
    }

    private static async Task<IResult> Publish(EncryptionKeyRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || KeyEndpoints.Bytes(request.PublicKey, KeyEndpoints.KeyBytes) is not { } key
            || KeyEndpoints.Bytes(request.Certificate, CertificateBytes) is not { } certificate) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        var held = await db.AccountKeys.SingleOrDefaultAsync(k => k.UserId == me, ct);
        if (held is null || !held.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is null) return Error(StatusCodes.Status409Conflict, "no_keys");
        (held.EncryptionKey, held.EncryptionCertificate) = (key, certificate);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    /// <summary>One row as its receiver is given it.</summary>
    private sealed record Row(Guid Conversation, Guid From, Guid Device, int Number, byte[] Sealed, byte[] Signature);

    /// <summary>The caller's rows of one-to-one chats and of groups, each under the keys they have now.</summary>
    private static (IQueryable<KeyHandover> Direct, IQueryable<GroupHandover> Group) Mine(GomDbContext db, Guid me) =>
        (db.KeyHandovers.Where(k => k.UserId == me && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation)),
            db.GroupHandovers.Where(k => k.UserId == me && db.AccountKeys.Any(a => a.UserId == me && a.Generation == k.Generation)));

    private static IQueryable<Row> Rows(GomDbContext db, IQueryable<KeyHandover> rows) =>
        rows.Join(db.Devices, k => k.DeviceId, d => d.Id, (k, d) => new Row(k.ConversationId, d.UserId, k.DeviceId, k.Number, k.Sealed, k.Signature));

    private static IQueryable<Row> Rows(GomDbContext db, IQueryable<GroupHandover> rows) =>
        rows.Join(db.Devices, k => k.DeviceId, d => d.Id, (k, d) => new Row(k.ConversationId, d.UserId, k.DeviceId, k.Number, k.Sealed, k.Signature));

    /// <summary>What was handed to the caller in one chat, under the keys they have now.</summary>
    private static async Task<IResult> Read(Guid id, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var (direct, group) = Mine(db, GomClaims.User(http.User));
        List<Row> rows = [.. await Rows(db, direct.Where(k => k.ConversationId == id)).ToListAsync(ct),
            .. await Rows(db, group.Where(k => k.ConversationId == id)).ToListAsync(ct)];
        return Results.Ok(new { keys = rows.OrderBy(r => r.Number).Select(r => new { from = r.From, device = r.Device, number = r.Number, @sealed = r.Sealed, signature = r.Signature }) });
    }

    /// <summary>
    /// The same for every chat, a page at a time (as <see cref="ContentKeyEndpoints"/> pages them). A group's number may have more
    /// than one row; a page never ends between them, so the next one starts after the chat and number of the last.
    /// </summary>
    private static async Task<IResult> ReadAll(Guid? after, int? number, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var (direct, group) = Mine(db, GomClaims.User(http.User));
        if (after is { } chat)
        {
            var last = number ?? 0;
            direct = direct.Where(k => EF.Functions.GreaterThan(ValueTuple.Create(k.ConversationId, k.Number), ValueTuple.Create(chat, last)));
            group = group.Where(k => EF.Functions.GreaterThan(ValueTuple.Create(k.ConversationId, k.Number), ValueTuple.Create(chat, last)));
        }
        const int size = ContentKeyEndpoints.PageSize;
        var one = await Rows(db, direct.OrderBy(k => k.ConversationId).ThenBy(k => k.Number).Take(size + 1)).ToListAsync(ct);
        var many = await Rows(db, group.OrderBy(k => k.ConversationId).ThenBy(k => k.Number).ThenBy(k => k.DeviceId).Take(size + 1)).ToListAsync(ct);
        var all = one.Concat(many).OrderBy(r => r.Conversation).ThenBy(r => r.Number).ToList();
        var more = all.Count > size;
        if (more)
        {
            var end = all[size - 1];
            var rest = await Rows(db, group.Where(k => k.ConversationId == end.Conversation && k.Number == end.Number)).ToListAsync(ct);
            all = [.. all.Take(size).Where(r => r.Conversation != end.Conversation || r.Number != end.Number),
                .. rest.Count > 0 ? rest : all.Where(r => r.Conversation == end.Conversation && r.Number == end.Number)];
        }
        return Results.Ok(new { keys = all.Select(r => new { conversation = r.Conversation, from = r.From, device = r.Device, number = r.Number, @sealed = r.Sealed, signature = r.Signature }), more });
    }

    private static async Task<IResult> Hand(Guid id, HandRequest request, HttpContext http, GomDbContext db, LiveDelivery live, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.AccountKey, KeyEndpoints.KeyBytes) is not { } account || request.Keys is not { Length: > 0 and <= MaxAtOnce } keys)
            return Error("invalid_key_data");
        var rows = keys.Select(k => k is { Number: > 0 } && KeyEndpoints.Bytes(k.Sealed, SealedBytes) is { } box && KeyEndpoints.Bytes(k.Signature, SignatureBytes) is { } signature
            ? (k.Number, Sealed: box, Signature: signature) : default).ToArray();
        if (rows.Any(r => r.Sealed is null)) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct or ConversationKind.Group } access) return Results.NotFound();
        var group = access.Kind == ConversationKind.Group;
        if (request.To == me || !await db.Members.AnyAsync(m => m.ConversationId == id && m.UserId == request.To, ct)) return Results.NotFound();
        if (!group && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine) return Error(StatusCodes.Status409Conflict, "no_keys");
        // A replacement of the other's keys holds the chat too: what is handed is for keys that are still theirs (E2E-67).
        await Locks.Conversation(db, id, ct);
        // Read under the lock, which a change of members takes too.
        var joined = await db.Members.Where(m => m.ConversationId == id && m.UserId == request.To).Select(m => (int?)m.JoinedKey).SingleOrDefaultAsync(ct);
        if (joined is null || !await db.Members.AnyAsync(m => m.ConversationId == id && m.UserId == me, ct)) return Results.NotFound();
        var theirs = await db.AccountKeys.Where(k => k.UserId == request.To).Select(k => new { k.PublicKey, k.Generation, k.EncryptionKey }).SingleOrDefaultAsync(ct);
        // Sealed for keys they no longer have, or never published: nothing would open it.
        if (theirs?.EncryptionKey is null || !theirs.PublicKey.SequenceEqual(account)) return Error(StatusCodes.Status409Conflict, "keys_changed");
        var chat = await db.ChatKeys.AsNoTracking().SingleOrDefaultAsync(c => c.ConversationId == id, ct);
        // A group's keys pass only between those the last step lists (E2E-35): someone waiting to be let in neither gives nor gets.
        if (group && (chat is null || !chat.People.Contains(me) || !chat.People.Contains(request.To))) return Error(StatusCodes.Status403Forbidden, "not_allowed");
        // Nothing from before the receiver joined (E2E-86); 0 in a one-to-one chat.
        if (rows.Any(r => r.Number > (chat?.Number ?? 0) || r.Number <= joined)) return Error("invalid_key_data");
        foreach (var (number, box, signature) in rows)
        {
            if (group)
                await db.Database.ExecuteSqlAsync($"INSERT INTO group_handovers (user_id, generation, conversation_id, number, device_id, sealed, signature) VALUES ({request.To}, {theirs.Generation}, {id}, {number}, {mine}, {box}, {signature}) ON CONFLICT DO NOTHING", ct);
            else
                await db.Database.ExecuteSqlAsync($"INSERT INTO key_handovers (user_id, generation, conversation_id, number, device_id, sealed, signature) VALUES ({request.To}, {theirs.Generation}, {id}, {number}, {mine}, {box}, {signature}) ON CONFLICT DO NOTHING", ct);
        }
        await tx.CommitAsync(ct);
        live.ChatKeysChanged([request.To], id);
        return Results.NoContent();
    }
}
