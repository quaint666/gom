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
/// The server's share of a chat's keys (docs/encryption.md §4): it keeps the MLS steps in one order, exactly one for each number,
/// with what a device needs to add itself, and hands members each other's public keys. It reads none of it: whether a device may be
/// in the group is for the members' devices to check against the account keys, since a server that could be trusted to check would
/// need no checking. One-to-one chats only.
/// </summary>
public static class ChatKeyEndpoints
{
    internal const int MaxPackage = 1 << 14;
    private const int MaxCommit = 1 << 18, MaxWelcome = 1 << 18, MaxGroupInfo = 1 << 18, MaxDevices = 64, MaxSteps = 200, MaxSuite = 0xffff;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record StepRequest(int Suite, string? Commit, string? GroupInfo, Guid[]? Devices, string? Welcome = null, Guid[]? Added = null, Guid[]? Unusable = null);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record PackageRequest(string? KeyPackage);

    public static void MapChatKeys(this IEndpointRouteBuilder app)
    {
        app.MapPut("/api/keys/package", Package).RequireAuthorization();
        app.MapGet("/api/keys/chats/{id:guid}", Read).RequireAuthorization();
        app.MapPut("/api/keys/chats/{id:guid}/steps/{number:int}", Step).RequireAuthorization();
    }

    /// <summary>
    /// Whether nothing readable is taken into this chat, with encryption on: every one-to-one chat, has keys or not, and a group
    /// once it has keys. A group without them stays readable until the pages can give every group keys.
    /// </summary>
    internal static async Task<bool> Encrypted(GomDbContext db, EncryptionOptions options, Guid conversation, CancellationToken ct) =>
        options.Enabled && await db.Conversations.AnyAsync(c => c.Id == conversation && (c.Kind == ConversationKind.Direct
            || (c.Kind == ConversationKind.Group && db.ChatKeys.Any(k => k.ConversationId == c.Id))), ct);

    /// <summary>
    /// Whether the members' devices have changed since the last step: one in the group has been removed or retired, or one that can
    /// be added (it has a key package) is not in it. Nothing may be sent until a step follows.
    /// </summary>
    internal static async Task<bool> Stale(GomDbContext db, ChatKeys keys, CancellationToken ct) =>
        await db.Devices.CountAsync(d => keys.Devices.Contains(d.Id) && d.RemovedAt == null && d.RetiredAt == null, ct) != keys.Devices.Length
        || await db.Devices.AnyAsync(d => d.KeyPackage != null && d.RemovedAt == null && d.RetiredAt == null && !keys.Devices.Contains(d.Id)
            && db.Members.Any(m => m.ConversationId == keys.ConversationId && m.UserId == d.UserId), ct);

    /// <summary>
    /// The caller's device, if it may seal something under <paramref name="keyNumber"/> in this chat now: the newest keys, which hold
    /// it and are not out of date (E2E-39). Else null. Call it with the conversation locked, which a key step takes too, so the
    /// number cannot move before the commit.
    /// </summary>
    internal static async Task<Guid?> MaySeal(GomDbContext db, Guid conversation, Guid me, Guid session, int keyNumber, CancellationToken ct)
    {
        var chat = await db.ChatKeys.AsNoTracking().SingleOrDefaultAsync(c => c.ConversationId == conversation, ct);
        if (chat is null || keyNumber != chat.Number || await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine
            || !chat.Devices.Contains(mine) || await Stale(db, chat, ct)) return null;
        return mine;
    }

    /// <summary>The key package of the caller's own device, replacing any before.</summary>
    private static async Task<IResult> Package(PackageRequest request, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        if (KeyEndpoints.Bytes(request.KeyPackage, 1, MaxPackage) is not { } package) return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine) return Error(StatusCodes.Status409Conflict, "no_keys");
        await db.Devices.Where(d => d.Id == mine).ExecuteUpdateAsync(s => s.SetProperty(d => d.KeyPackage, package), ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }

