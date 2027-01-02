using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Keys;
using Microsoft.EntityFrameworkCore;
using static Gom.Tests.Keyed;

namespace Gom.Tests;

/// <summary>
/// A group's earlier keys, the people who have left it, the pages of its key data and its old welcomes, the server's part
/// (docs/requirements.md, E2E). The bytes are stand-ins: the server reads none.
/// </summary>
public class EncryptionGroupHistoryTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private async Task<JsonElement> Get(string path, Keyed who)
    {
        using var r = await app.Call(HttpMethod.Get, path, cookie: who.Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    /// <summary>B and C are friends of A, who leads the group, and not of each other. Keys made for all three.</summary>
    private sealed record Team(Keyed A, Keyed B, Keyed C, Guid Chat)
    {
        public Guid[] People => [A.User.Id, B.User.Id, C.User.Id];
        public Guid[] Devices => [A.Device, B.Device, C.Device];
    }

    private async Task<Team> Group()
    {
        var a = await Make(app);
        var b = await Make(app);
        var c = await Make(app);
        await app.Befriend(a.User, b.User);
        await app.Befriend(a.User, c.User);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.User.GomId, c.User.GomId } }, a.Cookie);
        var t = new Team(a, b, c, (await AppFixture.Json(made)).GetProperty("id").GetGuid());
        await Is(a.Step(app, t.Chat, 1, t.Devices, people: t.People), HttpStatusCode.NoContent);
        foreach (var one in new[] { a, b, c }) await Publish(one);
        return t;
    }

    private Task Publish(Keyed who) =>
        Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, who.Cookie), HttpStatusCode.NoContent);

    private async Task Steps(Team t, int from, int to)
    {
        for (var n = from; n <= to; n++) await Is(t.A.Step(app, t.Chat, n, t.Devices, people: t.People), HttpStatusCode.NoContent);
    }

    private Task<HttpResponseMessage> Hand(Keyed from, Guid chat, Keyed to, byte fill, params int[] numbers) =>
        app.Call(HttpMethod.Post, $"/api/keys/handover/{chat}",
            new { to = to.User.Id, accountKey = B64(32, 1), keys = numbers.Select(number => new { number, @sealed = B64(80, fill), signature = B64(64, fill) }) }, from.Cookie);

    private Task Back(Keyed who, Guid chat, int number) => Is(app.Call(HttpMethod.Post, "/api/keys/content",
        new { accountKey = B64(32, 1), keys = new[] { new { conversation = chat, number, @sealed = B64(60, 3) } } }, who.Cookie), HttpStatusCode.NoContent);

    private async Task<int[][]> Lacks(Keyed reader, Guid chat, Keyed who) =>
        (await reader.ChatKeys(app, chat)).GetProperty("people").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == who.User.Id)
            .GetProperty("lacks").EnumerateArray().Select(range => range.EnumerateArray().Select(n => n.GetInt32()).ToArray()).ToArray();

    /// <summary>Who handed, and what, as the receiver is given it.</summary>
    private static (Guid From, int Number)[] Handed(JsonElement keys) =>
        keys.GetProperty("keys").EnumerateArray().Select(k => (k.GetProperty("from").GetGuid(), k.GetProperty("number").GetInt32())).ToArray();

    private async Task Add(Team t, Keyed who)
    {
        await app.Befriend(t.A.User, who.User);
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/members", new { gomId = who.User.GomId }, t.A.Cookie), HttpStatusCode.NoContent);
    }

    private Task<HttpResponseMessage> Leave(Team t, Keyed who) => app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/me", cookie: who.Cookie);

    [Fact]
    [Trait("Requirement", "E2E-86")]
    public async Task A_listed_member_hands_another_the_keys_they_lack_with_no_friendship_needed()
    {
        var t = await Group();
        await Steps(t, 2, 5);
        await Back(t.C, t.Chat, 3);
        Assert.Equal([[1, 2], [4, 5]], await Lacks(t.B, t.Chat, t.C));
        Assert.Empty(await Lacks(t.B, t.Chat, t.B));

        await Is(Hand(t.B, t.Chat, t.C, 8, 1, 2, 4), HttpStatusCode.NoContent);
        Assert.Equal([[5, 5]], await Lacks(t.B, t.Chat, t.C));
        Assert.Equal([(t.B.User.Id, 1), (t.B.User.Id, 2), (t.B.User.Id, 4)], Handed(await Get($"/api/keys/handover/{t.Chat}", t.C)));
        Assert.Empty(Handed(await Get($"/api/keys/handover/{t.Chat}", t.A)));
    }

    [Fact]
    [Trait("Requirement", "E2E-86")]
    public async Task What_one_member_handed_does_not_stop_anothers_and_the_receiver_is_given_both()
    {
        var t = await Group();
        await Is(Hand(t.B, t.Chat, t.C, 8, 1), HttpStatusCode.NoContent);
        Assert.Empty(await Lacks(t.B, t.Chat, t.C));
        Assert.Equal([[1, 1]], await Lacks(t.A, t.Chat, t.C));
        await Is(Hand(t.A, t.Chat, t.C, 9, 1), HttpStatusCode.NoContent);
        // The same device again changes nothing: a row is never written over.
        await Is(Hand(t.B, t.Chat, t.C, 5, 1), HttpStatusCode.NoContent);

        var given = (await Get($"/api/keys/handover/{t.Chat}", t.C)).GetProperty("keys").EnumerateArray()
            .ToDictionary(k => k.GetProperty("from").GetGuid(), k => k.GetProperty("sealed").GetString());
        Assert.Equal((B64(80, 9), B64(80, 8)), (given[t.A.User.Id], given[t.B.User.Id]));
    }

    [Fact]
    [Trait("Requirement", "E2E-86")]
    public async Task No_key_from_before_a_person_joined_is_taken_for_them()
    {
        var t = await Group();
        var d = await Make(app);
        await Publish(d);
        await Add(t, d);
        Guid[] people = [.. t.People, d.User.Id];
        await Is(t.A.Step(app, t.Chat, 2, t.Devices, people: people), HttpStatusCode.NoContent);
        await Is(t.A.Step(app, t.Chat, 3, t.Devices, people: people), HttpStatusCode.NoContent);

        Assert.Equal([[2, 3]], await Lacks(t.B, t.Chat, d));
        await Is(Hand(t.B, t.Chat, d, 8, 1), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Hand(t.B, t.Chat, d, 8, 4), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Hand(t.B, t.Chat, d, 8, 2, 3), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-86")]
    public async Task Someone_not_listed_neither_hands_keys_nor_is_handed_them_and_a_stranger_is_told_nothing()
    {
        var t = await Group();
        var d = await Make(app);
        await Publish(d);
        await Add(t, d);
        await Is(Hand(t.B, t.Chat, d, 8, 1), HttpStatusCode.Forbidden, "not_allowed");
        await Is(Hand(d, t.Chat, t.B, 8, 1), HttpStatusCode.Forbidden, "not_allowed");
        Assert.Empty(await Lacks(d, t.Chat, t.B));
        var stranger = await Make(app);
        await Is(Hand(stranger, t.Chat, t.B, 8, 1), HttpStatusCode.NotFound);
        await Is(Leave(t, t.C), HttpStatusCode.NoContent);
        await Is(Hand(t.B, t.Chat, t.C, 8, 1), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task Every_handed_key_is_given_page_by_page_with_none_lost_where_a_page_ends_between_two_of_one_number()
    {
        var t = await Group();
        // 499 numbers handed by one device, then two rows of the next: the page of 500 would end between them.
        await using (var db = app.Db.NewContext())
        {
            GroupHandover Row(int number, Guid device) => new() { UserId = t.C.User.Id, Generation = 1, ConversationId = t.Chat, Number = number, DeviceId = device, Sealed = new byte[80], Signature = new byte[64] };
            db.GroupHandovers.AddRange(Enumerable.Range(1, 499).Select(n => Row(n, t.A.Device)));
            db.GroupHandovers.AddRange(Row(500, t.A.Device), Row(500, t.B.Device), Row(501, t.A.Device));
            await db.SaveChangesAsync(Ct);
        }

        var got = new List<(Guid Device, int Number)>();
        var path = "/api/keys/handover";
        for (var pages = 0; pages < 5; pages++)
        {
            var page = await Get(path, t.C);
            got.AddRange(page.GetProperty("keys").EnumerateArray().Select(k => (k.GetProperty("device").GetGuid(), k.GetProperty("number").GetInt32())));
            if (!page.GetProperty("more").GetBoolean()) break;
            path = $"/api/keys/handover?after={t.Chat}&number={got[^1].Number}";
        }
        Assert.Equal(502, got.Distinct().Count());
        Assert.Equal(502, got.Count);
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task Replacing_leaves_out_no_key_only_a_groups_handover_holds_and_the_group_waits_for_a_step()
    {
        var t = await Group();
        await Is(Hand(t.A, t.Chat, t.B, 8, 1), HttpStatusCode.NoContent);
        object Body(object[] keys) => new
        {
            password = AppFixture.Password, newPassword = "a different long password", replaces = B64(32, 1), accountKey = B64(32, 5), wrappedKey = B64(60, 5),
            data = B64(40, 5), encryptionKey = B64(32, 5), encryptionCertificate = B64(64, 5),
            device = new { id = Guid.NewGuid(), publicKey = B64(32, 5), certificate = B64(64, 5), keyPackage = B64(200, 5) },
            keys, unreadable = Array.Empty<object>(), pins = new[] { new { about = t.C.User.Id, @sealed = B64(100, 8) } },
        };

        await Is(app.Call(HttpMethod.Post, "/api/keys/replace", Body([]), t.B.Cookie), HttpStatusCode.Conflict, "keys_behind");
        // The pin is about someone they know only from the group.
        await Is(app.Call(HttpMethod.Post, "/api/keys/replace", Body([new { conversation = t.Chat, number = 1, @sealed = B64(60, 6) }]), t.B.Cookie), HttpStatusCode.NoContent);
        Assert.True((await t.A.ChatKeys(app, t.Chat)).GetProperty("stale").GetBoolean());
    }

    /// <summary>A key handed at the same moment waits for the replacement, or the replacement for it: never one that slips past.</summary>
    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_group_key_handed_while_the_keys_are_being_replaced_is_not_left_behind()
    {
        var t = await Group();
        await using var handing = app.Db.NewContext();
        await using var tx = await handing.Database.BeginTransactionAsync(Ct);
        await Locks.Conversation(handing, t.Chat, Ct);
        handing.GroupHandovers.Add(new GroupHandover { UserId = t.B.User.Id, Generation = 1, ConversationId = t.Chat, Number = 1, DeviceId = t.A.Device, Sealed = new byte[80], Signature = new byte[64] });
        await handing.SaveChangesAsync(Ct);
        var replacing = app.Call(HttpMethod.Post, "/api/keys/replace", new
        {
            password = AppFixture.Password, newPassword = "a different long password", replaces = B64(32, 1), accountKey = B64(32, 5), wrappedKey = B64(60, 5),
            data = B64(40, 5), encryptionKey = B64(32, 5), encryptionCertificate = B64(64, 5),
            device = new { id = Guid.NewGuid(), publicKey = B64(32, 5), certificate = B64(64, 5), keyPackage = B64(200, 5) },
            keys = Array.Empty<object>(), unreadable = Array.Empty<object>(), pins = Array.Empty<object>(),
        }, t.B.Cookie);
        await Task.Delay(300, Ct);   // the replacement has arrived, and found the group busy
        await tx.CommitAsync(Ct);

        await Is(replacing, HttpStatusCode.Conflict, "keys_behind");
    }

    [Fact]
    [Trait("Requirement", "E2E-60")]
    public async Task A_pin_is_kept_about_someone_in_a_group_with_the_person_and_still_after_they_leave_it()
    {
        var t = await Group();
        Task<HttpResponseMessage> Keep(Keyed who, Keyed about) =>
            app.Call(HttpMethod.Put, $"/api/keys/pins/{about.User.Id}", new { accountKey = B64(32, 1), @sealed = B64(100, 8) }, who.Cookie);
        var stranger = await Make(app);
        await Is(Keep(t.B, stranger), HttpStatusCode.NotFound);
        await Is(Keep(t.B, t.C), HttpStatusCode.NoContent);
        await Is(Leave(t, t.C), HttpStatusCode.NoContent);
        await Is(Keep(t.B, t.C), HttpStatusCode.NoContent);
        // One not kept while they shared a chat is not taken afterwards.
        await Is(Keep(t.A, t.C), HttpStatusCode.NotFound);
    }

    private async Task<Guid> Say(Keyed who, Guid chat, int keyNumber)
    {
        using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new
        {
            clientId = Guid.NewGuid().ToString(), @sealed = new { keyNumber, ciphertext = B64(48, 3), signature = B64(64, 3) },
        }, who.Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private async Task<Dictionary<Guid, Guid[]>> Former(Keyed reader, Guid chat) =>
        (await Get($"/api/keys/chats/{chat}/former", reader)).GetProperty("former").EnumerateArray().ToDictionary(p => p.GetProperty("id").GetGuid(),
            p => p.GetProperty("devices").EnumerateArray().Select(d => d.GetProperty("id").GetGuid()).ToArray());

    [Fact]
    [Trait("Requirement", "E2E-36")]
    public async Task A_member_is_given_the_public_keys_of_those_who_left_whose_messages_or_reactions_they_can_see()
    {
        var t = await Group();
        var said = await Say(t.B, t.Chat, 1);
        await Is(app.Call(HttpMethod.Put, $"/api/conversations/{t.Chat}/messages/{said}/reaction",
            new { keyNumber = 1, @sealed = B64(44, 4), signature = B64(64, 4) }, t.C.Cookie), HttpStatusCode.NoContent);
        var d = await Make(app);
        await Add(t, d);
        Assert.Empty(await Former(t.A, t.Chat));
        await Is(Leave(t, t.B), HttpStatusCode.NoContent);
        await Is(Leave(t, t.C), HttpStatusCode.NoContent);

        var former = await Former(t.A, t.Chat);
        Assert.Equal(new[] { t.B.User.Id, t.C.User.Id }.Order(), former.Keys.Order());
        Assert.Equal((t.B.Device, t.C.Device), (Assert.Single(former[t.B.User.Id]), Assert.Single(former[t.C.User.Id])));
        var b = (await Get($"/api/keys/chats/{t.Chat}/former", t.A)).GetProperty("former").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == t.B.User.Id);
        Assert.Equal(B64(32, 1), b.GetProperty("accountKey").GetString());
        // Nothing to seal or add with.
        Assert.False(b.TryGetProperty("encryptionKey", out _));
        Assert.False(b.GetProperty("devices")[0].TryGetProperty("keyPackage", out _));
        // What was said before someone joined is not theirs, nor the keys to check it.
        Assert.Empty(await Former(d, t.Chat));
        // They are not listed among the members, and get nothing themselves.
        var people = (await t.A.ChatKeys(app, t.Chat)).GetProperty("people").EnumerateArray().Select(p => p.GetProperty("id").GetGuid());
        Assert.DoesNotContain(t.B.User.Id, people);
        await Is(app.Call(HttpMethod.Get, $"/api/keys/chats/{t.Chat}/former", cookie: t.B.Cookie), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_keeps_the_public_keys_that_signed_a_groups_handover_and_drops_what_was_handed_to_it()
    {
        var t = await Group();
        await Is(Hand(t.B, t.Chat, t.C, 8, 1), HttpStatusCode.NoContent);
        await Is(Hand(t.A, t.Chat, t.B, 8, 1), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, "/api/me", new { gomId = t.B.User.GomId, password = AppFixture.Password }, t.B.Cookie), HttpStatusCode.NoContent);

        await using var db = app.Db.NewContext();
        Assert.True(await db.Devices.AnyAsync(d => d.Id == t.B.Device, Ct));
        Assert.False(await db.GroupHandovers.AnyAsync(h => h.UserId == t.B.User.Id, Ct));
        Assert.Equal([(t.B.User.Id, 1)], Handed(await Get($"/api/keys/handover/{t.Chat}", t.C)));
    }

    [Fact]
    [Trait("Requirement", "E2E-92")]
    public async Task Key_steps_are_given_in_pages_of_at_most_4_MiB_of_commits_and_every_one_of_them()
    {
        var t = await Group();
        for (var n = 2; n <= 6; n++)
            await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/{n}",
                new { suite = 7, commit = B64(1 << 20, 3), groupInfo = B64(80, 3), devices = t.Devices, people = t.People }, t.A.Cookie), HttpStatusCode.NoContent);

        async Task<(int[] Numbers, bool More)> Read(int after)
        {
            var keys = await t.B.ChatKeys(app, t.Chat, after);
            return (keys.GetProperty("steps").EnumerateArray().Select(s => s.GetProperty("number").GetInt32()).ToArray(), keys.GetProperty("more").GetBoolean());
        }
        var first = await Read(0);
        Assert.Equal([1, 2, 3, 4, 5], first.Numbers);
        Assert.True(first.More);
        var rest = await Read(5);
        Assert.Equal([6], rest.Numbers);
        Assert.False(rest.More);
    }

    [Fact]
    [Trait("Requirement", "E2E-92")]
    public async Task A_welcome_is_deleted_83_days_after_its_step_and_the_step_stays()
    {
        var t = await Group();
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/2",
            new { suite = 7, commit = B64(50, 3), groupInfo = B64(80, 3), devices = t.Devices, people = t.People, welcome = B64(70, 9), added = new[] { t.B.Device } }, t.A.Cookie),
            HttpStatusCode.NoContent);
        var made = app.Clock.Now;

        async Task<JsonElement> After(int days)
        {
            await using var db = app.Db.NewContext();
            await WelcomeCleaner.RunOnce(db, made.AddDays(days), new EncryptionOptions().WelcomeDays, Ct);
            return await t.B.ChatKeys(app, t.Chat);
        }
        Assert.Equal(2, (await After(82)).GetProperty("welcome").GetProperty("number").GetInt32());
        var keys = await After(84);
        Assert.Equal(JsonValueKind.Null, keys.GetProperty("welcome").ValueKind);
        Assert.Equal(2, keys.GetProperty("steps").GetArrayLength());
    }

    [Fact]
    [Trait("Requirement", "E2E-36")]
    public async Task Only_the_devices_that_signed_something_still_to_be_seen_are_given_of_one_who_left()
    {
        var t = await Group();
        var second = await t.B.Another(app);
        await Say(t.B, t.Chat, 1);
        await Is(Leave(t, t.B), HttpStatusCode.NoContent);
        Assert.Equal(new[] { t.B.Device }, (await Former(t.A, t.Chat))[t.B.User.Id]);

        // Deleted for oneself, it is no longer there to check.
        await using (var db = app.Db.NewContext())
        {
            var upTo = await db.Conversations.Where(c => c.Id == t.Chat).Select(c => c.LastSeq).SingleAsync(Ct);
            await Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/clear", new { upTo }, t.A.Cookie), HttpStatusCode.NoContent);
        }
        Assert.Empty(await Former(t.A, t.Chat));
    }
}
