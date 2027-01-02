using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Gom.Tests;

/// <summary>The app with encryption switched on.</summary>
public sealed class EncryptionAppFixture : AppFixture
{
    protected override void Settings(IWebHostBuilder b)
    {
        b.UseSetting("Encryption:Enabled", "true");
        b.UseSetting("Push:PublicKey", PushFixture.Keys.Public);
        b.UseSetting("Push:PrivateKey", PushFixture.Keys.Private);
        b.UseSetting("Push:Subject", PushFixture.Subject);
    }
}

/// <summary>Encryption's keys (docs/requirements.md, E2E), switched off as it is by default.</summary>
public class EncryptionOffSpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "E2E-12")]
    public async Task With_encryption_off_a_key_address_is_not_there_and_the_page_is_told()
    {
        var (_, cookie) = await app.Member();
        using (var keys = await app.Call(HttpMethod.Get, "/api/keys", cookie: cookie)) Assert.Equal(HttpStatusCode.NotFound, keys.StatusCode);
        using var page = await app.Call(HttpMethod.Get, "/", cookie: cookie);
        Assert.Contains("&quot;encryption&quot;:false", await page.Content.ReadAsStringAsync(Ct));
    }
}

/// <summary>The same, switched on.</summary>
public class EncryptionSpecTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "E2E-12")]
    public async Task With_encryption_on_the_page_is_told()
    {
        var (_, cookie) = await app.Member();
        using var page = await app.Call(HttpMethod.Get, "/", cookie: cookie);
        Assert.Contains("&quot;encryption&quot;:true", await page.Content.ReadAsStringAsync(Ct));
    }

    private static string B64(int length, byte fill) => Convert.ToBase64String(Enumerable.Repeat(fill, length).ToArray());
    private static object DeviceBody(Guid id, byte fill = 2) => new { id, publicKey = B64(32, fill), certificate = B64(64, fill) };
    /// <summary>A first setup, the bytes all <paramref name="fill"/> so two setups can be told apart.</summary>
    private static object Setup(Guid device, byte fill = 1) =>
        new { accountKey = B64(32, fill), wrappedKey = B64(60, fill), data = B64(40, fill), device = DeviceBody(device, fill) };

    /// <summary>A start-over that replaces the account key of fill <paramref name="replaces"/> with one of fill <paramref name="fill"/>.</summary>
    private static object Over(string password, Guid device, byte fill = 5, byte replaces = 1) =>
        new { password, replaces = B64(32, replaces), accountKey = B64(32, fill), wrappedKey = B64(60, fill), data = B64(40, fill), device = DeviceBody(device, fill) };

    private async Task<JsonElement> Keys(string cookie, Guid device)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys?device={device}", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task Expect(HttpStatusCode status, string? error, HttpMethod method, string path, object body, string cookie)
    {
        using var r = await app.Call(method, path, body, cookie);
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    /// <summary>A member who has set up, on one device.</summary>
    private async Task<(User User, string Cookie, Guid Device)> Ready()
    {
        var (user, cookie) = await app.Member();
        var device = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(device), cookie);
        return (user, cookie, device);
    }

    [Fact]
    [Trait("Requirement", "E2E-14")]
    public async Task A_second_device_is_given_the_backup_as_it_was_stored_and_may_join()
    {
        var (user, _, first) = await Ready();
        var cookie = await app.SignIn(user.GomId);
        var second = Guid.NewGuid();
        var keys = await Keys(cookie, second);
        Assert.Equal("unknown", keys.GetProperty("device").GetString());
        Assert.Equal(B64(32, 1), keys.GetProperty("accountKey").GetString());
        Assert.Equal(B64(60, 1), keys.GetProperty("backup").GetProperty("wrappedKey").GetString());
        Assert.Equal(B64(40, 1), keys.GetProperty("backup").GetProperty("data").GetString());
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{second}", Again(3), cookie);
        Assert.Equal("known", (await Keys(cookie, second)).GetProperty("device").GetString());
        Assert.Equal("unbound", (await Keys(cookie, first)).GetProperty("device").GetString());   // the other session's
    }

    [Fact]
    [Trait("Requirement", "E2E-14")]
    public async Task A_second_setup_is_refused_and_the_first_keys_stay()
    {
        var (_, cookie, device) = await Ready();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(device), cookie);   // the same again: an answer lost on the way
        await Expect(HttpStatusCode.Conflict, "keys_exist", HttpMethod.Put, "/api/keys", Setup(Guid.NewGuid(), 7), cookie);
        Assert.Equal(B64(32, 1), (await Keys(cookie, device)).GetProperty("accountKey").GetString());
    }

    // no requirement: a device may only be bound to a person who has keys
    [Fact]
    public async Task A_device_cannot_be_added_before_the_keys_are_set_up()
    {
        var (_, cookie) = await app.Member();
        await Expect(HttpStatusCode.Conflict, "no_keys", HttpMethod.Put, $"/api/keys/devices/{Guid.NewGuid()}", Again(), cookie);
    }

    // no requirement: ownership check
    [Fact]
    public async Task Another_persons_device_is_neither_seen_nor_taken()
    {
        var (_, _, theirs) = await Ready();
        var (_, mine, _) = await Ready();
        Assert.Equal("unknown", (await Keys(mine, theirs)).GetProperty("device").GetString());
        await Expect(HttpStatusCode.NotFound, null, HttpMethod.Put, $"/api/keys/devices/{theirs}", Again(9), mine);
        await using var db = app.Db.NewContext();
        Assert.Equal(1, (await db.Devices.SingleAsync(d => d.Id == theirs, Ct)).PublicKey[0]);
    }

    [Fact]
    [Trait("Requirement", "E2E-16")]
    public async Task Starting_over_with_the_password_replaces_the_keys_and_forgets_the_devices()
    {
        var (_, cookie, old) = await Ready();
        var fresh = Guid.NewGuid();
        object Body(string password) => Over(password, fresh);
        await Expect(HttpStatusCode.BadRequest, "wrong_password", HttpMethod.Post, "/api/keys/reset", Body("not the password"), cookie);
        Assert.Equal(B64(32, 1), (await Keys(cookie, old)).GetProperty("accountKey").GetString());

        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Body(AppFixture.Password), cookie);
        var keys = await Keys(cookie, old);
        Assert.Equal(B64(32, 5), keys.GetProperty("accountKey").GetString());
        Assert.Equal(B64(60, 5), keys.GetProperty("backup").GetProperty("wrappedKey").GetString());
        Assert.Equal("unknown", keys.GetProperty("device").GetString());
        Assert.Equal("known", (await Keys(cookie, fresh)).GetProperty("device").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-17")]
    public async Task A_new_recovery_key_needs_the_password_and_the_version_it_replaces()
    {
        var (_, cookie, device) = await Ready();
        object Body(string password, int version, byte fill = 6, byte account = 1) => new { password, accountKey = B64(32, account), wrappedKey = B64(60, fill), data = B64(40, fill), version };
        await Expect(HttpStatusCode.BadRequest, "wrong_password", HttpMethod.Put, "/api/keys/backup", Body("not the password", 1), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 1), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 1), cookie);   // the same again: an answer lost on the way
        await Expect(HttpStatusCode.Conflict, "backup_changed", HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 1, 8), cookie);
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 2, 8, 9), cookie);
        var backup = (await Keys(cookie, device)).GetProperty("backup");
        Assert.Equal(B64(60, 6), backup.GetProperty("wrappedKey").GetString());
        Assert.Equal(2, backup.GetProperty("version").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-18")]
    public async Task A_setup_that_carries_anything_the_server_does_not_keep_is_refused()
    {
        var (_, cookie) = await app.Member();
        var device = Guid.NewGuid();
        var body = new { accountKey = B64(32, 1), wrappedKey = B64(60, 1), data = B64(40, 1), device = DeviceBody(device), recoveryKey = "0000-0000" };
        await Expect(HttpStatusCode.BadRequest, null, HttpMethod.Put, "/api/keys", body, cookie);
        Assert.Equal("unknown", (await Keys(cookie, device)).GetProperty("device").GetString());
    }

    // no requirement: sizes and base64 are checked before anything is kept
    [Fact]
    public async Task Keys_of_the_wrong_size_are_refused()
    {
        var (_, cookie) = await app.Member();
        foreach (var accountKey in new[] { B64(31, 1), "not base64!" })
            await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Put, "/api/keys",
                new { accountKey, wrappedKey = B64(60, 1), data = B64(40, 1), device = DeviceBody(Guid.NewGuid()) }, cookie);
    }

    private static object Again(byte fill = 4) => new { accountKey = B64(32, 1), publicKey = B64(32, fill), certificate = B64(64, fill) };

    private async Task<Guid> SessionOfThis(string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/sessions", cookie: cookie);
        return (await AppFixture.Json(r)).EnumerateArray().Single(x => x.GetProperty("current").GetBoolean()).GetProperty("id").GetGuid();
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task Signing_out_removes_this_device()
    {
        var (user, cookie, device) = await Ready();
        using (var r = await app.Call(HttpMethod.Delete, "/api/session", cookie: cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var again = await app.SignIn(user.GomId);
        Assert.Equal("removed", (await Keys(again, device)).GetProperty("device").GetString());
        await Expect(HttpStatusCode.Conflict, "device_removed", HttpMethod.Put, $"/api/keys/devices/{device}", Again(), again);
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task Ending_another_session_removes_its_device_and_no_other()
    {
        var (user, cookie, mine) = await Ready();
        var other = await app.SignIn(user.GomId);
        var theirs = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{theirs}", Again(), other);
        using (var r = await app.Call(HttpMethod.Delete, $"/api/sessions/{await SessionOfThis(other)}", new { password = AppFixture.Password }, cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("removed", (await Keys(cookie, theirs)).GetProperty("device").GetString());
        Assert.Equal("known", (await Keys(cookie, mine)).GetProperty("device").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task A_password_change_leaves_the_other_devices_usable()
    {
        var (user, cookie, _) = await Ready();
        var other = await app.SignIn(user.GomId);
        var theirs = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{theirs}", Again(), other);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = "another long password" }, cookie);
        var again = await app.SignIn(user.GomId, "another long password");
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{theirs}", Again(), again);
    }

    [Theory]
    [Trait("Requirement", "E2E-15")]
    [InlineData("run out")]
    [InlineData("reset")]
    [InlineData("lock")]
    public async Task A_session_that_runs_out_a_reset_or_a_lock_leaves_the_device_usable(string how)
    {
        var (user, _, device) = await Ready();
        var password = AppFixture.Password;
        if (how == "run out")
        {
            // Its time is put in the past rather than the clock moved on, which would run out the owner of every other test too.
            await using var db = app.Db.NewContext();
            await db.Sessions.Where(s => s.UserId == user.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.ExpiresAt, app.Clock.Now), Ct);
        }
        var (_, owner) = await app.Owner();
        if (how == "reset")
        {
            using var link = await app.Call(HttpMethod.Post, $"/api/users/{user.GomId}/reset-link", cookie: owner);
            var token = (await AppFixture.Json(link)).GetProperty("token").GetString();
            password = "another long password";
            await Expect(HttpStatusCode.OK, null, HttpMethod.Post, $"/api/reset#{token}", new { password }, null!);
        }
        if (how == "lock")
        {
            await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, $"/api/users/{user.GomId}/disable", null!, owner);
            await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, $"/api/users/{user.GomId}/enable", null!, owner);
        }

        var again = await app.SignIn(user.GomId, password);

        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{device}", Again(), again);
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_removes_its_keys_and_devices_and_backup()
    {
        var (user, cookie, _) = await Ready();
        var (other, _, _) = await Ready();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Delete, "/api/me", new { gomId = user.GomId, password = AppFixture.Password }, cookie);
        await using var db = app.Db.NewContext();
        Assert.False(await db.AccountKeys.AnyAsync(k => k.UserId == user.Id, Ct));
        Assert.False(await db.Devices.AnyAsync(d => d.UserId == user.Id, Ct));
        Assert.False(await db.KeyBackups.AnyAsync(b => b.UserId == user.Id, Ct));
        Assert.True(await db.KeyBackups.AnyAsync(b => b.UserId == other.Id, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-16")]
    public async Task Starting_over_from_keys_already_replaced_is_refused_and_the_newer_ones_stay()
    {
        var (_, cookie, _) = await Ready();
        var first = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(AppFixture.Password, first), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(AppFixture.Password, first), cookie);   // the same again: an answer lost on the way
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Post, "/api/keys/reset", Over(AppFixture.Password, Guid.NewGuid(), 7), cookie);
        Assert.Equal(B64(32, 5), (await Keys(cookie, first)).GetProperty("accountKey").GetString());
    }

    private sealed record Card(Guid Id, string Kind, string Device);

    private async Task<List<Card>> Cards(string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/me/notices", cookie: cookie);
        return (await AppFixture.Json(r)).EnumerateArray().Select(n => new Card(n.GetProperty("id").GetGuid(), n.GetProperty("kind").GetString()!, n.GetProperty("device").GetString()!))
            .Where(n => n.Kind != "sign_in").ToList();
    }

    private async Task<string> Later(User user)
    {
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        return await app.SignIn(user.GomId, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36");
    }

    [Fact]
    [Trait("Requirement", "E2E-27")]
    public async Task A_new_encryption_device_is_told_to_the_devices_signed_in_before_it_only()
    {
        var (user, older) = await app.Member();
        var cookie = await Later(user);
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(Guid.NewGuid()), cookie);

        var card = Assert.Single(await Cards(older));
        Assert.Equal(("encryption_device", "Chrome on Android"), (card.Kind, card.Device));
        Assert.Empty(await Cards(cookie));
        var after = await Later(user);
        Assert.Empty(await Cards(after));
        await Expect(HttpStatusCode.NotFound, null, HttpMethod.Post, $"/api/me/notices/{card.Id}/ok", new { }, after);

        var second = Guid.NewGuid();
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{second}", Again(), after);
        Assert.Equal(2, (await Cards(older)).Count);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{second}", Again(), after);   // the same device again is not news
        Assert.Equal(2, (await Cards(older)).Count);
    }

    [Fact]
    [Trait("Requirement", "E2E-27")]
    public async Task A_start_over_and_a_new_recovery_key_are_each_told_once()
    {
        var (user, older) = await app.Member();
        var cookie = await Later(user);
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        var device = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(device), cookie);
        object Backup() => new { password = AppFixture.Password, accountKey = B64(32, 1), wrappedKey = B64(60, 6), data = B64(40, 6), version = 1 };
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys/backup", Backup(), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys/backup", Backup(), cookie);
        var fresh = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(AppFixture.Password, fresh), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(AppFixture.Password, fresh), cookie);

        var cards = await Cards(older);
        Assert.Equal(["encryption_device", "keys_replaced", "recovery_key_changed"], cards.Select(c => c.Kind).Order());

        // Whoever did it must not answer for the person by signing in once more.
        var after = await Later(user);
        Assert.Empty(await Cards(after));
        foreach (var card in cards) await Expect(HttpStatusCode.NotFound, null, HttpMethod.Post, $"/api/me/notices/{card.Id}/ok", new { }, after);
    }

    [Fact]
    [Trait("Requirement", "E2E-27")]
    public async Task A_new_encryption_device_is_notified_to_a_browser_signed_in_before_it()
    {
        var (user, older) = await app.Member();
        using var browser = new FakeBrowser();
        using (var r = await app.Call(HttpMethod.Put, "/api/push", browser.Subscription(), older)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var cookie = await Later(user);
        var already = 1;   // the new sign-in's own notification
        await app.Push.Next(browser.Endpoint);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(Guid.NewGuid()), cookie);

        var note = browser.Read((await app.Push.Next(browser.Endpoint, already)).Body);
        Assert.Equal("Thiết bị vừa nhận khóa mã hóa: Chrome on Android", note.GetProperty("body").GetString());
    }

    private static object Sealed(byte fill = 9) => new { @sealed = B64(112, fill) };

    /// <summary>Someone with keys on one device and a second session asking for them.</summary>
    private async Task<(User User, string Holder, string Asker, Guid Link)> Asking()
    {
        var (user, holder, _) = await Ready();
        var asker = await app.SignIn(user.GomId);
        using var r = await app.Call(HttpMethod.Post, "/api/keys/link", cookie: asker);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var opened = await AppFixture.Json(r);
        Assert.Equal(120, opened.GetProperty("seconds").GetInt32());
        return (user, holder, asker, opened.GetProperty("id").GetGuid());
    }

    private async Task<string?> Taken(string cookie, Guid link)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/link/{link}", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("sealed").GetString();
    }

    private Task Gone(HttpMethod method, string path, string cookie, object? body = null) => Expect(HttpStatusCode.NotFound, "link_gone", method, path, body!, cookie);

    [Fact]
    [Trait("Requirement", "E2E-20")]
    public async Task A_linking_request_takes_one_answer_and_hands_it_out_once_to_the_session_that_asked()
    {
        var (_, holder, asker, link) = await Asking();
        Assert.Null(await Taken(asker, link));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/link/{link}", Sealed(), holder);
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}", holder, Sealed(8));
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", holder);   // not the one that showed the code
        Assert.Equal(B64(112, 9), await Taken(asker, link));
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", asker);
    }

    [Fact]
    [Trait("Requirement", "E2E-20")]
    public async Task A_linking_request_runs_out_after_2_minutes()
    {
        var (_, holder, asker, link) = await Asking();
        app.Clock.Advance(TimeSpan.FromSeconds(119));
        Assert.Null(await Taken(asker, link));
        app.Clock.Advance(TimeSpan.FromSeconds(1));
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}", holder, Sealed());
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", asker);
    }

    [Fact]
    [Trait("Requirement", "E2E-20")]
    public async Task Another_person_can_neither_see_nor_answer_a_linking_request()
    {
        var (_, _, asker, link) = await Asking();
        var (_, stranger, _) = await Ready();
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/device", stranger);
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}", stranger, Sealed());
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", stranger);
        Assert.Null(await Taken(asker, link));
    }

    [Fact]
    [Trait("Requirement", "E2E-21")]
    public async Task The_scanning_device_is_told_the_name_of_the_one_asking()
    {
        var (_, holder, _, link) = await Asking();
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/link/{link}/device", cookie: holder);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.False(string.IsNullOrEmpty((await AppFixture.Json(r)).GetProperty("device").GetString()));
    }

    // no requirement: only a device that holds keys has any to give, and only bytes of the right size are passed on
    [Fact]
    public async Task A_session_with_no_device_cannot_answer_and_a_wrong_size_is_refused()
    {
        var (user, holder, _, link) = await Asking();
        var bare = await app.SignIn(user.GomId);
        await Expect(HttpStatusCode.Conflict, "no_keys", HttpMethod.Put, $"/api/keys/link/{link}", Sealed(), bare);
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Put, $"/api/keys/link/{link}", new { @sealed = B64(111, 1) }, holder);
    }

    // ---- the other way round: the device with the keys shows the code, the new one scans it

    private static object Ask(byte fill = 3) => new { ask = B64(64, fill) };
    private static object Stamped(byte fill = 9) => new { @sealed = B64(144, fill) };

    /// <summary>A code shown by a device with keys, and a second session of the same person that has scanned it.</summary>
    private async Task<(string Holder, string Scanner, Guid Link)> Scanned()
    {
        var (user, holder, _) = await Ready();
        var scanner = await app.SignIn(user.GomId);
        using var r = await app.Call(HttpMethod.Post, "/api/keys/link", cookie: holder);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var link = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/link/{link}/ask", Ask(), scanner);
        return (holder, scanner, link);
    }

    private async Task<JsonElement> Asked(string cookie, Guid link)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/link/{link}/ask", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    [Fact]
    [Trait("Requirement", "E2E-121")]
    public async Task The_device_that_shows_a_code_is_given_what_the_scanner_sent_and_its_name_and_the_scanner_alone_takes_the_keys()
    {
        var (holder, scanner, link) = await Scanned();
        var asked = await Asked(holder, link);
        Assert.Equal(B64(64, 3), asked.GetProperty("ask").GetString());
        Assert.False(string.IsNullOrEmpty(asked.GetProperty("device").GetString()));
        Assert.Null(await Taken(scanner, link));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/link/{link}", Stamped(), holder);
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", holder);
        Assert.Equal(B64(144, 9), await Taken(scanner, link));
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}", scanner);
    }

    [Fact]
    [Trait("Requirement", "E2E-121")]
    public async Task A_code_takes_one_scanner_and_only_the_session_that_showed_it_sees_who()
    {
        var (holder, scanner, link) = await Scanned();
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}/ask", scanner, Ask(4));
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/ask", scanner);
        var (_, stranger, _) = await Ready();
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/ask", stranger);
        Assert.Equal(B64(64, 3), (await Asked(holder, link)).GetProperty("ask").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-121")]
    public async Task Nothing_is_asked_until_a_code_is_scanned_and_neither_the_shower_nor_a_stranger_can_be_the_scanner()
    {
        var (_, holder, _) = await Ready();
        using var r = await app.Call(HttpMethod.Post, "/api/keys/link", cookie: holder);
        var link = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        Assert.Null((await Asked(holder, link)).GetProperty("ask").GetString());
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}/ask", holder, Ask());
        var (_, stranger, _) = await Ready();
        await Gone(HttpMethod.Put, $"/api/keys/link/{link}/ask", stranger, Ask());
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Put, $"/api/keys/link/{link}/ask", new { ask = B64(63, 1) }, holder);
    }

    // no requirement: each way takes its own size, so keys without a stamp never reach a scanner
    [Fact]
    public async Task A_scanned_code_is_answered_only_with_stamped_keys()
    {
        var (holder, scanner, link) = await Scanned();
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Put, $"/api/keys/link/{link}", Sealed(), holder);
        Assert.Null(await Taken(scanner, link));
    }

    private static string State(JsonElement keys) => keys.GetProperty("device").GetString()!;

    [Fact]
    [Trait("Requirement", "E2E-14")]
    public async Task A_setup_sent_again_with_a_different_backup_is_refused()
    {
        var (_, cookie, device) = await Ready();
        var changed = new { accountKey = B64(32, 1), wrappedKey = B64(60, 8), data = B64(40, 1), device = DeviceBody(device, 1) };
        await Expect(HttpStatusCode.Conflict, "keys_exist", HttpMethod.Put, "/api/keys", changed, cookie);
        Assert.Equal(B64(60, 1), (await Keys(cookie, device)).GetProperty("backup").GetProperty("wrappedKey").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task A_setup_sent_again_after_signing_in_again_moves_the_device_to_that_session()
    {
        var (user, _, device) = await Ready();
        var cookie = await app.SignIn(user.GomId);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(device), cookie);
        using (var r = await app.Call(HttpMethod.Delete, "/api/session", cookie: cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var after = await app.SignIn(user.GomId);
        Assert.Equal("removed", State(await Keys(after, device)));
        await Expect(HttpStatusCode.Conflict, "device_removed", HttpMethod.Put, "/api/keys", Setup(device), after);
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task A_device_from_an_earlier_session_is_told_to_join_this_one()
    {
        var (user, _, device) = await Ready();
        var cookie = await app.SignIn(user.GomId);
        Assert.Equal("unbound", State(await Keys(cookie, device)));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{device}", Again(), cookie);
        Assert.Equal("known", State(await Keys(cookie, device)));
    }

    [Fact]
    [Trait("Requirement", "E2E-16")]
    public async Task A_device_certified_under_keys_that_were_replaced_cannot_join()
    {
        var (_, cookie, old) = await Ready();
        var reset = Over(AppFixture.Password, Guid.NewGuid());
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", reset, cookie);
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Put, $"/api/keys/devices/{old}", Again(), cookie);
        Assert.Equal("unknown", State(await Keys(cookie, old)));
    }

    /// <summary>
    /// Sends a request while this person's row is held, changes something as another request would, then lets it go on: what it
    /// finds after waiting is what it must act on. It waits for the database to show the request waiting, not for a length of time.
    /// </summary>
    private async Task<HttpResponseMessage> WhileHeld(Guid user, Func<GomDbContext, Task> meanwhile, Func<Task<HttpResponseMessage>> request)
    {
        await using var db = app.Db.NewContext();
        await using var tx = await db.Database.BeginTransactionAsync(Ct);
        await Locks.Person(db, user, Ct);
        var sent = request();
        await using var watch = app.Db.NewContext();
        while (!sent.IsCompleted && (await watch.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").ToListAsync(Ct))[0] == 0)
            await Task.Yield();
        Assert.False(sent.IsCompleted, "the request did not wait for the person's row");
        await meanwhile(db);
        await tx.CommitAsync(Ct);
        return await sent;
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task A_device_joining_as_its_session_ends_is_not_kept()
    {
        var (user, _, _) = await Ready();
        var cookie = await app.SignIn(user.GomId);
        var session = await SessionOfThis(cookie);
        var device = Guid.NewGuid();
        using var r = await WhileHeld(user.Id,
            db => db.Sessions.Where(x => x.Id == session).ExecuteUpdateAsync(x => x.SetProperty(y => y.RevokedAt, (DateTimeOffset?)app.Clock.Now), Ct),
            () => app.Call(HttpMethod.Put, $"/api/keys/devices/{device}", Again(), cookie));
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        await using var after = app.Db.NewContext();
        Assert.False(await after.Devices.AnyAsync(d => d.Id == device, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task A_setup_under_way_as_the_account_is_deleted_leaves_nothing()
    {
        var (user, cookie) = await app.Member();
        using var r = await WhileHeld(user.Id,
            db => db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(x => x.SetProperty(u => u.DeletedAt, (DateTimeOffset?)app.Clock.Now)
                .SetProperty(u => u.DeletedBy, (Guid?)user.Id).SetProperty(u => u.DisabledAt, (DateTimeOffset?)app.Clock.Now), Ct),
            () => app.Call(HttpMethod.Put, "/api/keys", Setup(Guid.NewGuid()), cookie));
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        await using var after = app.Db.NewContext();
        Assert.False(await after.AccountKeys.AnyAsync(k => k.UserId == user.Id, Ct));
    }

    [Fact]
    [Trait("Requirement", "SEC-20")]
    public void With_encryption_on_every_key_address_still_needs_a_signed_in_person()
    {
        var keys = app.Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText!.StartsWith("/api/keys", StringComparison.Ordinal)).ToList();
        Assert.Equal(25, keys.Count);
        Assert.All(keys, e => Assert.NotEmpty(e.Metadata.GetOrderedMetadata<IAuthorizeData>()));
    }

    [Fact]
    [Trait("Requirement", "ACC-18")]
    public async Task Someone_still_waiting_to_be_let_in_cannot_set_up_keys()
    {
        var (user, cookie) = await app.Member();
        await using (var db = app.Db.NewContext())
            await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(x => x.SetProperty(u => u.RequestedAt, (DateTimeOffset?)app.Clock.Now), Ct);
        await Expect(HttpStatusCode.Forbidden, "pending_approval", HttpMethod.Put, "/api/keys", Setup(Guid.NewGuid()), cookie);
    }

    // no requirement: a session has one request at a time, so an old code stops working
    [Fact]
    public async Task A_new_linking_request_takes_the_place_of_the_sessions_last_one()
    {
        var (_, holder, asker, first) = await Asking();
        using var r = await app.Call(HttpMethod.Post, "/api/keys/link", cookie: asker);
        var second = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        await Gone(HttpMethod.Put, $"/api/keys/link/{first}", holder, Sealed());
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/link/{second}", Sealed(), holder);
    }

    // no requirement: the one showing a code is not offered its own name to send keys to
    [Fact]
    public async Task The_session_that_asks_cannot_read_its_own_request_as_another_device()
    {
        var (_, _, asker, link) = await Asking();
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/device", asker);
    }

    // no requirement: a session that has ended is nobody to send keys to
    [Fact]
    public async Task One_signed_out_since_asking_is_not_offered_to_send_keys_to()
    {
        var (_, holder, asker, link) = await Asking();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Delete, "/api/session", null!, asker);
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/device", holder);
    }

    // no requirement: a session that has ended is nobody to send keys to
    [Fact]
    public async Task A_scanner_signed_out_since_scanning_is_no_longer_offered()
    {
        var (holder, scanner, link) = await Scanned();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Delete, "/api/session", null!, scanner);
        await Gone(HttpMethod.Get, $"/api/keys/link/{link}/ask", holder);
    }

    // no requirement: a setup sent again must not bring back a device that another has since taken the place of
    [Fact]
    public async Task A_setup_sent_again_for_a_device_since_replaced_is_refused()
    {
        var (_, cookie) = await app.Member();
        var device = Guid.NewGuid();
        var setup = Setup(device);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", setup, cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{Guid.NewGuid()}",
            new { accountKey = B64(32, 1), publicKey = B64(32, 2), certificate = B64(64, 2) }, cookie);
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Put, "/api/keys", setup, cookie);
    }
}