    private static async Task<IResult> Read(Guid id, int? after, HttpContext http, GomDbContext db, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct }) return Results.NotFound();
        var chat = await db.ChatKeys.AsNoTracking().SingleOrDefaultAsync(c => c.ConversationId == id, ct);
        var from = after ?? 0;
        var steps = await db.KeySteps.Where(s => s.ConversationId == id && s.Number > from).OrderBy(s => s.Number).Take(MaxSteps)
            .Select(s => new { number = s.Number, commit = s.Commit }).ToListAsync(ct);
        // The newest step that added the caller's own device: where it joins, if it is not in the group yet.
        var mine = await KeyEndpoints.MyDevice(db, me, GomClaims.Session(http.User), ct) ?? Guid.Empty;
        var welcome = await db.KeySteps.Where(s => s.ConversationId == id && s.Added.Contains(mine)).OrderByDescending(s => s.Number)
            .Select(s => new { number = s.Number, welcome = s.Welcome }).FirstOrDefaultAsync(ct);
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        var accounts = await db.AccountKeys.Where(k => members.Contains(k.UserId)).ToListAsync(ct);
        var retired = await db.RetiredAccountKeys.Where(k => members.Contains(k.UserId)).OrderBy(k => k.Generation).ToListAsync(ct);
        var devices = await db.Devices.Where(d => members.Contains(d.UserId)).OrderBy(d => d.CreatedAt).ToListAsync(ct);
        var lacks = await HandoverEndpoints.Lacking(db, id, chat?.Number ?? 0, accounts, ct);
        return Results.Ok(new
        {
            suite = chat?.Suite,
            number = chat?.Number ?? 0,
            groupInfo = chat?.GroupInfo,
            stale = chat is not null && await Stale(db, chat, ct),
            steps,
            welcome,
            people = members.Select(person => new
            {
                id = person,
                accountKey = accounts.SingleOrDefault(k => k.UserId == person)?.PublicKey,
                generation = accounts.SingleOrDefault(k => k.UserId == person)?.Generation,
                encryptionKey = accounts.SingleOrDefault(k => k.UserId == person)?.EncryptionKey,
                encryptionCertificate = accounts.SingleOrDefault(k => k.UserId == person)?.EncryptionCertificate,
                lacks = lacks.GetValueOrDefault(person, []),
                retiredKeys = retired.Where(k => k.UserId == person).Select(k => new { generation = k.Generation, publicKey = k.PublicKey }),
                devices = devices.Where(d => d.UserId == person).Select(d => new
                {
                    id = d.Id, publicKey = d.PublicKey, certificate = d.Certificate, generation = d.Generation, keyPackage = d.KeyPackage,
                    live = d.RemovedAt is null && d.RetiredAt is null,
                }),
            }),
        });
    }

    private static async Task<IResult> Step(Guid id, int number, StepRequest request, HttpContext http, GomDbContext db, LiveDelivery live,
        TimeProvider clock, CancellationToken ct)
    {
        var groupInfo = KeyEndpoints.Bytes(request.GroupInfo, 1, MaxGroupInfo);
        var commit = KeyEndpoints.Bytes(request.Commit, 1, MaxCommit);
        var welcomeBytes = KeyEndpoints.Bytes(request.Welcome, 1, MaxWelcome);
        var added = request.Added ?? [];
        var unusable = request.Unusable ?? [];
        if (number < 1 || request.Suite is < 1 or > MaxSuite || groupInfo is null || (number == 1 ? request.Commit is not null : commit is null)
            || request.Devices is not { Length: > 0 and <= MaxDevices } listed || listed.Distinct().Count() != listed.Length
            || (added.Length > 0) != (welcomeBytes is not null) || (request.Welcome is not null && welcomeBytes is null) || added.Except(listed).Any()
            || unusable.Length > MaxDevices || unusable.Intersect(listed).Any())
            return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct }) return Results.NotFound();
        if (!await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine) return Error(StatusCodes.Status409Conflict, "no_keys");
        await Locks.Conversation(db, id, ct);
        var chat = await db.ChatKeys.SingleOrDefaultAsync(c => c.ConversationId == id, ct);
        if (number != (chat?.Number ?? 0) + 1)
        {
            // The same step again: it was taken and the answer lost.
            var taken = await db.KeySteps.AsNoTracking().SingleOrDefaultAsync(s => s.ConversationId == id && s.Number == number, ct);
            return taken is not null && taken.DeviceId == mine && (taken.Commit ?? []).SequenceEqual(commit ?? [])
                ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "step_taken");
        }
        if (chat is not null && chat.Suite != request.Suite) return Error("invalid_key_data");
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        // A device since removed may still be listed: it is in the group until a step takes it out, and until then the keys are stale.
        if (!listed.Contains(mine) || await db.Devices.CountAsync(d => listed.Contains(d.Id) && members.Contains(d.UserId), ct) != listed.Length)
            return Error("invalid_key_data");
        if (chat is null) db.ChatKeys.Add(chat = new ChatKeys { ConversationId = id, Suite = request.Suite });
        (chat.Number, chat.GroupInfo, chat.Devices) = (number, groupInfo, listed);
        // A package the step could not use is dropped, or the keys would stay out of date for good; its device publishes another.
        if (unusable.Length > 0)
            await db.Devices.Where(d => unusable.Contains(d.Id) && members.Contains(d.UserId)).ExecuteUpdateAsync(s => s.SetProperty(d => d.KeyPackage, (byte[]?)null), ct);
        db.KeySteps.Add(new KeyStep { ConversationId = id, Number = number, Commit = commit, Welcome = welcomeBytes, Added = added, DeviceId = mine, CreatedAt = clock.GetUtcNow() });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        live.ChatKeysChanged(members, id);
        return Results.NoContent();
    }
}
