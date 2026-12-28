using System.Text.Json.Serialization;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static Gom.Web.ApiErrors;

namespace Gom.Web.Keys;

/// <summary>
/// The server's share of a chat's keys (docs/encryption.md §4): it keeps the MLS steps in one order, exactly one for each number,
/// with what a device needs to add itself, and hands members each other's public keys. It reads none of it: whether a device may be
/// in the group is for the members' devices to check against the account keys, since a server that could be trusted to check would
/// need no checking. One-to-one chats and groups. In a group it also holds who the last step lists (as its maker says), from which
/// key number each member may read the steps, and which devices a step should hold (docs/encryption.md §4).
/// </summary>
public static class ChatKeyEndpoints
{
    internal const int MaxPackage = 1 << 14;
    internal const int MaxCommit = 1 << 20, MaxWelcome = 1 << 20, MaxGroupInfo = 1 << 20;
    /// <summary><see cref="MaxDirectDevices"/> is a one-to-one chat's; a group's is its member limit times the devices of each.</summary>
    private const int MaxDirectDevices = 64, MaxSteps = 200, MaxSuite = 0xffff;
    /// <summary>The most bytes of commits one read gives; the device asks again from the last step it has (E2E-92).</summary>
    private const int StepsPageBytes = 4 << 20;

    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record StepRequest(int Suite, string? Commit, string? GroupInfo, Guid[]? Devices, string? Welcome = null, Guid[]? Added = null, Guid[]? Unusable = null, Guid[]? People = null, bool Restart = false);
    [JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
    public sealed record PackageRequest(string? KeyPackage);

    public static void MapChatKeys(this IEndpointRouteBuilder app)
    {
        app.MapPut("/api/keys/package", Package).RequireAuthorization();
        app.MapGet("/api/keys/chats/{id:guid}", Read).RequireAuthorization();
        app.MapPut("/api/keys/chats/{id:guid}/steps/{number:int}", Step).RequireAuthorization();
        app.MapFormerMembers();
    }

    /// <summary>
    /// Whether nothing readable is taken into this chat, with encryption on: every one-to-one chat, has keys or not, and a group
    /// once it has keys. A group without them stays readable until the pages can give every group keys.
    /// </summary>
    internal static async Task<bool> Encrypted(GomDbContext db, EncryptionOptions options, Guid conversation, CancellationToken ct)
    {
        if (!options.Enabled) return false;
        var home = await Social.Threads.HomeOf(db, conversation, ct);   // a thread has its group's keys
        return await db.Conversations.AnyAsync(c => c.Id == home && (c.Kind == ConversationKind.Direct
            || (c.Kind == ConversationKind.Group && db.ChatKeys.Any(k => k.ConversationId == c.Id))), ct);
    }

    /// <summary>
    /// Whether the keys are no longer safe to seal under: a device in them has been removed or retired, or its person is no longer
    /// in the chat. In a one-to-one chat also when a device that can be added (it has a key package) is not in them. In a group a
    /// device that is missing blocks nothing, but someone the last step lists having gone, or anyone having come or gone since it,
    /// does. Nothing may be sent until a step follows.
    /// </summary>
    internal static async Task<bool> Stale(GomDbContext db, ConversationKind kind, ChatKeys keys, CancellationToken ct)
    {
        if (await db.Devices.CountAsync(d => keys.Devices.Contains(d.Id) && d.RemovedAt == null && d.RetiredAt == null
                && db.Members.Any(m => m.ConversationId == keys.ConversationId && m.UserId == d.UserId), ct) != keys.Devices.Length)
            return true;
        if (kind == ConversationKind.Group)
            return keys.Renew || await db.Members.CountAsync(m => m.ConversationId == keys.ConversationId && keys.People.Contains(m.UserId), ct) != keys.People.Length;
        return await db.Devices.AnyAsync(d => d.KeyPackage != null && d.RemovedAt == null && d.RetiredAt == null && !keys.Devices.Contains(d.Id)
            && db.Members.Any(m => m.ConversationId == keys.ConversationId && m.UserId == d.UserId), ct);
    }

    /// <summary>
    /// Someone has come into the chat or gone from it: its next message needs a new key. Call it inside the transaction of that
    /// change, with the conversation locked, so no step or message is between the two.
    /// </summary>
    internal static Task Renew(GomDbContext db, Guid conversation, CancellationToken ct) =>
        db.ChatKeys.Where(c => c.ConversationId == conversation).ExecuteUpdateAsync(s => s.SetProperty(c => c.Renew, true), ct);

    /// <summary>
    /// The devices a group's keys should hold (E2E-87): in use, of these members, used lately, and at most so many of each person,
    /// those already in the keys first, then the latest used. A session that only ended counts its last use; one whose row is gone
    /// was longer ago.
    /// </summary>
    private static async Task<HashSet<Guid>> Wanted(GomDbContext db, IReadOnlyList<Device> devices, Guid[] inKeys, EncryptionOptions options,
        DateTimeOffset now, CancellationToken ct)
    {
        var sessions = devices.Where(d => d.SessionId is not null).Select(d => d.SessionId!.Value).ToList();
        var since = now.AddDays(-options.UnusedDeviceDays);
        var used = await db.Sessions.Where(s => sessions.Contains(s.Id) && s.LastSeenAt >= since).ToDictionaryAsync(s => s.Id, s => s.LastSeenAt, ct);
        return devices.Where(d => d.RemovedAt is null && d.RetiredAt is null && d.SessionId is { } s && used.ContainsKey(s))
            .GroupBy(d => d.UserId)
            .SelectMany(own => own.OrderByDescending(d => inKeys.Contains(d.Id)).ThenByDescending(d => used[d.SessionId!.Value]).ThenBy(d => d.Id)
                .Take(options.DevicesPerPerson))
            .Select(d => d.Id).ToHashSet();
    }

    /// <summary>
    /// The caller's device, if it may seal something under <paramref name="keyNumber"/> in this chat now: the newest keys, which hold
    /// it and are not out of date (E2E-39). Else null. Call it with the conversation locked, which a key step takes too, so the
    /// number cannot move before the commit.
    /// </summary>
    internal static async Task<Guid?> MaySeal(GomDbContext db, Guid conversation, Guid me, Guid session, int keyNumber, CancellationToken ct)
    {
        var home = await Social.Threads.HomeOf(db, conversation, ct);
        var chat = await db.ChatKeys.AsNoTracking().SingleOrDefaultAsync(c => c.ConversationId == home, ct);
        if (chat is null || keyNumber != chat.Number || await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine || !chat.Devices.Contains(mine)) return null;
        var kind = await db.Conversations.Where(c => c.Id == home).Select(c => c.Kind).SingleAsync(ct);
        return await Stale(db, kind, chat, ct) ? null : mine;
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

    private static async Task<IResult> Read(Guid id, int? after, HttpContext http, GomDbContext db, IOptions<EncryptionOptions> options,
        TimeProvider clock, CancellationToken ct)
    {
        var me = GomClaims.User(http.User);
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct or ConversationKind.Group } access) return Results.NotFound();
        var group = access.Kind == ConversationKind.Group;
        var chat = await db.ChatKeys.AsNoTracking().SingleOrDefaultAsync(c => c.ConversationId == id, ct);
        // The key number there was when the caller came in (0 in a one-to-one chat): nothing before it is theirs (E2E-91).
        var joined = await db.Members.Where(m => m.ConversationId == id && m.UserId == me).Select(m => m.JoinedKey).SingleOrDefaultAsync(ct);
        var from = Math.Max(after ?? 0, joined);
        var (steps, more) = await Page(db, id, from, ct);
        // The newest new start among the steps that are the caller's: a device that cannot apply what comes before it goes there.
        var restart = await db.KeySteps.Where(s => s.ConversationId == id && s.Number > joined && s.Restart).OrderByDescending(s => s.Number)
            .Select(s => new { number = s.Number, device = s.DeviceId }).FirstOrDefaultAsync(ct);
        // A welcome from before it is for the group that was given up.
        var welcomed = Math.Max(joined, restart is null ? 0 : restart.number);
        // The newest step that added the caller's own device: where it joins, if it is not in the group yet.
        var mine = await KeyEndpoints.MyDevice(db, me, GomClaims.Session(http.User), ct) ?? Guid.Empty;
        var welcome = await db.KeySteps.Where(s => s.ConversationId == id && s.Number > welcomed && s.Added.Contains(mine) && s.Welcome != null).OrderByDescending(s => s.Number)
            .Select(s => new { number = s.Number, welcome = s.Welcome }).FirstOrDefaultAsync(ct);
        var stepAt = await db.KeySteps.Where(s => s.ConversationId == id).OrderByDescending(s => s.Number).Select(s => (DateTimeOffset?)s.CreatedAt).FirstOrDefaultAsync(ct);
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        var accounts = await db.AccountKeys.Where(k => members.Contains(k.UserId)).ToListAsync(ct);
        var retired = await db.RetiredAccountKeys.Where(k => members.Contains(k.UserId)).OrderBy(k => k.Generation).ToListAsync(ct);
        var devices = await db.Devices.Where(d => members.Contains(d.UserId)).OrderBy(d => d.CreatedAt).ToListAsync(ct);
        // A one-to-one chat's as numbers, a group's as ranges of them.
        var lacks = group ? [] : await HandoverEndpoints.Lacking(db, id, chat?.Number ?? 0, accounts, ct);
        var lacksInGroup = group && chat is not null ? await HandoverEndpoints.LackingInGroup(db, me, chat, accounts, ct) : [];
        var inKeys = chat?.Devices ?? [];
        var wanted = group
            ? await Wanted(db, devices, inKeys, options.Value, clock.GetUtcNow(), ct)
            : devices.Where(d => d.RemovedAt is null && d.RetiredAt is null).Select(d => d.Id).ToHashSet();
        return Results.Ok(new
        {
            suite = chat?.Suite,
            number = chat?.Number ?? 0,
            groupInfo = chat?.GroupInfo,
            stale = chat is not null && await Stale(db, access.Kind, chat, ct),
            // The first key number the caller is given steps after, and when the newest step was made.
            from = joined + 1,
            stepAt,
            steps = steps.Select(s => new { number = s.Number, commit = s.Commit, restart = s.Restart }),
            restart,
            // There are steps after the last one given.
            more,
            welcome,
            people = members.Select(person => new
            {
                id = person,
                accountKey = accounts.SingleOrDefault(k => k.UserId == person)?.PublicKey,
                generation = accounts.SingleOrDefault(k => k.UserId == person)?.Generation,
                encryptionKey = accounts.SingleOrDefault(k => k.UserId == person)?.EncryptionKey,
                encryptionCertificate = accounts.SingleOrDefault(k => k.UserId == person)?.EncryptionCertificate,
                lacks = group ? (object)lacksInGroup.GetValueOrDefault(person, []) : lacks.GetValueOrDefault(person, []),
                retiredKeys = retired.Where(k => k.UserId == person).Select(k => new { generation = k.Generation, publicKey = k.PublicKey }),
                devices = devices.Where(d => d.UserId == person).Select(d => new
                {
                    id = d.Id, publicKey = d.PublicKey, certificate = d.Certificate, generation = d.Generation,
                    // In a group only what a step is to add with: 50 people's devices would otherwise send them all every time.
                    keyPackage = !group || (wanted.Contains(d.Id) && !inKeys.Contains(d.Id)) ? d.KeyPackage : null,
                    live = d.RemovedAt is null && d.RetiredAt is null,
                    wanted = wanted.Contains(d.Id),
                }),
            }),
        });
    }

