using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>A person with keys on one device, as the tests of encrypted chats need them. The bytes are stand-ins: the server reads none.</summary>
public sealed record Keyed(User User, string Cookie, Guid Device)
{
    public static string B64(int length, byte fill) => Convert.ToBase64String(Enumerable.Repeat(fill, length).ToArray());

    public static async Task<Keyed> Make(AppFixture app)
    {
        var (user, cookie) = await app.Member();
        var device = Guid.NewGuid();
        using var r = await app.Call(HttpMethod.Put, "/api/keys", new
        {
            accountKey = B64(32, 1), wrappedKey = B64(60, 1), data = B64(40, 1),
            device = new { id = device, publicKey = B64(32, 1), certificate = B64(64, 1) },
        }, cookie);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        return new(user, cookie, device);
    }

    /// <summary>The same person signed in again, with a device of its own.</summary>
    public async Task<Keyed> Another(AppFixture app)
    {
        var cookie = await app.SignIn(User.GomId);
        var device = Guid.NewGuid();
        using var r = await app.Call(HttpMethod.Put, $"/api/keys/devices/{device}", new { accountKey = B64(32, 1), publicKey = B64(32, 2), certificate = B64(64, 2) }, cookie);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        return new(User, cookie, device);
    }

    /// <summary>Two friends with keys, and their one-to-one chat.</summary>
    public static async Task<(Keyed A, Keyed B, Guid Chat)> Pair(AppFixture app)
    {
        var a = await Make(app);
        var b = await Make(app);
        await app.Befriend(a.User, b.User);
        return (a, b, await app.OpenChat(a.Cookie, b.User.GomId));
    }

    /// <summary>A key step; a group's says who it is for (<paramref name="people"/>), a one-to-one chat's does not.</summary>
    public Task<HttpResponseMessage> Step(AppFixture app, Guid chat, int number, Guid[] devices, byte fill = 1, int suite = 7, Guid[]? people = null) =>
        app.Call(HttpMethod.Put, $"/api/keys/chats/{chat}/steps/{number}",
            new { suite, commit = number == 1 ? null : B64(50, fill), groupInfo = B64(80, fill), devices, people }, Cookie);

    public async Task<JsonElement> ChatKeys(AppFixture app, Guid chat, int after = 0)
    {
        using var r = await app.Call(HttpMethod.Get, $"/api/keys/chats/{chat}?after={after}", cookie: Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }
}

/// <summary>The steps of a chat's keys (docs/requirements.md, E2E).</summary>
public class EncryptionChatKeyTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private static int[] Numbers(JsonElement keys) => keys.GetProperty("steps").EnumerateArray().Select(s => s.GetProperty("number").GetInt32()).ToArray();

    [Fact]
    [Trait("Requirement", "E2E-34")]
    public async Task One_step_is_taken_for_each_number_and_the_same_one_again_is_fine()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(b.Step(app, chat, 1, [b.Device]), HttpStatusCode.Conflict, "step_taken");
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(b.Step(app, chat, 3, [a.Device, b.Device]), HttpStatusCode.Conflict, "step_taken");
        await Is(b.Step(app, chat, 2, [a.Device, b.Device], 2), HttpStatusCode.NoContent);
        await Is(a.Step(app, chat, 2, [a.Device, b.Device], 3), HttpStatusCode.Conflict, "step_taken");

