using Gom.Web.Data;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>A group's keys, the server's part (docs/requirements.md, E2E). The bytes are stand-ins: the server reads none.</summary>
public class EncryptionGroupKeyTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    [Fact]
    [Trait("Requirement", "E2E-88")]
    public void The_page_is_told_after_how_many_days_keys_are_replaced_and_how_many_devices_they_hold()
    {
        var limits = Gom.Web.Pages.Limits(new(), new(), new(), new());
        Assert.Contains("\"keyRefreshDays\":7", limits, StringComparison.Ordinal);
        Assert.Contains("\"devicesPerPerson\":5", limits, StringComparison.Ordinal);
    }

    private sealed record Team(Keyed A, Keyed B, Keyed C, Guid Chat)
    {
        public Guid[] People => [A.User.Id, B.User.Id, C.User.Id];
        public Guid[] Devices => [A.Device, B.Device, C.Device];
    }

    /// <summary>A group the first leads, with two friends in it, everyone with keys on one device. No key step yet.</summary>
    private async Task<Team> Group()
    {
        var a = await Keyed.Make(app);
        var b = await Keyed.Make(app);
        var c = await Keyed.Make(app);
        await app.Befriend(a.User, b.User);
        await app.Befriend(a.User, c.User);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.User.GomId, c.User.GomId } }, a.Cookie);
        return new(a, b, c, (await AppFixture.Json(made)).GetProperty("id").GetGuid());
    }

    /// <summary>The same, with a first step that holds all three.</summary>
    private async Task<Team> Keys()
    {
        var t = await Group();
        await Is(t.A.Step(app, t.Chat, 1, t.Devices, people: t.People), HttpStatusCode.NoContent);
        return t;
    }

    /// <summary>A fourth person with keys, a friend of the first, not in the group.</summary>
    private async Task<Keyed> Friend(Team t)
    {
        var d = await Keyed.Make(app);
        await app.Befriend(t.A.User, d.User);
        return d;
    }

    private Task Add(Team t, Keyed who) =>
        Is(app.Call(HttpMethod.Post, $"/api/conversations/{t.Chat}/members", new { gomId = who.User.GomId }, t.A.Cookie), HttpStatusCode.NoContent);

    private Task<HttpResponseMessage> Send(Keyed who, Guid chat, int keyNumber, object? more = null) =>
        app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new
        {
            clientId = Guid.NewGuid().ToString(), @sealed = new { keyNumber, ciphertext = Keyed.B64(48, 3), signature = Keyed.B64(64, 3) },
            mentions = (more as Guid[]) ?? [], mentionsAll = more is true,
        }, who.Cookie);

    private static int[] Numbers(JsonElement keys) => keys.GetProperty("steps").EnumerateArray().Select(s => s.GetProperty("number").GetInt32()).ToArray();

    private static bool Stale(JsonElement keys) => keys.GetProperty("stale").GetBoolean();

    private static Dictionary<Guid, JsonElement> Devices(JsonElement keys) => keys.GetProperty("people").EnumerateArray()
        .SelectMany(p => p.GetProperty("devices").EnumerateArray()).ToDictionary(d => d.GetProperty("id").GetGuid());

    private static bool Wanted(JsonElement keys, Keyed device) => Devices(keys)[device.Device].GetProperty("wanted").GetBoolean();

    private Task Publish(Keyed who) => Is(app.Call(HttpMethod.Put, "/api/keys/package", new { keyPackage = Keyed.B64(90, 5) }, who.Cookie), HttpStatusCode.NoContent);

    /// <summary>This device's session was last used this many days ago.</summary>
    private async Task LastUsed(Keyed who, double daysAgo)
    {
        await using var db = app.Db.NewContext();
        var at = app.Clock.Now.AddDays(-daysAgo);
        await db.Sessions.Where(s => db.Devices.Any(d => d.Id == who.Device && d.SessionId == s.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.LastSeenAt, at), Ct);
    }

    [Fact]
    [Trait("Requirement", "E2E-36")]
    public async Task A_member_of_a_group_is_given_every_members_public_keys_and_nobody_else_is()
    {
        var t = await Group();
        var stranger = await Keyed.Make(app);
        await Is(app.Call(HttpMethod.Get, $"/api/keys/chats/{t.Chat}", cookie: stranger.Cookie), HttpStatusCode.NotFound);

        var keys = await t.B.ChatKeys(app, t.Chat);
        Assert.Equal(t.People.Order(), keys.GetProperty("people").EnumerateArray().Select(p => p.GetProperty("id").GetGuid()).Order());
        Assert.Equal(t.Devices.Order(), Devices(keys).Keys.Order());
        Assert.Equal(0, keys.GetProperty("number").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "E2E-35")]
    public async Task A_first_step_is_refused_unless_it_is_for_members_its_maker_among_them_with_only_their_devices()
    {
        var t = await Group();
        var stranger = await Keyed.Make(app);
        await Is(stranger.Step(app, t.Chat, 1, [stranger.Device], people: [stranger.User.Id]), HttpStatusCode.NotFound);
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device], people: [t.B.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device], people: [t.A.User.Id, stranger.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device, t.B.Device], people: [t.A.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 1, [t.B.Device], people: t.People), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device], people: [t.A.User.Id, t.A.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        Assert.Equal(0, (await t.A.ChatKeys(app, t.Chat)).GetProperty("number").GetInt32());
        // A friend's chat says who it is for by itself.
        var other = await Friend(t);
        var direct = await app.OpenChat(t.A.Cookie, other.User.GomId);
        await Is(t.A.Step(app, direct, 1, [t.A.Device], people: [t.A.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
    }

    [Fact]
    [Trait("Requirement", "E2E-35")]
    public async Task Someone_the_last_step_did_not_list_cannot_make_one()
    {
        var t = await Keys();
        var d = await Friend(t);
        await Add(t, d);
        await Is(d.Step(app, t.Chat, 2, [.. t.Devices, d.Device], 2, people: [.. t.People, d.User.Id]), HttpStatusCode.Forbidden, "not_allowed");
        await Is(t.B.Step(app, t.Chat, 2, [.. t.Devices, d.Device], 2, people: [.. t.People, d.User.Id]), HttpStatusCode.NoContent);
        await Is(d.Step(app, t.Chat, 3, [.. t.Devices, d.Device], 3, people: [.. t.People, d.User.Id]), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-91")]
    public async Task A_member_is_given_only_the_steps_from_when_they_joined()
    {
        var t = await Keys();
        await Is(t.A.Step(app, t.Chat, 2, t.Devices, 2, people: t.People), HttpStatusCode.NoContent);
        var d = await Friend(t);
        await Add(t, d);
        var keys = await d.ChatKeys(app, t.Chat);
        Assert.Equal((3, Array.Empty<int>()), (keys.GetProperty("from").GetInt32(), Numbers(keys)));
        Assert.Equal(new[] { 1, 2 }, Numbers(await t.A.ChatKeys(app, t.Chat)));

        await Publish(d);
        var body = new { suite = 7, commit = Keyed.B64(50, 3), groupInfo = Keyed.B64(80, 3), devices = (Guid[])[.. t.Devices, d.Device],
            people = (Guid[])[.. t.People, d.User.Id], welcome = Keyed.B64(70, 9), added = new[] { d.Device } };
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/3", body, t.A.Cookie), HttpStatusCode.NoContent);
        keys = await d.ChatKeys(app, t.Chat);
        Assert.Equal(new[] { 3 }, Numbers(keys));
        Assert.Equal(3, keys.GetProperty("welcome").GetProperty("number").GetInt32());

        // Out and back in: the welcome and the steps from before are not theirs any more.
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/{d.User.Id}", cookie: t.A.Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Get, $"/api/keys/chats/{t.Chat}", cookie: d.Cookie), HttpStatusCode.NotFound);
        await Add(t, d);
        keys = await d.ChatKeys(app, t.Chat);
        Assert.Equal((4, Array.Empty<int>(), JsonValueKind.Null), (keys.GetProperty("from").GetInt32(), Numbers(keys), keys.GetProperty("welcome").ValueKind));
    }

    [Fact]
    [Trait("Requirement", "E2E-91")]
    public async Task A_device_joining_by_itself_changes_neither_who_is_listed_nor_anyone_elses_place()
    {
        var t = await Keys();
        var d = await Friend(t);
        await Add(t, d);
        var second = await t.B.Another(app);
        await Is(second.Step(app, t.Chat, 2, [.. t.Devices, second.Device], 2, people: [.. t.People, d.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(second.Step(app, t.Chat, 2, [.. t.Devices, second.Device], 2, people: [t.A.User.Id, t.B.User.Id]), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(second.Step(app, t.Chat, 2, [.. t.Devices, second.Device, d.Device], 2, people: t.People), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(second.Step(app, t.Chat, 2, [.. t.Devices, second.Device], 2, people: t.People), HttpStatusCode.NoContent);
    }

    [Theory]
    [Trait("Requirement", "E2E-37")]
    [Trait("Requirement", "E2E-85")]
    [InlineData("added")]
    [InlineData("left")]
    [InlineData("removed")]
    [InlineData("deleted")]
    public async Task Nothing_is_sent_after_someone_comes_or_goes_until_a_step_follows(string change)
    {
        var t = await Keys();
        await Is(Send(t.A, t.Chat, 1), HttpStatusCode.OK);
        var (people, devices) = (t.People, t.Devices);
        if (change == "added")
        {
            await Add(t, await Friend(t));
        }
        else
        {
            await Is(change switch
            {
                "left" => app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/me", cookie: t.C.Cookie),
                "removed" => app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/{t.C.User.Id}", cookie: t.A.Cookie),
                _ => app.Call(HttpMethod.Delete, "/api/me", new { gomId = t.C.User.GomId, password = AppFixture.Password }, t.C.Cookie),
            }, HttpStatusCode.NoContent);
        }
        Assert.True(Stale(await t.A.ChatKeys(app, t.Chat)));
        await Is(Send(t.A, t.Chat, 1), HttpStatusCode.Conflict, "keys_stale");

        if (change != "added")
        {
            // Someone gone cannot stay on the list, and a step that only joins does not clear them off it.
            await Is(t.A.Step(app, t.Chat, 2, devices, 2, people: people), HttpStatusCode.BadRequest, "invalid_key_data");
            var second = await t.B.Another(app);
            await Is(second.Step(app, t.Chat, 2, [.. devices, second.Device], 2, people: people), HttpStatusCode.NoContent);
            Assert.True(Stale(await t.A.ChatKeys(app, t.Chat)));
            (people, devices) = ([t.A.User.Id, t.B.User.Id], [t.A.Device, t.B.Device, second.Device]);
        }
        var number = (await t.A.ChatKeys(app, t.Chat)).GetProperty("number").GetInt32() + 1;
        await Is(t.A.Step(app, t.Chat, number, devices, 3, people: people), HttpStatusCode.NoContent);
        Assert.False(Stale(await t.A.ChatKeys(app, t.Chat)));
        await Is(Send(t.A, t.Chat, number), HttpStatusCode.OK);
    }

    [Fact]
    [Trait("Requirement", "E2E-37")]
    public async Task A_device_or_person_not_yet_in_a_groups_keys_blocks_nothing_but_a_removed_one_in_them_does()
    {
        var t = await Group();
        await Is(t.A.Step(app, t.Chat, 1, [t.A.Device, t.B.Device], people: [t.A.User.Id, t.B.User.Id]), HttpStatusCode.NoContent);
        await Publish(t.C);
        Assert.False(Stale(await t.A.ChatKeys(app, t.Chat)));
        await Is(Send(t.A, t.Chat, 1), HttpStatusCode.OK);

        await Is(app.Call(HttpMethod.Delete, "/api/session", cookie: t.B.Cookie), HttpStatusCode.NoContent);
        Assert.True(Stale(await t.A.ChatKeys(app, t.Chat)));
        await Is(Send(t.A, t.Chat, 1), HttpStatusCode.Conflict, "keys_stale");
    }

    [Fact]
    [Trait("Requirement", "E2E-38")]
    [Trait("Requirement", "MSG-23")]
    public async Task An_encrypted_group_message_is_stored_sealed_with_only_real_mentions_beside_it()
    {
        var t = await Group();
        await Is(Send(t.A, t.Chat, 1), HttpStatusCode.Conflict, "keys_stale");
        await Is(t.A.Step(app, t.Chat, 1, t.Devices, people: t.People), HttpStatusCode.NoContent);
        var stranger = await Keyed.Make(app);

        using var named = await Send(t.A, t.Chat, 1, new[] { t.B.User.Id, t.A.User.Id, stranger.User.Id });
        Assert.Equal(HttpStatusCode.OK, named.StatusCode);
        var sent = await AppFixture.Json(named);
        Assert.Equal(("", 1), (sent.GetProperty("body").GetString(), sent.GetProperty("sealed").GetProperty("keyNumber").GetInt32()));
        using var all = await Send(t.A, t.Chat, 1, true);
        Assert.Equal(HttpStatusCode.OK, all.StatusCode);

        await using var db = app.Db.NewContext();
        var stored = await db.Messages.Where(m => m.ConversationId == t.Chat && m.Notice == null).OrderBy(m => m.Seq).ToListAsync(Ct);
        Assert.Equal(new[] { t.B.User.Id }, stored[0].Mentions);
        Assert.Equal((false, true), (stored[0].MentionsAll, stored[1].MentionsAll));
        Assert.All(stored, m => Assert.Equal(("", true), (m.Body, m.Ciphertext != null)));
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    [Trait("Requirement", "MSG-23")]
    public async Task A_sealed_edit_is_taken_in_a_group_under_keys_that_are_in_date_with_only_real_mentions()
    {
        var t = await Keys();
        using var said = await Send(t.A, t.Chat, 1);
        var message = (await AppFixture.Json(said)).GetProperty("id").GetGuid();
        var stranger = await Keyed.Make(app);
        Task<HttpResponseMessage> Edit(int keyNumber, int revision, byte fill) => app.Call(HttpMethod.Patch, $"/api/conversations/{t.Chat}/messages/{message}", new
        {
            @sealed = new { keyNumber, ciphertext = Keyed.B64(48, fill), signature = Keyed.B64(64, fill), revision },
            mentions = new[] { t.C.User.Id, stranger.User.Id }, mentionsAll = true,
        }, t.A.Cookie);

        await Is(Edit(1, 1, 4), HttpStatusCode.NoContent);
        await using (var db = app.Db.NewContext())
        {
            var stored = await db.Messages.SingleAsync(m => m.Id == message, Ct);
            Assert.Equal(new[] { t.C.User.Id }, stored.Mentions);
            Assert.Equal((1, true), (stored.Revision, stored.MentionsAll));
        }
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/{t.C.User.Id}", cookie: t.A.Cookie), HttpStatusCode.NoContent);
        await Is(Edit(1, 2, 5), HttpStatusCode.Conflict, "keys_stale");
    }

    [Fact]
    [Trait("Requirement", "E2E-96")]
    public async Task A_sealed_reaction_is_taken_in_a_group_under_keys_that_are_in_date()
    {
        var t = await Keys();
        using var said = await Send(t.A, t.Chat, 1);
        var message = (await AppFixture.Json(said)).GetProperty("id").GetGuid();
        Task<HttpResponseMessage> React(Keyed who, byte fill) => app.Call(HttpMethod.Put, $"/api/conversations/{t.Chat}/messages/{message}/reaction",
            new { keyNumber = 1, @sealed = Keyed.B64(44, fill), signature = Keyed.B64(64, fill) }, who.Cookie);

        await Is(React(t.B, 4), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/me", cookie: t.C.Cookie), HttpStatusCode.NoContent);
        await Is(React(t.B, 5), HttpStatusCode.Conflict, "keys_stale");
    }

    [Fact]
    [Trait("Requirement", "NOT-2")]
    [Trait("Requirement", "MSG-23")]
    public async Task A_browser_opening_a_groups_message_is_told_who_wrote_and_how_to_say_it_was_named()
    {
        var t = await Keys();
        using var browser = new FakeBrowser();
        await Is(app.Call(HttpMethod.Put, "/api/push", browser.Subscription("words"), t.B.Cookie), HttpStatusCode.NoContent);
        async Task<JsonElement> Pushed(object? more, int before)
        {
            await Is(Send(t.A, t.Chat, 1, more), HttpStatusCode.OK);
            return browser.Read((await app.Push.Next(browser.Endpoint, already: before)).Body).GetProperty("sealed");
        }
        static string? Said(JsonElement open, string name) => open.TryGetProperty(name, out var said) ? said.GetString() : null;
        var name = t.A.User.DisplayName;

        var plain = await Pushed(null, 0);
        Assert.Equal(($"{name}: ", null, null), (Said(plain, "plain"), Said(plain, "lead"), Said(plain, "named")));
        var you = await Pushed(new[] { t.B.User.Id }, 1);
        Assert.Equal(($"{name}: ", $"{name} đã nhắc đến bạn: ", "you"), (Said(you, "plain"), Said(you, "lead"), Said(you, "named")));
        var all = await Pushed(true, 2);
        Assert.Equal(($"{name} nhắc mọi người: ", "all"), (Said(all, "lead"), Said(all, "named")));
    }

    [Fact]
    [Trait("Requirement", "E2E-87")]
    public async Task At_most_five_devices_of_a_person_are_wanted_those_in_the_keys_first_and_none_unused_for_30_days()
    {
        var t = await Keys();
        var others = new List<Keyed>();
        for (var i = 0; i < 5; i++)
        {
            others.Add(await t.B.Another(app));
        }
        // Publishing is a use of the session, so the times are set after it.
        await Publish(others[0]);
        await Publish(others[4]);
        for (var i = 0; i < 5; i++) await LastUsed(others[i], 5 - i);
        // The one in the keys is wanted however long ago it was used, up to the 30 days; of the rest, the latest used.
        await LastUsed(t.B, 29);
        var keys = await t.A.ChatKeys(app, t.Chat);
        Assert.True(Wanted(keys, t.B));
        Assert.Equal(new[] { false, true, true, true, true }, others.Select(d => Wanted(keys, d)));
        // A package is given only for a device a step is to add.
        Assert.Equal((Keyed.B64(90, 5), JsonValueKind.Null),
            (Devices(keys)[others[4].Device].GetProperty("keyPackage").GetString(), Devices(keys)[others[0].Device].GetProperty("keyPackage").ValueKind));

        await LastUsed(t.B, 31);
        keys = await t.A.ChatKeys(app, t.Chat);
        Assert.False(Wanted(keys, t.B));
        Assert.True(Wanted(keys, others[0]));
        // Unused, it blocks nothing.
        Assert.False(Stale(keys));
    }

    [Fact]
    [Trait("Requirement", "E2E-87")]
    public async Task A_session_that_only_ended_keeps_its_device_wanted_and_one_whose_row_is_gone_does_not()
    {
        var t = await Keys();
        await using var db = app.Db.NewContext();
        await db.Sessions.Where(s => db.Devices.Any(d => d.Id == t.B.Device && d.SessionId == s.Id))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, app.Clock.Now), Ct);
        await db.Devices.Where(d => d.Id == t.C.Device).ExecuteUpdateAsync(s => s.SetProperty(d => d.SessionId, (Guid?)null), Ct);
        var keys = await t.A.ChatKeys(app, t.Chat);
        Assert.True(Wanted(keys, t.B));
        Assert.False(Wanted(keys, t.C));
    }

    [Fact]
    [Trait("Requirement", "E2E-87")]
    public async Task A_step_that_would_hold_six_devices_of_a_person_is_refused()
    {
        var t = await Keys();
        var others = new List<Keyed>();
        for (var i = 0; i < 5; i++) others.Add(await t.B.Another(app));
        Guid[] six = [.. t.Devices, .. others.Select(d => d.Device)];
        await Is(t.A.Step(app, t.Chat, 2, six, 2, people: t.People), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(t.A.Step(app, t.Chat, 2, six[..^1], 2, people: t.People), HttpStatusCode.NoContent);
        await Is(others[4].Step(app, t.Chat, 3, six, 3, people: t.People), HttpStatusCode.BadRequest, "invalid_key_data");
    }

    // no requirement: sizes are checked before anything is kept
    [Fact]
    public async Task A_step_takes_a_megabyte_of_each_part_and_no_more()
    {
        var t = await Group();
        const int most = 1 << 20;
        object Step(int size) => new { suite = 7, groupInfo = Keyed.B64(size, 1), devices = new[] { t.A.Device }, people = new[] { t.A.User.Id } };
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/1", Step(most + 1), t.A.Cookie), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/1", Step(most), t.A.Cookie), HttpStatusCode.NoContent);
    }

    // no requirement: the new rows go with their group
    [Fact]
    public async Task A_group_with_keys_can_still_be_disbanded()
    {
        var t = await Keys();
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}", cookie: t.A.Cookie), HttpStatusCode.NoContent);
        await app.PurgeClosedGroups();
        await using var db = app.Db.NewContext();
        Assert.False(await db.ChatKeys.AnyAsync(c => c.ConversationId == t.Chat, Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-37")]
    public async Task A_device_retired_while_in_the_keys_puts_them_out_of_date()
    {
        var t = await Keys();
        await Is(app.Call(HttpMethod.Put, $"/api/keys/devices/{Guid.NewGuid()}", new { accountKey = Keyed.B64(32, 1), publicKey = Keyed.B64(32, 2), certificate = Keyed.B64(64, 2) }, t.B.Cookie),
            HttpStatusCode.NoContent);
        Assert.True(Stale(await t.A.ChatKeys(app, t.Chat)));
    }

    [Fact]
    [Trait("Requirement", "E2E-85")]
    public async Task Keys_stay_out_of_date_while_someone_gone_is_still_on_the_list()
    {
        var t = await Keys();
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{t.Chat}/members/me", cookie: t.C.Cookie), HttpStatusCode.NoContent);
        var second = await t.B.Another(app);
        // No device of the one gone is in this step, so only the list says they were there.
        await Is(second.Step(app, t.Chat, 2, [t.A.Device, t.B.Device, second.Device], 2, people: t.People), HttpStatusCode.NoContent);
        Assert.True(Stale(await t.A.ChatKeys(app, t.Chat)));
    }

    [Theory]
    [Trait("Requirement", "E2E-37")]
    [InlineData("removed")]
    [InlineData("retired")]
    public async Task A_device_no_longer_in_use_leaves_a_one_to_one_chats_keys_in_date(string how)
    {
        var (a, b, chat) = await Keyed.Pair(app);
        var second = await b.Another(app);
        await Publish(second);
        await Is(a.Step(app, chat, 1, [a.Device, b.Device]), HttpStatusCode.NoContent);
        Assert.True(Stale(await a.ChatKeys(app, chat)));
        await Is(how == "removed"
            ? app.Call(HttpMethod.Delete, "/api/session", cookie: second.Cookie)
            : app.Call(HttpMethod.Put, $"/api/keys/devices/{Guid.NewGuid()}", new { accountKey = Keyed.B64(32, 1), publicKey = Keyed.B64(32, 3), certificate = Keyed.B64(64, 3) }, second.Cookie),
            HttpStatusCode.NoContent);
        Assert.False(Stale(await a.ChatKeys(app, chat)));
    }

    // no requirement: a new start from before someone joined is not theirs to follow
    [Fact]
    public async Task One_who_joined_after_a_new_start_is_not_told_of_it()
    {
        var t = await Keys();
        await Is(app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/2",
            new { suite = 7, restart = true, groupInfo = Keyed.B64(80, 2), devices = new[] { t.A.Device }, people = t.People }, t.A.Cookie), HttpStatusCode.NoContent);
        var d = await Friend(t);
        await Add(t, d);
        Assert.Equal(JsonValueKind.Null, (await d.ChatKeys(app, t.Chat)).GetProperty("restart").ValueKind);
        Assert.Equal(2, (await t.B.ChatKeys(app, t.Chat)).GetProperty("restart").GetProperty("number").GetInt32());
    }

    // no requirement: who is added, and the welcome for them, come together and are among the step's own devices
    [Fact]
    public async Task A_step_that_adds_without_a_welcome_welcomes_nobody_or_adds_a_device_it_does_not_hold_is_refused()
    {
        var t = await Keys();
        var second = await t.B.Another(app);
        Task<HttpResponseMessage> Step(Guid[] devices, Guid[]? added, string? welcome) => app.Call(HttpMethod.Put, $"/api/keys/chats/{t.Chat}/steps/2",
            new { suite = 7, commit = Keyed.B64(50, 2), groupInfo = Keyed.B64(80, 2), devices, people = t.People, added, welcome }, t.A.Cookie);

        await Is(Step([.. t.Devices, second.Device], [second.Device], null), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Step(t.Devices, null, Keyed.B64(70, 9)), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Step(t.Devices, [second.Device], Keyed.B64(70, 9)), HttpStatusCode.BadRequest, "invalid_key_data");
        Assert.Equal(1, (await t.A.ChatKeys(app, t.Chat)).GetProperty("number").GetInt32());
    }

    // no requirement: the other devices learn of a step at once rather than at their next read
    [Fact]
    public async Task A_step_is_told_to_the_members_open_pages()
    {
        var t = await Group();
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={t.B.Cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var ws = await client.ConnectAsync(new Uri("ws://localhost/ws"), Ct);
        var buffer = new byte[65536];
        async Task<JsonElement> Next()
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var r = await ws.ReceiveAsync(buffer, cts.Token);
            return JsonDocument.Parse(buffer.AsMemory(0, r.Count)).RootElement.Clone();
        }
        Assert.Equal("ready", (await Next()).GetProperty("t").GetString());
        await Is(t.A.Step(app, t.Chat, 1, t.Devices, people: t.People), HttpStatusCode.NoContent);
        JsonElement frame;
        do frame = await Next(); while (frame.GetProperty("t").GetString() != "keys");
        Assert.Equal(t.Chat, frame.GetProperty("c").GetGuid());
    }
}

public sealed class EncryptionAppNoticeFixture : CallFixture
{
    protected override void Settings(Microsoft.AspNetCore.Hosting.IWebHostBuilder b)
    {
        base.Settings(b);
        b.UseSetting("Encryption:Enabled", "true");
    }
}

/// <summary>What the Android app is told of a group's message (docs/requirements.md, E2E).</summary>
public class EncryptionGroupNoticeTests(EncryptionAppNoticeFixture app) : IClassFixture<EncryptionAppNoticeFixture>
{
    [Fact]
    // no requirement: the server's flag for the released web-view app, which can seal nothing
    public async Task A_notification_of_a_group_offers_no_reply_keys_or_not()
    {
        var a = await Keyed.Make(app);
        var (b, cb) = await app.Member();
        await app.Befriend(a.User, b);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, a.Cookie);
        var group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        // Said before groups took nothing readable.
        var message = Guid.NewGuid();
        await using var db = app.Db.NewContext();
        var seq = await db.Conversations.Where(x => x.Id == group).Select(x => x.LastSeq).SingleAsync(TestContext.Current.CancellationToken) + 1;
        await db.Conversations.Where(x => x.Id == group).ExecuteUpdateAsync(x => x.SetProperty(g => g.LastSeq, seq), TestContext.Current.CancellationToken);
        db.Messages.Add(new Message { Id = message, ConversationId = group, Seq = seq, SenderId = a.User.Id, ClientId = Guid.NewGuid(), Body = "trước", CreatedAt = app.Clock.Now });
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        async Task<bool> NoReply()
        {
            using var r = await app.Call(HttpMethod.Get, $"/api/push/notice?c={group}&m={message}", cookie: cb);
            return (await AppFixture.Json(r)).GetProperty("noReply").GetBoolean();
        }
        Assert.True(await NoReply());
        using (var step = await a.Step(app, group, 1, [a.Device], people: [a.User.Id])) Assert.Equal(HttpStatusCode.NoContent, step.StatusCode);
        Assert.True(await NoReply());
    }
}