    /// <summary>The steps after <paramref name="from"/>, as many as one read holds and at least one, and whether there are more.</summary>
    private static async Task<(List<KeyStep> Steps, bool More)> Page(GomDbContext db, Guid conversation, int from, CancellationToken ct)
    {
        var after = db.KeySteps.AsNoTracking().Where(s => s.ConversationId == conversation && s.Number > from);
        var sizes = await after.OrderBy(s => s.Number).Take(MaxSteps + 1).Select(s => new { s.Number, Bytes = s.Commit == null ? 0 : s.Commit.Length }).ToListAsync(ct);
        int fit = 0, bytes = 0;
        while (fit < sizes.Count && fit < MaxSteps && (fit == 0 || bytes + sizes[fit].Bytes <= StepsPageBytes)) bytes += sizes[fit++].Bytes;
        if (fit == 0) return ([], false);
        var last = sizes[fit - 1].Number;
        var steps = await after.Where(s => s.Number <= last).OrderBy(s => s.Number).Select(s => new KeyStep { Number = s.Number, Commit = s.Commit, Restart = s.Restart }).ToListAsync(ct);
        return (steps, fit < sizes.Count);
    }

    /// <summary>
    /// Why the caller may not start a group's keys again listing these people, or null (E2E-100). The last step's own list is not
    /// enough to go by, since a bad step may say anything there: whoever it lists, or a step listed since they joined, may, and
    /// with nobody of those left, any member. The new list holds only such people; whether it is right is for the devices to check.
    /// </summary>
    private static async Task<IResult?> NotToRestart(GomDbContext db, Guid conversation, ChatKeys chat, Guid me, Guid[] people, List<Guid> members, CancellationToken ct)
    {
        var listed = await db.Members.Where(m => m.ConversationId == conversation && (m.Listed || chat.People.Contains(m.UserId))).Select(m => m.UserId).ToListAsync(ct);
        var may = listed.Count > 0 ? listed : members;
        if (!may.Contains(me)) return Error(StatusCodes.Status403Forbidden, "not_allowed");
        return people.Contains(me) && !people.Except(may).Any() ? null : Error("invalid_key_data");
    }

