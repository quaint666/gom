using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>The app with encryption switched on.</summary>
public sealed class EncryptionAppFixture : AppFixture
{
    protected override void Settings(IWebHostBuilder b) => b.UseSetting("Encryption:Enabled", "true");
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
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{second}", new { publicKey = B64(32, 3), certificate = B64(64, 3) }, cookie);
        Assert.Equal("known", (await Keys(cookie, second)).GetProperty("device").GetString());
        Assert.Equal("known", (await Keys(cookie, first)).GetProperty("device").GetString());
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
        await Expect(HttpStatusCode.Conflict, "no_keys", HttpMethod.Put, $"/api/keys/devices/{Guid.NewGuid()}", new { publicKey = B64(32, 1), certificate = B64(64, 1) }, cookie);
    }

    // no requirement: ownership check
    [Fact]
    public async Task Another_persons_device_is_neither_seen_nor_taken()
    {
        var (_, _, theirs) = await Ready();
        var (_, mine, _) = await Ready();
        Assert.Equal("unknown", (await Keys(mine, theirs)).GetProperty("device").GetString());
        await Expect(HttpStatusCode.NotFound, null, HttpMethod.Put, $"/api/keys/devices/{theirs}", new { publicKey = B64(32, 9), certificate = B64(64, 9) }, mine);
        await using var db = app.Db.NewContext();
        Assert.Equal(1, (await db.Devices.SingleAsync(d => d.Id == theirs, Ct)).PublicKey[0]);
    }

    [Fact]
    [Trait("Requirement", "E2E-16")]
    public async Task Starting_over_with_the_password_replaces_the_keys_and_forgets_the_devices()
    {
        var (_, cookie, old) = await Ready();
        var fresh = Guid.NewGuid();
        object Body(string password) => new { password, accountKey = B64(32, 5), wrappedKey = B64(60, 5), data = B64(40, 5), device = DeviceBody(fresh, 5) };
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
        object Body(string password, int version, byte fill = 6) => new { password, wrappedKey = B64(60, fill), data = B64(40, fill), version };
        await Expect(HttpStatusCode.BadRequest, "wrong_password", HttpMethod.Put, "/api/keys/backup", Body("not the password", 1), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 1), cookie);
        await Expect(HttpStatusCode.Conflict, "backup_changed", HttpMethod.Put, "/api/keys/backup", Body(AppFixture.Password, 1, 8), cookie);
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

    private static object Again(byte fill = 4) => new { publicKey = B64(32, fill), certificate = B64(64, fill) };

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
        using (var r = await app.Call(HttpMethod.Delete, $"/api/sessions/{await SessionOfThis(other)}", cookie: cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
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

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_removes_its_keys_and_devices_and_backup()
    {
        var (user, cookie, _) = await Ready();
        var (other, _, _) = await Ready();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Delete, "/api/me", new { gomId = user.GomId }, cookie);
        await using var db = app.Db.NewContext();
        Assert.False(await db.AccountKeys.AnyAsync(k => k.UserId == user.Id, Ct));
        Assert.False(await db.Devices.AnyAsync(d => d.UserId == user.Id, Ct));
        Assert.False(await db.KeyBackups.AnyAsync(b => b.UserId == user.Id, Ct));
        Assert.True(await db.KeyBackups.AnyAsync(b => b.UserId == other.Id, Ct));
    }
}
