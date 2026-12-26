using System.Net;
using System.Text.Json;
using static Gom.Tests.Keyed;

namespace Gom.Tests;

/// <summary>Starting a stuck chat's keys again, the server's part (docs/requirements.md, E2E). The bytes are stand-ins.</summary>
public class EncryptionRestartTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    /// <summary>A new start as a device sends it.</summary>
    private Task<HttpResponseMessage> Restart(Keyed who, Guid chat, int number, Guid[]? people = null, byte fill = 9, int suite = 7, Guid[]? devices = null, object? extra = null) =>
        app.Call(HttpMethod.Put, $"/api/keys/chats/{chat}/steps/{number}", extra ?? new { suite, restart = true, groupInfo = B64(80, fill), devices = devices ?? [who.Device], people }, who.Cookie);

    private Task<HttpResponseMessage> Send(Keyed who, Guid chat, int keyNumber) => app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages",
        new { clientId = Guid.NewGuid().ToString(), @sealed = new { keyNumber, ciphertext = B64(48, 3), signature = B64(64, 3) } }, who.Cookie);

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
        return t;
    }

    private async Task<Keyed> Added(Team t)
    {
        var d = await Make(app);
        await app.Befriend(t.A.User, d.User);
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/members", new { gomId = d.User.GomId }, t.A.Cookie), HttpStatusCode.NoContent);
        return d;
    }

    private Task Leave(Team t, Keyed who) => Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/me", cookie: who.Cookie), HttpStatusCode.NoContent);

    private static (int, bool, bool)[] Steps(JsonElement keys) => keys.GetProperty("steps").EnumerateArray()
        .Select(s => (s.GetProperty("number").GetInt32(), s.GetProperty("restart").GetBoolean(), s.GetProperty("commit").ValueKind == JsonValueKind.Null)).ToArray();

    [Fact]
    [Trait("Requirement", "E2E-89")]
    [Trait("Requirement", "E2E-100")]
    public async Task Either_friend_starts_a_stuck_one_to_one_chats_keys_again_and_the_numbers_carry_on()
    {
        var (a, b, chat) = await Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        // A step nobody can follow: the server cannot tell, and takes it.
        await Is(b.Step(app, chat, 2, [b.Device], 200), HttpStatusCode.NoContent);

        await Is(Restart(a, chat, 3), HttpStatusCode.NoContent);
        var keys = await b.ChatKeys(app, chat);
        Assert.Equal(3, keys.GetProperty("number").GetInt32());
        Assert.Equal((3, a.Device), (keys.GetProperty("restart").GetProperty("number").GetInt32(), keys.GetProperty("restart").GetProperty("device").GetGuid()));
        Assert.Equal([(1, false, true), (2, false, false), (3, true, true)], Steps(keys));
        Assert.Equal(B64(80, 9), keys.GetProperty("groupInfo").GetString());
        await Is(a.Step(app, chat, 4, [a.Device, b.Device], 4), HttpStatusCode.NoContent);
        await Is(Send(a, chat, 4), HttpStatusCode.OK);
        await Is(Send(a, chat, 2), HttpStatusCode.Conflict, "keys_stale");
    }

    [Fact]
    [Trait("Requirement", "E2E-34")]
    public async Task One_new_start_is_taken_for_a_number_and_the_same_one_again_is_fine()
    {
        var (a, b, chat) = await Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        await Is(Restart(a, chat, 2), HttpStatusCode.NoContent);
        await Is(Restart(a, chat, 2), HttpStatusCode.NoContent);
        await Is(Restart(a, chat, 2, fill: 8), HttpStatusCode.Conflict, "step_taken");
        await Is(Restart(b, chat, 2), HttpStatusCode.Conflict, "step_taken");
        await Is(a.Step(app, chat, 2, [a.Device, b.Device], 9), HttpStatusCode.Conflict, "step_taken");
        Assert.Equal(B64(80, 9), (await b.ChatKeys(app, chat)).GetProperty("groupInfo").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-100")]
    public async Task A_new_start_is_refused_as_a_first_step_with_more_than_its_maker_in_it_or_from_someone_who_is_no_friend()
    {
        var (a, b, chat) = await Pair(app);
        await Is(Restart(a, chat, 1), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        await Is(Restart(a, chat, 2, devices: [a.Device, b.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(a, chat, 2, devices: [b.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        object Body(string? commit, string? welcome, Guid[]? added, Guid[]? unusable) =>
            new { suite = 7, restart = true, groupInfo = B64(80, 9), devices = new[] { a.Device }, commit, welcome, added, unusable };
        await Is(Restart(a, chat, 2, extra: Body(B64(50, 1), null, null, null)), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(a, chat, 2, extra: Body(null, B64(70, 1), [a.Device], null)), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(a, chat, 2, extra: Body(null, null, null, [b.Device])), HttpStatusCode.BadRequest, "invalid_key_data");
        var stranger = await Make(app);
        await Is(Restart(stranger, chat, 2), HttpStatusCode.NotFound);
        await Is(app.Call(HttpMethod.Delete, $"/api/friends/{b.User.GomId}", cookie: a.Cookie), HttpStatusCode.NoContent);
        await Is(Restart(a, chat, 2), HttpStatusCode.Forbidden, "not_friends");
        Assert.Equal(1, (await a.ChatKeys(app, chat)).GetProperty("number").GetInt32());
    }

    // no requirement: a chat whose first step named a suite no device knows must still be recoverable
    [Fact]
    public async Task A_new_start_may_name_another_suite_and_an_ordinary_step_may_not()
    {
        var (a, b, chat) = await Pair(app);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device], suite: 99), HttpStatusCode.NoContent);
        await Is(a.Step(app, chat, 2, [a.Device, b.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(a, chat, 2), HttpStatusCode.NoContent);
        Assert.Equal(7, (await b.ChatKeys(app, chat)).GetProperty("suite").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-100")]
    public async Task A_step_that_drops_everyone_from_the_list_does_not_stop_a_listed_member_starting_again()
    {
        var t = await Group();
        var waiting = await Added(t);
        // C's step says the group is C's alone.
        await Is(t.C.Step(app, t.Chat, 2, [t.C.Device], 2, people: [t.C.User.Id]), HttpStatusCode.NoContent);
        await Is(t.B.Step(app, t.Chat, 3, [t.B.Device], 3, people: t.People), HttpStatusCode.Forbidden, "not_allowed");

        await Is(Restart(waiting, t.Chat, 3, [waiting.User.Id]), HttpStatusCode.Forbidden, "not_allowed");
        await Is(Restart(t.B, t.Chat, 3, [t.B.User.Id, waiting.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(t.B, t.Chat, 3, [t.A.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(t.B, t.Chat, 3, t.People), HttpStatusCode.NoContent);
        await Is(t.B.Step(app, t.Chat, 4, t.Devices, 4, people: t.People), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-100")]
    public async Task With_no_listed_person_left_any_member_starts_again_and_one_who_left_and_came_back_is_not_listed()
    {
        var t = await Group();
        var d = await Added(t);
        var e = await Added(t);
        await Leave(t, t.B);
        await Is(t.A.Step(app, t.Chat, 2, [t.A.Device, t.C.Device], 2, people: [t.A.User.Id, t.C.User.Id]), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/members", new { gomId = t.B.User.GomId }, t.A.Cookie), HttpStatusCode.NoContent);
        // Back again, B waits like anyone new while someone listed is here.
        await Is(Restart(t.B, t.Chat, 3, [t.B.User.Id]), HttpStatusCode.Forbidden, "not_allowed");
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/{t.C.User.Id}", cookie: t.A.Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/leader", new { userId = d.User.Id }, t.A.Cookie), HttpStatusCode.NoContent);
        await Leave(t, t.A);

        await Is(Restart(d, t.Chat, 3, [d.User.Id, t.A.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Restart(d, t.Chat, 3, [d.User.Id, e.User.Id, t.B.User.Id]), HttpStatusCode.NoContent);
        await Is(e.Step(app, t.Chat, 4, [d.Device, e.Device], 4, people: [d.User.Id, e.User.Id, t.B.User.Id]), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-100")]
    public async Task A_welcome_from_before_a_new_start_is_not_given()
    {
        var t = await Group();
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/2",
            new { suite = 7, commit = B64(50, 3), groupInfo = B64(80, 3), devices = t.Devices, people = t.People, welcome = B64(70, 9), added = new[] { t.B.Device } }, t.A.Cookie),
            HttpStatusCode.NoContent);
        Assert.Equal(2, (await t.B.ChatKeys(app, t.Chat)).GetProperty("welcome").GetProperty("number").GetInt32());
        await Is(Restart(t.A, t.Chat, 3, t.People), HttpStatusCode.NoContent);
        Assert.Equal(JsonValueKind.Null, (await t.B.ChatKeys(app, t.Chat)).GetProperty("welcome").ValueKind);
    }
}