    private static async Task<IResult> Step(Guid id, int number, StepRequest request, HttpContext http, GomDbContext db, LiveDelivery live,
        IOptions<EncryptionOptions> options, IOptions<ChatOptions> chats, TimeProvider clock, CancellationToken ct)
    {
        var groupInfo = KeyEndpoints.Bytes(request.GroupInfo, 1, MaxGroupInfo);
        var commit = KeyEndpoints.Bytes(request.Commit, 1, MaxCommit);
        var welcomeBytes = KeyEndpoints.Bytes(request.Welcome, 1, MaxWelcome);
        var added = request.Added ?? [];
        var unusable = request.Unusable ?? [];
        var maxDevices = Math.Max(MaxDirectDevices, chats.Value.MaxGroupMembers * options.Value.DevicesPerPerson);
        // Neither the first step nor a new start has a commit; a new start adds nobody by itself.
        if (number < 1 || request.Suite is < 1 or > MaxSuite || groupInfo is null || (number == 1 || request.Restart ? request.Commit is not null : commit is null)
            || (request.Restart && (number == 1 || request.Devices is not { Length: 1 } || request.Welcome is not null || added.Length > 0 || unusable.Length > 0))
            || request.Devices is not { Length: > 0 } listed || listed.Length > maxDevices || listed.Distinct().Count() != listed.Length
            || (added.Length > 0) != (welcomeBytes is not null) || (request.Welcome is not null && welcomeBytes is null) || added.Except(listed).Any()
            || unusable.Length > maxDevices || unusable.Intersect(listed).Any())
            return Error("invalid_key_data");
        var me = GomClaims.User(http.User);
        var session = GomClaims.Session(http.User);
        await using var tx = await KeyEndpoints.Begin(db, me, session, ct);
        if (tx is null) return Results.Unauthorized();
        if (await Access.Of(db, id, me, ct) is not { Kind: ConversationKind.Direct or ConversationKind.Group } access) return Results.NotFound();
        var group = access.Kind == ConversationKind.Group;
        // Only a group's step says who it is for, each once.
        var people = request.People ?? [];
        if (group ? people.Length == 0 || people.Length > chats.Value.MaxGroupMembers || people.Distinct().Count() != people.Length
                  : request.People is not null || listed.Length > MaxDirectDevices)
            return Error("invalid_key_data");
        if (!group && !await Friendships.StillFriends(db, id, me, ct)) return Error(StatusCodes.Status403Forbidden, "not_friends");
        if (await KeyEndpoints.MyDevice(db, me, session, ct) is not { } mine) return Error(StatusCodes.Status409Conflict, "no_keys");
        await Locks.Conversation(db, id, ct);
        // Read under the lock, which a change of members takes too: someone removed while this waited is out.
        var members = await db.Members.Where(m => m.ConversationId == id).Select(m => m.UserId).ToListAsync(ct);
        if (!members.Contains(me)) return Results.NotFound();
        var chat = await db.ChatKeys.SingleOrDefaultAsync(c => c.ConversationId == id, ct);
        if (number != (chat?.Number ?? 0) + 1)
        {
            // The same step again: it was taken and the answer lost.
            var taken = await db.KeySteps.AsNoTracking().SingleOrDefaultAsync(s => s.ConversationId == id && s.Number == number, ct);
            // Two new starts carry no commit to tell them apart: while it is the newest, what it left for joining does.
            return taken is not null && taken.DeviceId == mine && taken.Restart == request.Restart && (taken.Commit ?? []).SequenceEqual(commit ?? [])
                && (!request.Restart || number != chat?.Number || chat.GroupInfo.SequenceEqual(groupInfo))
                ? Results.NoContent() : Error(StatusCodes.Status409Conflict, "step_taken");
        }
        // A new start is a new group, which may be of another suite.
        if (chat is not null && chat.Suite != request.Suite && !request.Restart) return Error("invalid_key_data");
        if (!listed.Contains(mine)) return Error("invalid_key_data");
        if (!group)
        {
            // A device since removed may still be listed: it is in the group until a step takes it out, and until then the keys are stale.
            if (await db.Devices.CountAsync(d => listed.Contains(d.Id) && members.Contains(d.UserId), ct) != listed.Length) return Error("invalid_key_data");
        }
        else
        {
            if (request.Restart)
            {
                if (await NotToRestart(db, id, chat!, me, people, members, ct) is { } refused) return refused;
            }
            // Someone the last step did not list waits for one of those it did (E2E-35).
            else if (chat is not null && !chat.People.Contains(me)) return Error(StatusCodes.Status403Forbidden, "not_allowed");
            if (request.Restart)
            {
                // Its one device is the maker's, and who it lists has been judged above.
            }
            else if (chat is null || chat.Devices.Contains(mine))
            {
                if (!people.Contains(me) || people.Except(members).Any()
                    || await db.Devices.CountAsync(d => listed.Contains(d.Id) && people.Contains(d.UserId), ct) != listed.Length)
                    return Error("invalid_key_data");
            }
            // A device joining by itself changes nothing but its own place: the same people, and no device that was not there.
            // What was there may by now be gone, the person with it; a member's next step takes it out.
            else if (!people.ToHashSet().SetEquals(chat.People) || listed.Any(d => d != mine && !chat.Devices.Contains(d)))
                return Error("invalid_key_data");
            if (await db.Devices.Where(d => listed.Contains(d.Id) && d.RemovedAt == null && d.RetiredAt == null)
                    .GroupBy(d => d.UserId).AnyAsync(own => own.Count() > options.Value.DevicesPerPerson, ct))
                return Error("invalid_key_data");
        }
        if (chat is null) db.ChatKeys.Add(chat = new ChatKeys { ConversationId = id, Suite = request.Suite });
        (chat.Suite, chat.Number, chat.GroupInfo, chat.Devices, chat.People, chat.Renew) = (request.Suite, number, groupInfo, listed, people, false);
        if (group)
            await db.Members.Where(m => m.ConversationId == id && people.Contains(m.UserId) && !m.Listed).ExecuteUpdateAsync(s => s.SetProperty(m => m.Listed, true), ct);
        // A package the step could not use is dropped, or the keys would stay out of date for good; its device publishes another.
        if (unusable.Length > 0)
            await db.Devices.Where(d => unusable.Contains(d.Id) && members.Contains(d.UserId)).ExecuteUpdateAsync(s => s.SetProperty(d => d.KeyPackage, (byte[]?)null), ct);
        db.KeySteps.Add(new KeyStep { ConversationId = id, Number = number, Commit = commit, Welcome = welcomeBytes, Added = added, Restart = request.Restart, DeviceId = mine, CreatedAt = clock.GetUtcNow() });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        live.ChatKeysChanged(members, id);
        return Results.NoContent();
    }
}