        var keys = await a.ChatKeys(app, chat);
        Assert.Equal((2, Keyed.B64(80, 2)), (keys.GetProperty("number").GetInt32(), keys.GetProperty("groupInfo").GetString()));
        Assert.Equal(new[] { 1, 2 }, Numbers(keys));
        Assert.Equal(new[] { 2 }, Numbers(await a.ChatKeys(app, chat, after: 1)));
    }

    // no requirement: E2E-7, still planned, is where the suite is promised
    [Fact]
    public async Task A_chats_suite_is_recorded_and_cannot_change()
    {
        var (a, _, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device], suite: 7), HttpStatusCode.NoContent);
        await Is(a.Step(app, chat, 2, [a.Device], suite: 8), HttpStatusCode.BadRequest, "invalid_key_data");
        Assert.Equal(7, (await a.ChatKeys(app, chat)).GetProperty("suite").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-35")]
    public async Task A_step_is_refused_from_a_stranger_a_session_without_a_device_and_someone_no_longer_a_friend()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var stranger = await Keyed.Make(app);
        await Is(stranger.Step(app, chat, 1, [stranger.Device]), HttpStatusCode.NotFound);
        var bare = a with { Cookie = await app.SignIn(a.User.GomId) };
        await Is(bare.Step(app, chat, 1, [a.Device]), HttpStatusCode.Conflict, "no_keys");
        using (var r = await app.Call(HttpMethod.Delete, $"/api/friends/{a.User.GomId}", cookie: b.Cookie)) Assert.True(r.IsSuccessStatusCode);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.Forbidden, "not_friends");
        Assert.Equal(0, (await a.ChatKeys(app, chat)).GetProperty("number").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-35")]
    public async Task A_step_that_names_a_device_of_someone_else_or_leaves_out_its_maker_is_refused()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var stranger = await Keyed.Make(app);
        await Is(a.Step(app, chat, 1, [a.Device, stranger.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(a.Step(app, chat, 1, [a.Device, Guid.NewGuid()]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(a.Step(app, chat, 1, [b.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        Assert.Equal(0, (await a.ChatKeys(app, chat)).GetProperty("number").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-36")]
    public async Task A_member_is_given_both_peoples_public_keys_with_replaced_ones_marked_and_nobody_else_is()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var second = await b.Another(app);
        using (var r = await app.Call(HttpMethod.Delete, "/api/session", cookie: second.Cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var stranger = await Keyed.Make(app);
        await Is(app.Call(HttpMethod.Get, $"/api/keys/chats/{chat}", cookie: stranger.Cookie), HttpStatusCode.NotFound);

        var people = (await a.ChatKeys(app, chat)).GetProperty("people").EnumerateArray().ToList();
        Assert.Equal(new[] { a.User.Id, b.User.Id }.Order(), people.Select(p => p.GetProperty("id").GetGuid()).Order());
        var theirs = people.Single(p => p.GetProperty("id").GetGuid() == b.User.Id);
        Assert.Equal(Keyed.B64(32, 1), theirs.GetProperty("accountKey").GetString());
        Assert.Equal(new[] { (b.Device, true), (second.Device, false) },
            theirs.GetProperty("devices").EnumerateArray().Select(d => (d.GetProperty("id").GetGuid(), d.GetProperty("live").GetBoolean())));
    }

    [Fact]
    [Trait("Requirement", "E2E-37")]
    public async Task A_chats_keys_are_out_of_date_from_a_devices_removal_until_a_step_without_it()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var second = await b.Another(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device, second.Device]), HttpStatusCode.NoContent);
        Assert.False((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());

        using (var r = await app.Call(HttpMethod.Delete, "/api/session", cookie: second.Cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.True((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());
        // A step that still lists it is taken (someone must be able to move on), and changes nothing.
        await Is(a.Step(app, chat, 2, [a.Device, b.Device, second.Device]), HttpStatusCode.NoContent);
        Assert.True((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());
        await Is(a.Step(app, chat, 3, [a.Device, b.Device]), HttpStatusCode.NoContent);
        Assert.False((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "E2E-37")]
    [Trait("Requirement", "E2E-50")]
    public async Task A_published_key_package_puts_the_keys_out_of_date_until_a_step_adds_its_device_and_only_it_is_handed_the_welcome()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Put, "/api/keys/package", new { keyPackage = Keyed.B64(90, 5) }, b.Cookie), HttpStatusCode.NoContent);
        var keys = await a.ChatKeys(app, chat);
        Assert.True(keys.GetProperty("stale").GetBoolean());
        var theirs = keys.GetProperty("people").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == b.User.Id);
        Assert.Equal(Keyed.B64(90, 5), theirs.GetProperty("devices")[0].GetProperty("keyPackage").GetString());

        var body = new { suite = 7, commit = Keyed.B64(50, 2), groupInfo = Keyed.B64(80, 2), devices = new[] { a.Device, b.Device }, welcome = Keyed.B64(70, 9), added = new[] { b.Device } };
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{chat}/steps/2", body, a.Cookie), HttpStatusCode.NoContent);
        Assert.False((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());
        var welcome = (await b.ChatKeys(app, chat)).GetProperty("welcome");
        Assert.Equal((2, Keyed.B64(70, 9)), (welcome.GetProperty("number").GetInt32(), welcome.GetProperty("welcome").GetString()));
        Assert.Equal(JsonValueKind.Null, (await a.ChatKeys(app, chat)).GetProperty("welcome").ValueKind);
    }

    [Fact]
    [Trait("Requirement", "E2E-71")]
    public async Task A_step_drops_the_key_packages_it_could_not_use_so_they_no_longer_keep_the_keys_out_of_date()
    {
        var (a, b, chat) = await Keyed.Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device]), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Put, "/api/keys/package", new { keyPackage = Keyed.B64(90, 5) }, b.Cookie), HttpStatusCode.NoContent);
        var other = await Keyed.Make(app);
        await Is(app.Call(HttpMethod.Put, "/api/keys/package", new { keyPackage = Keyed.B64(90, 6) }, other.Cookie), HttpStatusCode.NoContent);

        var body = new { suite = 7, commit = Keyed.B64(50, 2), groupInfo = Keyed.B64(80, 2), devices = new[] { a.Device }, unusable = new[] { b.Device, other.Device } };
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{chat}/steps/2", body, a.Cookie), HttpStatusCode.NoContent);

        Assert.False((await a.ChatKeys(app, chat)).GetProperty("stale").GetBoolean());
        await using var db = app.Db.NewContext();
        Assert.Null(await db.Devices.Where(d => d.Id == b.Device).Select(d => d.KeyPackage).SingleAsync(Ct));
        // Someone outside the chat is not this chat's to touch.
        Assert.NotNull(await db.Devices.Where(d => d.Id == other.Device).Select(d => d.KeyPackage).SingleAsync(Ct));
    }

    // no requirement: sizes are checked before anything is kept
    [Fact]
    public async Task A_step_of_the_wrong_shape_is_refused()
    {
        var (a, _, chat) = await Keyed.Pair(app);
        var url = $"/api/keys/chats/{chat}/steps/1";
        foreach (var body in new object[]
        {
            new { suite = 7, commit = Keyed.B64(10, 1), groupInfo = Keyed.B64(80, 1), devices = new[] { a.Device } },
            new { suite = 7, groupInfo = "", devices = new[] { a.Device } },
            new { suite = 0, groupInfo = Keyed.B64(80, 1), devices = new[] { a.Device } },
            new { suite = 7, groupInfo = Keyed.B64(80, 1), devices = new[] { a.Device, a.Device } },
        })
            await Is(app.Call(HttpMethod.Put, url, body, a.Cookie), HttpStatusCode.BadRequest, "invalid_key_data");
        await using var db = app.Db.NewContext();
        Assert.False(await db.ChatKeys.AnyAsync(c => c.ConversationId == chat, Ct));
    }
}
