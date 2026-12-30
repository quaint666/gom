using System.Net;
using System.Net.WebSockets;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Gom.Tests;

/// <summary>A group's audio rooms, the server's half (docs/requirements.md, THR). The phones are fakes: no audio is tested here.</summary>
public class RoomTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Put = HttpMethod.Put, Patch = HttpMethod.Patch, Delete = HttpMethod.Delete;
    private const string Head = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    private const string Direct = "a=candidate:1 1 udp 1 192.0.2.7 5000 typ host\r\n";
    private const string Relayed = "a=candidate:2 1 udp 1 198.51.100.4 6000 typ relay raddr 0.0.0.0 rport 0\r\n";
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private sealed record Person(User User, string Cookie);

    /// <summary>A leads a group with the others.</summary>
    private async Task<(Guid Group, Person[] People)> Group(int count = 3)
    {
        var people = new List<Person>();
        for (var i = 0; i < count; i++)
        {
            var (user, cookie) = await app.Member();
            people.Add(new Person(user, cookie));
            if (i > 0) await app.Befriend(people[0].User, user);
        }
        var made = await Is(app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = people.Skip(1).Take(4).Select(p => p.User.GomId) }, people[0].Cookie), HttpStatusCode.OK);
        var group = made.GetProperty("id").GetGuid();
        // A group in the tests holds five (Chat:MaxGroupMembers); the others a room test needs are put in directly.
        await using var db = app.Db.NewContext();
        foreach (var p in people.Skip(5)) db.Members.Add(new ConversationMember { ConversationId = group, UserId = p.User.Id, JoinedAt = app.Clock.Now });
        await db.SaveChangesAsync(Ct);
        return (group, people.ToArray());
    }

    private static async Task<JsonElement> Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        var json = r.Content.Headers.ContentType?.MediaType == "application/json" ? await AppFixture.Json(r) : default;
        if (error is not null) Assert.Equal(error, json.GetProperty("error").GetString());
        return json;
    }

    private async Task<Guid> Room(Guid group, Person who, string name = "Bếp") =>
        (await Is(app.Call(Post, $"/api/conversations/{group}/rooms", new { name }, who.Cookie), HttpStatusCode.OK)).GetProperty("id").GetGuid();

    private Task<JsonElement> Join(Guid room, Person who) => Is(app.Call(Post, $"/api/rooms/{room}/join", cookie: who.Cookie), HttpStatusCode.OK);

    private async Task<JsonElement[]> Rooms(Guid group, Person who) =>
        (await Is(app.Call(Get, $"/api/conversations/{group}/rooms", cookie: who.Cookie), HttpStatusCode.OK)).GetProperty("rooms").EnumerateArray().ToArray();

    private async Task<Guid[]> Inside(Guid group, Guid room, Person who) =>
        (await Rooms(group, who)).Single(r => r.GetProperty("id").GetGuid() == room).GetProperty("people").EnumerateArray().Select(p => p.GetProperty("id").GetGuid()).ToArray();

    private Task<HttpResponseMessage> Signal(Guid room, Person from, Person to, string sdp = Head) =>
        app.Call(Post, $"/api/rooms/{room}/signal", new { to = to.User.Id, type = "offer", sdp }, from.Cookie);

    private async Task Sweep()
    {
        using var scope = app.Factory.Services.CreateScope();
        var services = app.Factory.Services;
        await CallSweeper.RunOnce(scope.ServiceProvider.GetRequiredService<GomDbContext>(), services.GetRequiredService<CallRelay>(),
            scope.ServiceProvider.GetRequiredService<LiveDelivery>(), services.GetRequiredService<Gom.Web.Push.PushQueue>(), app.Clock.GetUtcNow(), services.GetRequiredService<IOptions<CallOptions>>().Value, Ct);
    }

    /// <summary>Time passes, with these devices saying they are still there as it does.</summary>
    private async Task Pass(TimeSpan time, Guid room, params Person[] still)
    {
        for (var passed = TimeSpan.Zero; passed < time; passed += TimeSpan.FromSeconds(30))
        {
            app.Clock.Advance(TimeSpan.FromSeconds(30));
            foreach (var p in still) await app.Call(Post, $"/api/rooms/{room}/alive", cookie: p.Cookie);
            await Sweep();
        }
    }

    private static async Task<JsonElement> Frame(WebSocket ws, string type)
    {
        for (var i = 0; i < 20; i++)
        {
            var frame = await CallFixture.Next(ws);
            if (frame.GetProperty("t").GetString() == type) return frame;
        }
        throw new InvalidOperationException($"no {type} frame");
    }

    [Fact]
    [Trait("Requirement", "THR-7")]
    public async Task Any_member_makes_a_room_under_a_name_and_nobody_outside_the_group_sees_it()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[1], "Bếp");
        Assert.Equal("Bếp", Assert.Single(await Rooms(group, p[2])).GetProperty("name").GetString());
        await Is(app.Call(Post, $"/api/conversations/{group}/rooms", new { name = "  " }, p[1].Cookie), HttpStatusCode.BadRequest, "invalid_name");

        var (_, outsider) = await app.Member();
        await Is(app.Call(Get, $"/api/conversations/{group}/rooms", cookie: outsider), HttpStatusCode.NotFound);
        await Is(app.Call(Post, $"/api/rooms/{room}/join", cookie: outsider), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "THR-2")]
    public async Task A_group_has_as_many_rooms_as_are_made()
    {
        var (group, p) = await Group();
        foreach (var name in new[] { "Bếp", "Học", "Vườn" }) await Room(group, p[0], name);
        Assert.Equal(["Bếp", "Học", "Vườn"], (await Rooms(group, p[1])).Select(r => r.GetProperty("name").GetString()));
    }

    [Fact]
    [Trait("Requirement", "THR-7")]
    public async Task Its_maker_or_the_leader_renames_or_deletes_a_room_only_while_it_is_empty()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[1]);
        await Is(app.Call(Patch, $"/api/rooms/{room}", new { name = "Học" }, p[2].Cookie), HttpStatusCode.Forbidden, "not_allowed");
        await Is(app.Call(Delete, $"/api/rooms/{room}", cookie: p[2].Cookie), HttpStatusCode.Forbidden, "not_allowed");
        await Is(app.Call(Patch, $"/api/rooms/{room}", new { name = "Học" }, p[1].Cookie), HttpStatusCode.NoContent);
        await Join(room, p[2]);
        await Is(app.Call(Patch, $"/api/rooms/{room}", new { name = "Ngủ" }, p[0].Cookie), HttpStatusCode.Conflict, "room_not_empty");
        await Is(app.Call(Delete, $"/api/rooms/{room}", cookie: p[0].Cookie), HttpStatusCode.Conflict, "room_not_empty");
        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[2].Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(Delete, $"/api/rooms/{room}", cookie: p[0].Cookie), HttpStatusCode.NoContent);
        Assert.Empty(await Rooms(group, p[0]));
    }

    [Fact]
    [Trait("Requirement", "THR-3")]
    public async Task A_room_holds_six_and_the_seventh_is_told_it_is_full()
    {
        var (group, p) = await Group(7);
        var room = await Room(group, p[0]);
        for (var i = 0; i < 6; i++) Assert.Equal(i, (await Join(room, p[i])).GetProperty("people").GetArrayLength());
        await Is(app.Call(Post, $"/api/rooms/{room}/join", cookie: p[6].Cookie), HttpStatusCode.Conflict, "room_full");
        // One already in it may come in again.
        await Join(room, p[0]);
        Assert.Equal(6, (await Inside(group, room, p[6])).Length);
    }

    [Fact]
    [Trait("Requirement", "THR-7")]
    public async Task A_person_is_in_one_room_at_a_time_and_a_second_device_takes_over()
    {
        var (group, p) = await Group();
        var kitchen = await Room(group, p[0], "Bếp");
        var study = await Room(group, p[0], "Học");
        await Join(kitchen, p[1]);
        using var laptop = await app.Page(p[1].Cookie);
        var phone = new Person(p[1].User, await app.SignIn(p[1].User.GomId, userAgent: "Phone"));

        await Join(study, phone);

        var over = await Frame(laptop, "roomOver");
        Assert.Equal((kitchen, "elsewhere"), (over.GetProperty("r").GetGuid(), over.GetProperty("why").GetString()));
        Assert.Empty(await Inside(group, kitchen, p[0]));
        Assert.Equal([p[1].User.Id], await Inside(group, study, p[0]));
        await Is(app.Call(Post, $"/api/rooms/{kitchen}/alive", cookie: p[1].Cookie), HttpStatusCode.Forbidden, "not_in_room");
    }

    [Fact]
    [Trait("Requirement", "THR-8")]
    public async Task A_person_alone_for_ten_minutes_is_taken_out_and_company_starts_the_count_again()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[0]);
        await Pass(TimeSpan.FromMinutes(9), room, p[0]);
        await Join(room, p[1]);
        await Pass(TimeSpan.FromMinutes(2), room, p[0], p[1]);
        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[1].Cookie), HttpStatusCode.NoContent);
        await Pass(TimeSpan.FromMinutes(9), room, p[0]);
        Assert.Equal([p[0].User.Id], await Inside(group, room, p[2]));

        await Pass(TimeSpan.FromMinutes(2), room, p[0]);
        Assert.Empty(await Inside(group, room, p[2]));
    }

    [Fact]
    [Trait("Requirement", "THR-8")]
    public async Task A_device_gone_silent_is_taken_out()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[0]);
        await Join(room, p[1]);
        await Pass(TimeSpan.FromMinutes(2), room, p[0]);
        Assert.Equal([p[0].User.Id], await Inside(group, room, p[2]));
    }

    [Fact]
    [Trait("Requirement", "THR-8")]
    public async Task Someone_removed_from_the_group_is_out_of_its_room_at_once()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[1]);
        using var page = await app.Page(p[1].Cookie);

        await Is(app.Call(Delete, $"/api/conversations/{group}/members/{p[1].User.Id}", cookie: p[0].Cookie), HttpStatusCode.NoContent);

        Assert.Equal("out", (await Frame(page, "roomOver")).GetProperty("why").GetString());
        Assert.Empty(await Inside(group, room, p[0]));
    }

    [Fact]
    [Trait("Requirement", "THR-3")]
    public async Task An_offer_reaches_only_the_device_that_is_in_the_room()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[0]);
        using var inRoom = await app.Page(p[0].Cookie);
        await Join(room, p[1]);

        await Is(Signal(room, p[1], p[0], Head + Direct + Relayed), HttpStatusCode.NoContent);

        var frame = await Frame(inRoom, "room");
        Assert.Equal((room, p[1].User.Id, "offer", false), (frame.GetProperty("r").GetGuid(), frame.GetProperty("from").GetGuid(), frame.GetProperty("type").GetString(), frame.GetProperty("relayOnly").GetBoolean()));
        Assert.Equal(Head + Direct + Relayed, frame.GetProperty("sdp").GetString());
        // Not from someone outside the room, and not to them.
        await Is(Signal(room, p[2], p[0]), HttpStatusCode.Forbidden, "not_in_room");
        await Is(Signal(room, p[1], p[2]), HttpStatusCode.Conflict, "not_in_room");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    [Trait("Requirement", "THR-9")]
    public async Task A_blocked_pair_get_only_the_relays_address_of_each_other(bool newcomerBlocked)
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        var (blocker, blocked) = newcomerBlocked ? (p[1], p[2]) : (p[2], p[1]);
        await using (var db = app.Db.NewContext())
        {
            db.Blocks.Add(new Block { BlockerId = blocker.User.Id, BlockedId = blocked.User.Id, CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }
        await Join(room, p[1]);
        using var page = await app.Page(p[1].Cookie);
        var there = Assert.Single((await Join(room, p[2])).GetProperty("people").EnumerateArray().ToArray());

        Assert.True(there.GetProperty("relayOnly").GetBoolean());
        // Only the one who blocked is told who it is.
        Assert.Equal(blocker == p[2], there.GetProperty("youBlocked").GetBoolean());
        await Is(Signal(room, p[2], p[1], Head + Direct + Relayed), HttpStatusCode.NoContent);
        var frame = await Frame(page, "room");
        Assert.True(frame.GetProperty("relayOnly").GetBoolean());
        Assert.Equal(Head + Relayed, frame.GetProperty("sdp").GetString());
    }

    [Fact]
    [Trait("Requirement", "THR-9")]
    public async Task A_blocked_pair_get_no_address_of_their_own_in_any_line_of_the_offer()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await using (var db = app.Db.NewContext())
        {
            db.Blocks.Add(new Block { BlockerId = p[1].User.Id, BlockedId = p[2].User.Id, CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }
        await Join(room, p[1]);
        using var page = await app.Page(p[1].Cookie);
        await Join(room, p[2]);

        await Is(Signal(room, p[2], p[1], Head + "c=IN IP4 192.0.2.7\r\na=rtcp:5000 IN IP4 192.0.2.7\r\n"
            + "a=candidate:3 1 udp 1 198.51.100.4 6000 typ relay raddr 192.0.2.7 rport 5000\r\n"), HttpStatusCode.NoContent);

        var sdp = (await Frame(page, "room")).GetProperty("sdp").GetString()!;
        Assert.DoesNotContain("192.0.2.7", sdp);
        Assert.Equal(Head + "c=IN IP4 0.0.0.0\r\na=candidate:3 1 udp 1 198.51.100.4 6000 typ relay raddr 0.0.0.0 rport 0\r\n", sdp);
    }

    [Fact]
    [Trait("Requirement", "THR-9")]
    public async Task A_call_to_someone_in_a_room_gets_busy()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        var chat = await app.OpenChat(p[0].Cookie, p[1].User.GomId);
        await app.App(p[0].Cookie);
        await app.App(p[1].Cookie);
        await Join(room, p[1]);

        var call = await Is(app.Call(Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Head, v = CallEndpoints.ProtocolVersion }, p[0].Cookie), HttpStatusCode.OK);

        Assert.Equal(("ended", "busy"), (call.GetProperty("state").GetString(), call.GetProperty("outcome").GetString()));
        Assert.Equal([p[1].User.Id], await Inside(group, room, p[2]));
    }

    [Fact]
    [Trait("Requirement", "THR-19")]
    public async Task Calling_leaves_ones_own_room_and_no_room_is_joined_during_a_call()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        var chat = await app.OpenChat(p[0].Cookie, p[1].User.GomId);
        await app.App(p[0].Cookie);
        await app.App(p[1].Cookie);
        await Join(room, p[1]);

        await Is(app.Call(Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Head, v = CallEndpoints.ProtocolVersion }, p[1].Cookie), HttpStatusCode.OK);
        Assert.Empty(await Inside(group, room, p[2]));
        await Is(app.Call(Post, $"/api/rooms/{room}/join", cookie: p[1].Cookie), HttpStatusCode.Conflict, "in_call");
    }

    [Fact]
    [Trait("Requirement", "THR-19")]
    public async Task Answering_a_call_takes_you_out_of_your_room()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        var chat = await app.OpenChat(p[0].Cookie, p[1].User.GomId);
        await app.App(p[0].Cookie);
        await app.App(p[1].Cookie);
        var call = await Is(app.Call(Post, "/api/calls", new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Head, v = CallEndpoints.ProtocolVersion }, p[0].Cookie), HttpStatusCode.OK);
        // In a room while their phone is already ringing: joined first, as joining while rung is refused.
        await using (var db = app.Db.NewContext())
        {
            db.RoomParties.Add(new RoomParty { UserId = p[1].User.Id, RoomId = room, SessionId = Guid.NewGuid(), JoinedAt = app.Clock.Now, SeenAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }

        await Is(app.Call(Post, $"/api/calls/{call.GetProperty("id").GetGuid()}/accept", new { sdp = Head, v = CallEndpoints.ProtocolVersion }, p[1].Cookie), HttpStatusCode.OK);

        Assert.Empty(await Inside(group, room, p[2]));
    }

    /// <summary>The talk lines in the group's chat, oldest first: who, which room, and how long (null while it goes on).</summary>
    private async Task<(Guid Who, string Room, int? Seconds, Guid Id)[]> Lines(Guid group, Person reader) =>
        (await Is(app.Call(Get, $"/api/conversations/{group}/messages", cookie: reader.Cookie), HttpStatusCode.OK)).GetProperty("messages").EnumerateArray()
            .Where(m => m.TryGetProperty("notice", out var n) && n.ValueKind == JsonValueKind.Object && n.GetProperty("type").GetString() == "talk")
            .Select(m => (m.GetProperty("sender").GetProperty("id").GetGuid(), m.GetProperty("notice").GetProperty("title").GetString()!,
                m.GetProperty("notice").TryGetProperty("seconds", out var s) && s.ValueKind == JsonValueKind.Number ? s.GetInt32() : (int?)null, m.GetProperty("id").GetGuid()))
            .OrderBy(m => m.Item4).ToArray();

    [Fact]
    [Trait("Requirement", "THR-20")]
    public async Task The_chat_gets_one_line_for_a_talk_which_says_how_long_once_the_room_empties()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0], "Bếp");
        using var page = await app.Page(p[2].Cookie);

        await Join(room, p[1]);
        await Join(room, p[0]);

        var line = Assert.Single(await Lines(group, p[2]));
        Assert.Equal((p[1].User.Id, "Bếp", (int?)null), (line.Who, line.Room, line.Seconds));
        await Pass(TimeSpan.FromMinutes(42), room, p[0], p[1]);
        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[1].Cookie), HttpStatusCode.NoContent);
        Assert.Null(Assert.Single(await Lines(group, p[2])).Seconds);

        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[0].Cookie), HttpStatusCode.NoContent);

        var after = Assert.Single(await Lines(group, p[2]));
        Assert.Equal((line.Id, (int?)(42 * 60)), (after.Id, after.Seconds));
        // A page that is open hears of the change to the line it has.
        JsonElement frame;
        do frame = await Frame(page, "event"); while (frame.GetProperty("event").GetProperty("kind").GetString() != "updated");
        Assert.Equal(line.Id, frame.GetProperty("event").GetProperty("message").GetProperty("id").GetGuid());
    }

    [Fact]
    [Trait("Requirement", "THR-20")]
    public async Task A_talk_ended_by_the_sweep_has_its_line_finished_and_the_next_one_gets_a_new_line()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[0]);
        await Pass(TimeSpan.FromMinutes(3), room);   // gone silent

        Assert.NotNull(Assert.Single(await Lines(group, p[1])).Seconds);
        await Join(room, p[0]);
        Assert.Equal(2, (await Lines(group, p[1])).Length);
    }

    [Fact]
    [Trait("Requirement", "THR-20")]
    public async Task Members_are_notified_once_quietly_not_where_muted_and_not_again_within_ten_minutes()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0], "Bếp");
        var (starter, hears, muted) = (await app.App(p[0].Cookie), await app.App(p[1].Cookie), await app.App(p[2].Cookie));
        await Is(app.Call(Put, $"/api/conversations/{group}/mute", new { muted = true }, p[2].Cookie), HttpStatusCode.NoContent);

        await Join(room, p[0]);

        var sent = await app.Fcm.Next(hears);
        Assert.Equal(("message", group.ToString()), (sent.Data["t"], sent.Data["c"]));
        var words = await Is(app.Call(Get, $"/api/push/notice?c={group}&m={sent.Data["m"]}", cookie: p[1].Cookie), HttpStatusCode.OK);
        Assert.Equal(("Nhà", $"{p[0].User.DisplayName} đang nói chuyện trong Bếp", true), (words.GetProperty("title").GetString(), words.GetProperty("body").GetString(), words.GetProperty("quiet").GetBoolean()));

        async Task Again(TimeSpan after)
        {
            await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[0].Cookie), HttpStatusCode.NoContent);
            app.Clock.Advance(after);
            await Join(room, p[0]);
        }
        await Again(TimeSpan.FromMinutes(9));
        await Again(TimeSpan.FromMinutes(2));
        await app.Fcm.Next(hears, already: 1);
        Assert.Equal(2, app.Fcm.To(hears).Count);   // the talk begun after nine minutes sent nothing
        Assert.Empty(app.Fcm.To(muted));
        Assert.Empty(app.Fcm.To(starter));
    }

    [Fact]
    [Trait("Requirement", "THR-10")]
    public async Task One_person_at_a_time_shares_a_screen_and_it_stops_when_they_leave()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        await Join(room, p[0]);
        await Join(room, p[1]);
        await Is(app.Call(Post, $"/api/rooms/{room}/screen", new { on = true }, p[0].Cookie), HttpStatusCode.NoContent);
        await Is(app.Call(Post, $"/api/rooms/{room}/screen", new { on = true }, p[1].Cookie), HttpStatusCode.Conflict, "screen_taken");
        Assert.Equal(p[0].User.Id, Assert.Single(await Rooms(group, p[2])).GetProperty("sharing").GetGuid());

        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[0].Cookie), HttpStatusCode.NoContent);

        Assert.Equal(JsonValueKind.Null, Assert.Single(await Rooms(group, p[2])).GetProperty("sharing").ValueKind);
        await Is(app.Call(Post, $"/api/rooms/{room}/screen", new { on = true }, p[1].Cookie), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "THR-7")]
    public async Task The_relay_login_is_taken_back_on_leaving()
    {
        var (group, p) = await Group();
        var room = await Room(group, p[0]);
        var name = (await Join(room, p[0])).GetProperty("iceServers").EnumerateArray().Select(s => s.TryGetProperty("username", out var u) ? u.GetString() : null).First(u => u is not null)!;
        await Sweep();   // a sweep leaves a login in use alone
        Assert.DoesNotContain(name, app.Turn.Revoked);

        await Is(app.Call(Post, $"/api/rooms/{room}/leave", cookie: p[0].Cookie), HttpStatusCode.NoContent);

        Assert.True(await app.Turn.RevokedSoon(name));
    }
}
