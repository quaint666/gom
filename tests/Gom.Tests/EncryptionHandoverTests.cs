using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Tests.Keyed;

namespace Gom.Tests;

/// <summary>Handing a friend who set up later the keys they lack (docs/requirements.md, E2E). The bytes are stand-ins.</summary>
public class EncryptionHandoverTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private Task<HttpResponseMessage> Publish(Keyed who, byte account = 1, int size = 32) =>
        app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, account), publicKey = B64(size, 7), certificate = B64(64, 7) }, who.Cookie);

    private Task<HttpResponseMessage> Hand(Keyed from, Guid chat, Guid to, int number = 1, byte account = 1, int size = 80) =>
        app.Call(HttpMethod.Post, $"/api/keys/handover/{chat}",
            new { to, accountKey = B64(32, account), keys = new[] { new { number, @sealed = B64(size, 8), signature = B64(64, 9) } } }, from.Cookie);

    private async Task<JsonElement[]> Given(Keyed who, Guid chat)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/handover/{chat}", cookie: who.Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return [.. (await AppFixture.Json(r)).GetProperty("keys").EnumerateArray()];
    }

    private async Task<JsonElement> Person(Keyed reader, Guid chat, Keyed who) =>
        (await reader.ChatKeys(app, chat)).GetProperty("people").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == who.User.Id);

    private async Task<int[]> Lacks(Keyed reader, Guid chat, Keyed who) =>
        (await Person(reader, chat, who)).GetProperty("lacks").EnumerateArray().Select(n => n.GetInt32()).ToArray();

    private async Task<(Keyed A, Keyed B, Guid Chat)> ReadyToHand()
    {
        var (a, b, chat) = await Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(Publish(b), HttpStatusCode.NoContent);
        return (a, b, chat);
    }

    [Fact]
    [Trait("Requirement", "E2E-54")]
    public async Task A_published_encryption_key_reaches_the_friend_and_only_under_the_keys_held_now()
    {
        var (a, b, chat) = await Pair(app);
        Assert.Equal(JsonValueKind.Null, (await Person(a, chat, b)).GetProperty("encryptionKey").ValueKind);
        await Is(Publish(b, account: 2), HttpStatusCode.Conflict, "keys_changed");
        await Is(Publish(b, size: 31), HttpStatusCode.BadRequest, "invalid_key_data");
        var (_, stranger) = await app.Member();
        await Is(app.Call(HttpMethod.Put, "/api/keys/encryption", new { accountKey = B64(32, 1), publicKey = B64(32, 7), certificate = B64(64, 7) }, stranger),
            HttpStatusCode.Conflict, "keys_changed");
        await Is(Publish(b), HttpStatusCode.NoContent);
        var seen = await Person(a, chat, b);
        Assert.Equal(B64(32, 7), seen.GetProperty("encryptionKey").GetString());
        Assert.Equal(B64(64, 7), seen.GetProperty("encryptionCertificate").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-56")]
    public async Task Keys_handed_over_are_given_to_that_person_alone()
    {
        var (a, b, chat) = await ReadyToHand();
        Assert.Equal(new[] { 1 }, await Lacks(a, chat, b));
        await Is(Hand(a, chat, b.User.Id), HttpStatusCode.NoContent);
        Assert.Empty(await Lacks(a, chat, b));
        var row = Assert.Single(await Given(b, chat));
        Assert.Equal(a.User.Id, row.GetProperty("from").GetGuid());
        Assert.Equal(a.Device, row.GetProperty("device").GetGuid());
        Assert.Equal(B64(80, 8), row.GetProperty("sealed").GetString());
        Assert.Equal(B64(64, 9), row.GetProperty("signature").GetString());
        Assert.Empty(await Given(a, chat));
    }

    [Fact]
    [Trait("Requirement", "E2E-56")]
    public async Task A_handover_is_refused_to_anyone_but_the_other_member_under_their_keys_now()
    {
        var (a, b, chat) = await ReadyToHand();
        var outsider = await Make(app);
        await Is(Hand(outsider, chat, b.User.Id), HttpStatusCode.NotFound);
        await Is(Hand(a, chat, outsider.User.Id), HttpStatusCode.NotFound);
        await Is(Hand(a, chat, a.User.Id), HttpStatusCode.NotFound);
        await Is(Hand(a, chat, b.User.Id, account: 2), HttpStatusCode.Conflict, "keys_changed");
        await Is(Hand(a, chat, b.User.Id, number: 2), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Hand(a, chat, b.User.Id, size: 79), HttpStatusCode.BadRequest, "invalid_key_data");
        // Alice never published one.
        await Is(Hand(b, chat, a.User.Id), HttpStatusCode.Conflict, "keys_changed");
        Assert.Empty(await Given(b, chat));
        using (var r = await app.Call(HttpMethod.Delete, $"/api/friends/{a.User.GomId}", cookie: b.Cookie)) Assert.True(r.IsSuccessStatusCode);
        await Is(Hand(a, chat, b.User.Id), HttpStatusCode.Forbidden, "not_friends");
    }

    [Fact]
    [Trait("Requirement", "E2E-56")]
    public async Task What_was_handed_under_keys_since_started_over_is_not_given_out()
    {
        var (a, b, chat) = await ReadyToHand();
        await Is(Hand(a, chat, b.User.Id), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, "/api/keys/reset", new
        {
            password = AppFixture.Password, replaces = B64(32, 1), accountKey = B64(32, 5), wrappedKey = B64(60, 5), data = B64(40, 5),
            device = new { id = Guid.NewGuid(), publicKey = B64(32, 5), certificate = B64(64, 5) },
        }, b.Cookie), HttpStatusCode.NoContent);
        Assert.Empty(await Given(b, chat));
        Assert.Equal(JsonValueKind.Null, (await Person(a, chat, b)).GetProperty("encryptionKey").ValueKind);
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_removes_what_was_handed_to_it()
    {
        var (a, b, chat) = await ReadyToHand();
        await Is(Hand(a, chat, b.User.Id), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, "/api/me", new { gomId = b.User.GomId, password = AppFixture.Password }, b.Cookie), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        Assert.Empty(await db.KeyHandovers.Where(k => k.UserId == b.User.Id).ToListAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "E2E-56")]
    public async Task What_the_backup_held_under_keys_since_started_over_is_lacking_again()
    {
        var (a, b, chat) = await ReadyToHand();
        await Is(app.Call(HttpMethod.Post, "/api/keys/content", new { accountKey = B64(32, 1), keys = new[] { new { conversation = chat, number = 1, @sealed = B64(60, 3) } } }, b.Cookie),
            HttpStatusCode.NoContent);
        Assert.Empty(await Lacks(a, chat, b));
        await Is(app.Call(HttpMethod.Post, "/api/keys/reset", new
        {
            password = AppFixture.Password, replaces = B64(32, 1), accountKey = B64(32, 5), wrappedKey = B64(60, 5), data = B64(40, 5),
            device = new { id = Guid.NewGuid(), publicKey = B64(32, 5), certificate = B64(64, 5) },
        }, b.Cookie), HttpStatusCode.NoContent);
        Assert.Equal(new[] { 1 }, await Lacks(a, chat, b));
    }
}
