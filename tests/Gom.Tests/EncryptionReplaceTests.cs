using System.Net;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Tests.Keyed;

namespace Gom.Tests;

/// <summary>Replacing a person's keys for a lost or stolen device (docs/requirements.md, E2E-64 to E2E-67). The bytes are stand-ins.</summary>
public class EncryptionReplaceTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private const string NewPassword = "a different long password";
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private static object Row(Guid conversation, int number, byte fill = 6) => new { conversation, number, @sealed = B64(60, fill) };
    private static object Lost(Guid conversation, int number) => new { conversation, number };
    private static object Pin(Guid about, byte fill = 8) => new { about, @sealed = B64(100, fill) };

    /// <summary>The request as the page sends it; a second replacement would use other fills.</summary>
    private static object Body(Guid device, object[]? keys = null, object[]? unreadable = null, object[]? pins = null, byte replaces = 1, byte fill = 5,
        string password = AppFixture.Password, string newPassword = NewPassword, string? code = null, int accountKeyBytes = 32) => new
    {
        password, newPassword, code, replaces = B64(32, replaces), accountKey = B64(accountKeyBytes, fill), wrappedKey = B64(60, fill), data = B64(40, fill),
        encryptionKey = B64(32, fill), encryptionCertificate = B64(64, fill),
        device = new { id = device, publicKey = B64(32, fill), certificate = B64(64, fill), keyPackage = B64(200, fill) },
        keys = keys ?? [], unreadable = unreadable ?? [], pins = pins ?? [],
    };

    private Task<HttpResponseMessage> Replace(string cookie, object body) => app.Call(HttpMethod.Post, "/api/keys/replace", body, cookie);

    /// <summary>Replaces and gives back the cookie the answer set.</summary>
    private async Task<string> Replaced(Keyed who, object body)
    {
        using var r = await Replace(who.Cookie, body);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        return AppFixture.CookieValue(r)!;
    }

    private Task<HttpResponseMessage> Backup(Keyed who, Guid chat, int number = 1) =>
        app.Call(HttpMethod.Post, "/api/keys/content", new { accountKey = B64(32, 1), keys = new[] { new { conversation = chat, number, @sealed = B64(60, 3) } } }, who.Cookie);

    private async Task<JsonElement> Get(string path, string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task<(string? Account, int Version, string Password)> Held(User user)
    {
        await using var db = app.Db.NewContext();
        var account = await db.AccountKeys.Where(k => k.UserId == user.Id).Select(k => k.PublicKey).SingleOrDefaultAsync(Ct);
        var version = await db.KeyBackups.Where(b => b.UserId == user.Id).Select(b => b.Version).SingleOrDefaultAsync(Ct);
        return (account is null ? null : Convert.ToBase64String(account), version, await db.Users.Where(u => u.Id == user.Id).Select(u => u.PasswordHash).SingleAsync(Ct));
    }

    private async Task<HttpStatusCode> SignsIn(string gomId, string password)
    {
        using var r = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password });
        return r.StatusCode;
    }

    /// <summary>A chat with keys, one content key of it in Alice's backup.</summary>
    private async Task<(Keyed A, Keyed B, Guid Chat)> Backed()
    {
        var (a, b, chat) = await Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(Backup(a, chat), HttpStatusCode.NoContent);
        return (a, b, chat);
    }

    [Fact]
    [Trait("Requirement", "E2E-65")]
    public async Task Replacing_gives_the_person_new_keys_a_new_device_and_the_history_sealed_again()
    {
        var (a, b, chat) = await Backed();
        var device = Guid.NewGuid();
        var cookie = await Replaced(a, Body(device, keys: [Row(chat, 1)], pins: [Pin(b.User.Id)]));

        var mine = await Get($"/api/keys?device={device}", cookie);
        Assert.Equal((B64(32, 5), B64(60, 5), "known"),
            (mine.GetProperty("accountKey").GetString(), mine.GetProperty("backup").GetProperty("wrappedKey").GetString(), mine.GetProperty("device").GetString()));
        var row = Assert.Single((await Get($"/api/keys/content/{chat}", cookie)).GetProperty("keys").EnumerateArray());
        Assert.Equal(B64(60, 6), row.GetProperty("sealed").GetString());
        Assert.Equal(B64(100, 8), Assert.Single((await Get("/api/keys/pins", cookie)).GetProperty("pins").EnumerateArray()).GetProperty("sealed").GetString());
        // The friend sees the new keys, what to seal to, and a device that can be added at once.
        var seen = (await b.ChatKeys(app, chat)).GetProperty("people").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == a.User.Id);
        Assert.Equal((B64(32, 5), B64(32, 5)), (seen.GetProperty("accountKey").GetString(), seen.GetProperty("encryptionKey").GetString()));
        Assert.Equal(B64(32, 1), Assert.Single(seen.GetProperty("retiredKeys").EnumerateArray()).GetProperty("publicKey").GetString());
        var added = seen.GetProperty("devices").EnumerateArray().Single(d => d.GetProperty("id").GetGuid() == device);
        Assert.Equal((true, B64(200, 5)), (added.GetProperty("live").GetBoolean(), added.GetProperty("keyPackage").GetString()));
    }

    [Fact]
    [Trait("Requirement", "E2E-65")]
    public async Task The_same_request_again_is_taken_as_done_and_changes_nothing()
    {
        var (a, _, chat) = await Backed();
        var body = Body(Guid.NewGuid(), keys: [Row(chat, 1)]);
        var cookie = await Replaced(a, body);
        var after = await Held(a.User);

        await Is(Replace(cookie, body), HttpStatusCode.NoContent);
        Assert.Equal(after, await Held(a.User));
    }

    [Fact]
    [Trait("Requirement", "E2E-65")]
    public async Task One_that_names_keys_no_longer_the_persons_is_refused_and_changes_nothing()
    {
        var (a, _, chat) = await Backed();
        var before = await Held(a.User);
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], replaces: 2)), HttpStatusCode.Conflict, "keys_changed");
        Assert.Equal(before, await Held(a.User));
        var (_, without) = await app.Member();
        await Is(Replace(without, Body(Guid.NewGuid())), HttpStatusCode.Conflict, "keys_changed");
    }

    [Fact]
    [Trait("Requirement", "E2E-65")]
    public async Task One_that_is_malformed_names_a_strangers_chat_or_a_device_that_exists_is_refused_whole()
    {
        var (a, b, chat) = await Backed();
        var (_, _, theirs) = await Pair(app);
        var stranger = await Make(app);
        var before = await Held(a.User);
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], accountKeyBytes: 31)), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1), Row(chat, 1, 7)])), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1), Row(theirs, 1)])), HttpStatusCode.NotFound);
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], pins: [Pin(stranger.User.Id)])), HttpStatusCode.NotFound);
        await Is(Replace(a.Cookie, Body(b.Device, keys: [Row(chat, 1)])), HttpStatusCode.NotFound);
        Assert.Equal(before, await Held(a.User));
    }

    [Fact]
    [Trait("Requirement", "E2E-66")]
    public async Task Replacing_changes_the_password_and_this_session_goes_on_under_a_new_cookie()
    {
        var (a, _, chat) = await Backed();
        var cookie = await Replaced(a, Body(Guid.NewGuid(), keys: [Row(chat, 1)]));

        await Is(app.Call(HttpMethod.Get, "/api/me", cookie: cookie), HttpStatusCode.OK);
        await Is(app.Call(HttpMethod.Get, "/api/me", cookie: a.Cookie), HttpStatusCode.Unauthorized);
        Assert.Equal(HttpStatusCode.Unauthorized, await SignsIn(a.User.GomId, AppFixture.Password));
        Assert.Equal(HttpStatusCode.OK, await SignsIn(a.User.GomId, NewPassword));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task Replacing_makes_the_account_forget_the_other_browsers_it_knew()
    {
        var (a, _, chat) = await Backed();
        await using var db = app.Db.NewContext();
        Assert.True(await db.KnownDevices.AnyAsync(d => d.UserId == a.User.Id, Ct));

        // This request carries no known-browser cookie of its own, so none stays.
        await Replaced(a, Body(Guid.NewGuid(), keys: [Row(chat, 1)]));
        Assert.False(await db.KnownDevices.AnyAsync(d => d.UserId == a.User.Id, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-66")]
    public async Task Every_other_session_is_told_it_was_ended_by_the_person_and_their_devices_are_removed()
    {
        var (a, _, chat) = await Backed();
        var other = await a.Another(app);
        // A session a password change had ended already: a lost device there is still to be told to wipe.
        var older = await a.Another(app);
        await using (var db = app.Db.NewContext())
        {
            var session = await db.Devices.Where(d => d.Id == older.Device).Select(d => d.SessionId).SingleAsync(Ct);
            await db.Sessions.Where(s => s.Id == session).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, app.Clock.Now), Ct);
        }

        await Replaced(a, Body(Guid.NewGuid(), keys: [Row(chat, 1)]));

        foreach (var gone in new[] { other, older })
        {
            await Is(app.Call(HttpMethod.Get, "/api/me", cookie: gone.Cookie), HttpStatusCode.Unauthorized, "ended_by_you");
            await using var db = app.Db.NewContext();
            Assert.NotNull((await db.Devices.SingleAsync(d => d.Id == gone.Device, Ct)).RemovedAt);
        }
        await using var after = app.Db.NewContext();
        // This browser's old device is replaced, not removed: it is not told to wipe what the new one holds.
        var replaced = await after.Devices.SingleAsync(d => d.Id == a.Device, Ct);
        Assert.Equal((null, true), (replaced.RemovedAt, replaced.RetiredAt is not null));
    }

    [Fact]
    [Trait("Requirement", "E2E-64")]
    public async Task A_wrong_password_or_a_new_one_the_rules_refuse_replaces_nothing()
    {
        var (a, _, chat) = await Backed();
        var before = await Held(a.User);
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], password: "not my password at all")), HttpStatusCode.BadRequest, "wrong_password");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], newPassword: "short")), HttpStatusCode.BadRequest, "password_too_short");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], newPassword: "")), HttpStatusCode.BadRequest, "missing_fields");
        Assert.Equal(before, await Held(a.User));
    }

    [Fact]
    [Trait("Requirement", "E2E-64")]
    public async Task With_two_step_on_it_takes_a_code_and_a_refusal_does_not_use_the_code_up()
    {
        var (a, _, chat) = await Backed();
        var key = await app.TurnOnTwoStep(a.User);
        var code = Totp.Code(key, Totp.StepAt(app.Clock.Now));
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)])), HttpStatusCode.BadRequest, "code_required");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], code: Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5))), HttpStatusCode.BadRequest, "invalid_code");
        // Refused for something else: the same code is still good.
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), code: code)), HttpStatusCode.Conflict, "keys_behind");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], code: code)), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-64")]
    public async Task With_the_backup_code_the_answer_gives_the_next_one()
    {
        var (a, _, chat) = await Backed();
        await app.TurnOnTwoStep(a.User);
        var backup = BackupCode.New();
        await using (var db = app.Db.NewContext())
            await db.Users.Where(u => u.Id == a.User.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepBackupHash, BackupCode.Hash(backup)), Ct);

        using var r = await Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)], code: backup));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var next = (await AppFixture.Json(r)).GetProperty("backupCode").GetString();
        Assert.NotEqual(backup, next);
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task Leaving_out_a_key_the_backup_holds_is_refused_unless_it_is_said_to_be_unreadable()
    {
        var (a, _, chat) = await Backed();
        var before = await Held(a.User);
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 2)])), HttpStatusCode.Conflict, "keys_behind");
        Assert.Equal(before, await Held(a.User));

        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), unreadable: [Lost(chat, 1)])), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task Leaving_out_a_key_only_a_handover_holds_is_refused()
    {
        var (a, b, chat) = await Backed();
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, a.Cookie), HttpStatusCode.NoContent);
        await Is(a.Step(app, chat, 2, [a.Device, b.Device], 2), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, $"/api/keys/handover/{chat}",
            new { to = a.User.Id, accountKey = B64(32, 1), keys = new[] { new { number = 2, @sealed = B64(80, 8), signature = B64(64, 9) } } }, b.Cookie), HttpStatusCode.NoContent);

        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)])), HttpStatusCode.Conflict, "keys_behind");
        await Is(Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1), Row(chat, 2)])), HttpStatusCode.NoContent);
    }

    /// <summary>A key handed at the same moment waits for the replacement, or the replacement for it: never one that slips past.</summary>
    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_key_handed_over_while_the_keys_are_being_replaced_is_not_left_behind()
    {
        var (a, b, chat) = await Backed();
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, a.Cookie), HttpStatusCode.NoContent);
        await Is(a.Step(app, chat, 2, [a.Device, b.Device], 2), HttpStatusCode.NoContent);

        // A handover under way: it holds the chat, has written its row and not committed.
        await using var handing = app.Db.NewContext();
        await using var tx = await handing.Database.BeginTransactionAsync(Ct);
        await Gom.Web.Data.Locks.Conversation(handing, chat, Ct);
        handing.KeyHandovers.Add(new KeyHandover { UserId = a.User.Id, Generation = 1, ConversationId = chat, Number = 2, DeviceId = b.Device, Sealed = new byte[80], Signature = new byte[64] });
        await handing.SaveChangesAsync(Ct);
        var replacing = Replace(a.Cookie, Body(Guid.NewGuid(), keys: [Row(chat, 1)]));
        await Task.Delay(300, Ct);   // the replacement has arrived, and found the chat busy
        await tx.CommitAsync(Ct);

        await Is(replacing, HttpStatusCode.Conflict, "keys_behind");
    }

    /// <summary>The other way round: a key handed while a replacement holds the chat is answered for the keys as they are after it.</summary>
    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_handover_waits_for_a_replacement_under_way()
    {
        var (a, b, chat) = await Backed();
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, a.Cookie), HttpStatusCode.NoContent);

        await using var replacing = app.Db.NewContext();
        await using var tx = await replacing.Database.BeginTransactionAsync(Ct);
        await Gom.Web.Data.Locks.Conversation(replacing, chat, Ct);
        await replacing.AccountKeys.Where(k => k.UserId == a.User.Id).ExecuteUpdateAsync(s => s.SetProperty(k => k.PublicKey, Enumerable.Repeat((byte)5, 32).ToArray()), Ct);
        var handing = app.Call(HttpMethod.Post, $"/api/keys/handover/{chat}",
            new { to = a.User.Id, accountKey = B64(32, 1), keys = new[] { new { number = 1, @sealed = B64(80, 8), signature = B64(64, 9) } } }, b.Cookie);
        await Task.Delay(300, Ct);   // the handover has arrived, and found the chat busy
        await tx.CommitAsync(Ct);

        await Is(handing, HttpStatusCode.Conflict, "keys_changed");
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task The_old_rows_stay_stored_and_are_given_out_no_more()
    {
        var (a, _, chat) = await Backed();
        var cookie = await Replaced(a, Body(Guid.NewGuid(), unreadable: [Lost(chat, 1)]));

        Assert.Empty((await Get("/api/keys/content", cookie)).GetProperty("keys").EnumerateArray());
        await using var db = app.Db.NewContext();
        Assert.Equal(1, await db.ContentKeys.CountAsync(k => k.UserId == a.User.Id && k.Generation == 1, Ct));
    }

    private static (Guid, int)[] Rows(JsonElement page) =>
        page.GetProperty("keys").EnumerateArray().Select(k => (k.GetProperty("conversation").GetGuid(), k.GetProperty("number").GetInt32())).ToArray();

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_person_is_given_every_key_of_theirs_across_chats_page_by_page()
    {
        var (a, b, chat) = await Pair(app);
        var c = await Make(app);
        await app.Befriend(a.User, c.User);
        var second = await app.OpenChat(a.Cookie, c.User.GomId);
        // More than one page of them: a page is 500.
        var all = new[] { chat, second }.SelectMany(conversation => Enumerable.Range(1, 500).Select(number => (conversation, number))).ToList();
        await using (var db = app.Db.NewContext())
        {
            db.ContentKeys.AddRange(all.Select(k => new ContentKey { UserId = a.User.Id, Generation = 1, ConversationId = k.conversation, Number = k.number, Sealed = new byte[60] }));
            await db.SaveChangesAsync(Ct);
        }

        var got = new List<(Guid, int)>();
        var path = "/api/keys/content";
        for (var pages = 0; pages < 10; pages++)
        {
            var page = await Get(path, a.Cookie);
            got.AddRange(Rows(page));
            if (!page.GetProperty("more").GetBoolean()) break;
            var (last, number) = got[^1];
            path = $"/api/keys/content?after={last}&number={number}";
        }
        Assert.Equal(all.Count, got.Count);
        Assert.Equal(all.Select(k => (k.conversation, k.number)).ToHashSet(), got.ToHashSet());
        Assert.Empty(Rows(await Get("/api/keys/content", b.Cookie)));
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_person_is_given_everything_handed_to_them_across_chats()
    {
        var (a, b, chat) = await Backed();
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, a.Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, $"/api/keys/handover/{chat}",
            new { to = a.User.Id, accountKey = B64(32, 1), keys = new[] { new { number = 1, @sealed = B64(80, 8), signature = B64(64, 9) } } }, b.Cookie), HttpStatusCode.NoContent);

        var page = await Get("/api/keys/handover", a.Cookie);
        var row = Assert.Single(page.GetProperty("keys").EnumerateArray());
        Assert.Equal((chat, 1, b.User.Id, b.Device, false),
            (row.GetProperty("conversation").GetGuid(), row.GetProperty("number").GetInt32(), row.GetProperty("from").GetGuid(), row.GetProperty("device").GetGuid(), page.GetProperty("more").GetBoolean()));
        Assert.Empty(Rows(await Get("/api/keys/handover", b.Cookie)));
    }

    // no requirement: exactly one page is not said to have another
    [Fact]
    public async Task Exactly_500_content_keys_are_one_page_with_no_more()
    {
        var (a, _, chat) = await Pair(app);
        await using (var db = app.Db.NewContext())
        {
            db.ContentKeys.AddRange(Enumerable.Range(1, 500).Select(number => new ContentKey { UserId = a.User.Id, Generation = 1, ConversationId = chat, Number = number, Sealed = new byte[60] }));
            await db.SaveChangesAsync(Ct);
        }
        var page = await Get("/api/keys/content", a.Cookie);
        Assert.Equal((500, false), (page.GetProperty("keys").GetArrayLength(), page.GetProperty("more").GetBoolean()));
    }

    [Fact]
    [Trait("Requirement", "E2E-67")]
    public async Task A_key_handed_in_a_group_since_left_is_still_sealed_again()
    {
        var a = await Make(app);
        var b = await Make(app);
        await app.Befriend(b.User, a.User);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { a.User.GomId } }, b.Cookie);
        var group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        await Is(b.Step(app, group, 1, [b.Device, a.Device], people: [b.User.Id, a.User.Id]), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, a.Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, $"/api/keys/handover/{group}",
            new { to = a.User.Id, accountKey = B64(32, 1), keys = new[] { new { number = 1, @sealed = B64(80, 8), signature = B64(64, 9) } } }, b.Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{group}/members/me", cookie: a.Cookie), HttpStatusCode.NoContent);

        await Replaced(a, Body(Guid.NewGuid(), keys: [Row(group, 1)]));
    }
}
