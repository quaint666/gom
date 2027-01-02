using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>What is kept of keys that were replaced, and the content keys in a person's backup (docs/requirements.md, E2E).</summary>
public class EncryptionBackupTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string B64(int length, byte fill) => Convert.ToBase64String(Enumerable.Repeat(fill, length).ToArray());
    private static object Setup(Guid device, byte fill = 1) => new
    {
        accountKey = B64(32, fill), wrappedKey = B64(60, fill), data = B64(40, fill),
        device = new { id = device, publicKey = B64(32, fill), certificate = B64(64, fill) },
    };
    private static object Join(byte account = 1, byte fill = 4) => new { accountKey = B64(32, account), publicKey = B64(32, fill), certificate = B64(64, fill) };
    private static object Over(Guid device, byte fill = 5, byte replaces = 1) => new
    {
        password = AppFixture.Password, replaces = B64(32, replaces), accountKey = B64(32, fill), wrappedKey = B64(60, fill), data = B64(40, fill),
        device = new { id = device, publicKey = B64(32, fill), certificate = B64(64, fill) },
    };
    private static object Add(Guid chat, byte fill, int number = 1, byte account = 1) =>
        new { accountKey = B64(32, account), keys = new[] { new { conversation = chat, number, @sealed = B64(60, fill) } } };

    private async Task Expect(HttpStatusCode status, string? error, HttpMethod method, string path, object? body, string cookie)
    {
        using var r = await app.Call(method, path, body, cookie);
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private async Task<(User User, string Cookie, Guid Device)> Ready()
    {
        var (user, cookie) = await app.Member();
        var device = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, "/api/keys", Setup(device), cookie);
        return (user, cookie, device);
    }

    /// <summary>Two friends with keys, and their chat.</summary>
    private async Task<(User A, string CookieA, User B, string CookieB, Guid Chat)> Pair()
    {
        var (a, cookieA, _) = await Ready();
        var (b, cookieB, _) = await Ready();
        await app.Befriend(a, b);
        return (a, cookieA, b, cookieB, await app.OpenChat(cookieA, b.GomId));
    }

    private async Task<string> State(string cookie, Guid device)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys?device={device}", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty("device").GetString()!;
    }

    private async Task<List<(int Number, string Sealed)>> Held(Guid chat, string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/content/{chat}", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("keys").EnumerateArray().Select(k => (k.GetProperty("number").GetInt32(), k.GetProperty("sealed").GetString()!)).ToList();
    }

    [Fact]
    [Trait("Requirement", "E2E-31")]
    public async Task Starting_over_retires_the_old_account_key_and_devices_and_keeps_their_public_halves()
    {
        var (user, cookie, old) = await Ready();
        var fresh = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(fresh), cookie);

        await using var db = app.Db.NewContext();
        var account = await db.RetiredAccountKeys.SingleAsync(k => k.UserId == user.Id, Ct);
        Assert.Equal((1, (byte)1), (account.Generation, account.PublicKey[0]));
        var device = await db.Devices.SingleAsync(d => d.Id == old, Ct);
        Assert.Equal((1, (byte)1, true), (device.Generation, device.PublicKey[0], device.RetiredAt is not null));
        Assert.Equal(2, (await db.Devices.SingleAsync(d => d.Id == fresh, Ct)).Generation);
    }

    [Fact]
    [Trait("Requirement", "E2E-31")]
    public async Task A_retired_device_is_not_taken_again_and_is_not_told_to_wipe()
    {
        var (_, cookie, old) = await Ready();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(Guid.NewGuid()), cookie);
        Assert.Equal("unknown", await State(cookie, old));
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Put, $"/api/keys/devices/{old}", Join(account: 5), cookie);
    }

    [Fact]
    [Trait("Requirement", "E2E-15")]
    public async Task A_removed_device_stays_removed_through_a_start_over()
    {
        var (user, cookie, device) = await Ready();
        using (var r = await app.Call(HttpMethod.Delete, "/api/session", cookie: cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var again = await app.SignIn(user.GomId);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(Guid.NewGuid()), again);
        Assert.Equal("removed", await State(again, device));
    }

    [Fact]
    [Trait("Requirement", "E2E-33")]
    public async Task A_second_device_on_the_same_session_retires_the_first()
    {
        var (_, cookie, first) = await Ready();
        var second = Guid.NewGuid();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Put, $"/api/keys/devices/{second}", Join(), cookie);
        Assert.Equal("known", await State(cookie, second));
        Assert.Equal("unknown", await State(cookie, first));
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Put, $"/api/keys/devices/{first}", Join(), cookie);
    }

    [Fact]
    [Trait("Requirement", "E2E-32")]
    public async Task A_content_key_once_stored_is_never_changed_and_needs_no_password()
    {
        var (_, cookie, _, _, chat) = await Pair();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 7), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 8), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 9, number: 2), cookie);
        Assert.Equal([(1, B64(60, 7)), (2, B64(60, 9))], await Held(chat, cookie));
    }

    [Fact]
    [Trait("Requirement", "E2E-32")]
    public async Task A_content_key_is_given_to_its_own_person_only()
    {
        var (_, cookie, _, theirs, chat) = await Pair();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 7), cookie);
        Assert.Empty(await Held(chat, theirs));
    }

    [Fact]
    [Trait("Requirement", "E2E-32")]
    public async Task A_content_key_is_refused_for_a_chat_the_person_is_not_in_and_from_a_session_with_no_device()
    {
        var (user, _, _, _, chat) = await Pair();
        var (_, stranger, _) = await Ready();
        await Expect(HttpStatusCode.NotFound, null, HttpMethod.Post, "/api/keys/content", Add(chat, 7), stranger);
        var bare = await app.SignIn(user.GomId);
        await Expect(HttpStatusCode.Conflict, "no_keys", HttpMethod.Post, "/api/keys/content", Add(chat, 7), bare);
        Assert.Empty(await Held(chat, bare));
    }

    [Fact]
    [Trait("Requirement", "E2E-32")]
    public async Task A_content_key_sealed_under_replaced_keys_is_refused_and_the_old_ones_are_not_handed_out()
    {
        var (_, cookie, _, _, chat) = await Pair();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 7), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(Guid.NewGuid()), cookie);
        await Expect(HttpStatusCode.Conflict, "keys_changed", HttpMethod.Post, "/api/keys/content", Add(chat, 8), cookie);
        Assert.Empty(await Held(chat, cookie));
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 9, account: 5), cookie);
        Assert.Equal([(1, B64(60, 9))], await Held(chat, cookie));
    }

    // no requirement: sizes are checked before anything is kept
    [Fact]
    public async Task A_content_key_of_the_wrong_size_or_number_is_refused()
    {
        var (_, cookie, _, _, chat) = await Pair();
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Post, "/api/keys/content",
            new { accountKey = B64(32, 1), keys = new[] { new { conversation = chat, number = 1, @sealed = B64(59, 1) } } }, cookie);
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Post, "/api/keys/content", Add(chat, 1, number: 0), cookie);
        Assert.Empty(await Held(chat, cookie));
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_removes_its_retired_keys_and_content_keys()
    {
        var (a, cookie, _, _, chat) = await Pair();
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Add(chat, 7), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/reset", Over(Guid.NewGuid()), cookie);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Delete, "/api/me", new { gomId = a.GomId, password = AppFixture.Password }, cookie);
        await using var db = app.Db.NewContext();
        Assert.False(await db.RetiredAccountKeys.AnyAsync(k => k.UserId == a.Id, Ct));
        Assert.False(await db.ContentKeys.AnyAsync(k => k.UserId == a.Id, Ct));
        Assert.False(await db.Devices.AnyAsync(d => d.UserId == a.Id, Ct));
    }

    // no requirement: the most one request adds
    [Fact]
    public async Task A_request_takes_100_content_keys_and_no_more()
    {
        var (_, cookieA, _, _, chat) = await Pair();
        object Rows(int count) => new { accountKey = B64(32, 1), keys = Enumerable.Range(1, count).Select(number => new { conversation = chat, number, @sealed = B64(60, 3) }) };
        await Expect(HttpStatusCode.BadRequest, "invalid_key_data", HttpMethod.Post, "/api/keys/content", Rows(101), cookieA);
        await Expect(HttpStatusCode.NoContent, null, HttpMethod.Post, "/api/keys/content", Rows(100), cookieA);
        Assert.Equal(100, (await Held(chat, cookieA)).Count);
    }
}
