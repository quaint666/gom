using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Threads beside a group's main chat (docs/requirements.md, THR).</summary>
public class ThreadTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Put = HttpMethod.Put, Delete = HttpMethod.Delete;
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>A leads a group with B and C; D is A's friend, outside it.</summary>
    private sealed record Team(User A, string CA, User B, string CB, User C, string CC, User D, string CD, Guid Chat);

    private async Task<Team> NewTeam()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member(); var (d, cd) = await app.Member();
        foreach (var x in new[] { b, c, d }) await app.Befriend(a, x);
        using var r = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId, c.GomId } }, ca);
        return new Team(a, ca, b, cb, c, cc, d, cd, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private async Task<JsonElement> Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (status == HttpStatusCode.NoContent) return default;
        var json = r.Content.Headers.ContentType?.MediaType == "application/json" ? await AppFixture.Json(r) : default;
        if (error is not null) Assert.Equal(error, json.GetProperty("error").GetString());
        return json;
    }

    private Task<HttpResponseMessage> Start(Guid group, string cookie, string name = "Cơm Chủ nhật", Guid? root = null) =>
        app.Call(Post, $"/api/conversations/{group}/threads", new { name, rootMessageId = root }, cookie);

    private async Task<Guid> Thread(Team t, string cookie, string name = "Cơm Chủ nhật", Guid? root = null) =>
        (await Is(Start(t.Chat, cookie, name, root), HttpStatusCode.OK)).GetProperty("id").GetGuid();

    private Task<HttpResponseMessage> Send(Guid chat, string cookie, string body, Guid[]? mentions = null) =>
        app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid().ToString(), body, mentions }, cookie);

    private async Task<Guid> Said(Guid chat, string cookie, string body, Guid[]? mentions = null) =>
        (await Is(Send(chat, cookie, body, mentions), HttpStatusCode.OK)).GetProperty("id").GetGuid();

    private async Task<string[]> Words(Guid chat, string cookie) =>
        (await Is(app.Call(Get, $"/api/conversations/{chat}/messages", cookie: cookie), HttpStatusCode.OK))
            .GetProperty("messages").EnumerateArray().Where(m => !(m.TryGetProperty("notice", out var n) && n.ValueKind == JsonValueKind.Object))
            .Select(m => m.GetProperty("body").GetString()!).Reverse().ToArray();

    private async Task<List<JsonElement>> Threads(Guid group, string cookie) =>
        (await Is(app.Call(Get, $"/api/conversations/{group}/threads", cookie: cookie), HttpStatusCode.OK)).GetProperty("threads").EnumerateArray().ToList();

    private async Task<JsonElement[]> List(string cookie) =>
        (await Is(app.Call(Get, "/api/conversations", cookie: cookie), HttpStatusCode.OK)).EnumerateArray().ToArray();

    private Task<HttpResponseMessage> Close(Guid thread, string cookie, bool on = true) => app.Call(Put, $"/api/conversations/{thread}/closed", new { on }, cookie);

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task Any_member_starts_a_thread_and_every_member_reads_and_writes_in_it()
    {
        var t = await NewTeam();
        var root = await Said(t.Chat, t.CA, "Chủ nhật ai về?");
        var thread = await Thread(t, t.CB, root: root);
        await Said(thread, t.CB, "con về");
        await Said(thread, t.CC, "con cũng về");

        Assert.Equal(["con về", "con cũng về"], await Words(thread, t.CA));
        var listed = Assert.Single(await Threads(t.Chat, t.CA));
        Assert.Equal((thread, "Cơm Chủ nhật", root, 2, false), (listed.GetProperty("id").GetGuid(), listed.GetProperty("name").GetString(),
            listed.GetProperty("rootMessageId").GetGuid(), listed.GetProperty("replies").GetInt32(), listed.GetProperty("closed").GetBoolean()));
        Assert.Equal(["Chủ nhật ai về?"], await Words(t.Chat, t.CA));
    }

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task Someone_outside_the_group_neither_sees_nor_starts_its_threads()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Is(Start(t.Chat, t.CD), HttpStatusCode.NotFound);
        await Is(app.Call(Get, $"/api/conversations/{t.Chat}/threads", cookie: t.CD), HttpStatusCode.NotFound);
        await Is(Send(thread, t.CD, "lén"), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task A_one_to_one_chat_and_a_thread_have_no_threads()
    {
        var t = await NewTeam();
        var direct = await app.OpenChat(t.CA, t.B.GomId);
        await Is(Start(direct, t.CA), HttpStatusCode.BadRequest, "not_a_group");
        var thread = await Thread(t, t.CA);
        await Is(Start(thread, t.CA), HttpStatusCode.BadRequest, "not_a_group");
    }

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task A_thread_starts_only_from_a_message_the_starter_can_see_in_that_group()
    {
        var t = await NewTeam();
        var other = await Said(await app.OpenChat(t.CA, t.B.GomId), t.CA, "riêng");
        await Is(Start(t.Chat, t.CA, root: other), HttpStatusCode.BadRequest, "invalid_root");
    }

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task A_threads_look_and_timer_are_its_groups_and_cannot_be_set_on_it()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Is(app.Call(Put, $"/api/conversations/{thread}/look", new { palette = "la" }, t.CB), HttpStatusCode.BadRequest, "not_on_a_thread");
        await Is(app.Call(Put, $"/api/conversations/{thread}/disappear", new { seconds = 3600 }, t.CA), HttpStatusCode.BadRequest, "not_on_a_thread");
        await Is(app.Call(Put, $"/api/conversations/{t.Chat}/disappear", new { seconds = 3600 }, t.CA), HttpStatusCode.NoContent);
        var sent = await Is(Send(thread, t.CA, "mau biến"), HttpStatusCode.OK);
        Assert.Equal(app.Clock.Now.AddHours(1), sent.GetProperty("expiresAt").GetDateTimeOffset());
    }

    [Fact]
    [Trait("Requirement", "THR-5")]
    public async Task A_thread_is_not_a_row_of_the_chat_list_and_takes_no_row_settings()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        Assert.DoesNotContain(await List(t.CA), c => c.GetProperty("id").GetGuid() == thread);
        foreach (var what in new[] { "pinned", "hidden", "unread", "words-hidden" })
            await Is(app.Call(Put, $"/api/conversations/{thread}/{what}", new { on = true }, t.CA), HttpStatusCode.BadRequest, "not_on_a_thread");
        await Is(app.Call(Put, $"/api/conversations/{thread}/mute", new { muted = true }, t.CA), HttpStatusCode.BadRequest, "not_on_a_thread");
    }

    [Fact]
    [Trait("Requirement", "THR-1")]
    public async Task A_groups_row_in_the_list_names_its_threads_to_its_members()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        var row = (await List(t.CB)).Single(c => c.GetProperty("id").GetGuid() == t.Chat);
        Assert.Equal([thread], row.GetProperty("threads").EnumerateArray().Select(x => x.GetGuid()));
    }

    [Fact]
    [Trait("Requirement", "THR-16")]
    public async Task The_list_of_threads_gives_the_last_message_of_each_that_you_may_see()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        Assert.Equal(JsonValueKind.Null, Assert.Single(await Threads(t.Chat, t.CA)).GetProperty("lastMessage").ValueKind);

        await Said(thread, t.CA, "mấy giờ?");
        var second = await Said(thread, t.CB, "11 giờ");
        var last = Assert.Single(await Threads(t.Chat, t.CA)).GetProperty("lastMessage");
        Assert.Equal(("11 giờ", t.B.DisplayName), (last.GetProperty("body").GetString(), last.GetProperty("sender").GetProperty("displayName").GetString()));

        // Deleted for this person alone: theirs shows the one before.
        await Is(app.Call(Put, $"/api/conversations/{thread}/messages/{second}/hidden", cookie: t.CA), HttpStatusCode.NoContent);
        Assert.Equal("mấy giờ?", Assert.Single(await Threads(t.Chat, t.CA)).GetProperty("lastMessage").GetProperty("body").GetString());
        Assert.Equal("11 giờ", Assert.Single(await Threads(t.Chat, t.CC)).GetProperty("lastMessage").GetProperty("body").GetString());
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("1234567890123456789012345678901234567890123456789012345678901")]
    [Trait("Requirement", "THR-11")]
    public async Task A_thread_needs_a_name_of_1_to_60_characters(string name)
    {
        var t = await NewTeam();
        await Is(Start(t.Chat, t.CA, name), HttpStatusCode.BadRequest, "invalid_name");
    }

    [Fact]
    [Trait("Requirement", "THR-12")]
    public async Task A_groups_unread_count_takes_in_only_threads_written_in_or_mentioned_in()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Said(thread, t.CB, "tôi về");           // B writes in it
        await Said(thread, t.CA, "@" + t.C.DisplayName + " có về không", [t.C.Id]);   // C is named
        await Said(thread, t.CA, "trả lời nhé");

        async Task<int> ThreadUnread(string cookie) => (await List(cookie)).Single(c => c.GetProperty("id").GetGuid() == t.Chat).GetProperty("threadUnread").GetInt32();
        Assert.Equal(2, await ThreadUnread(t.CB));   // two after their own
        Assert.Equal(3, await ThreadUnread(t.CC));   // named: all three are unread
        Assert.Equal(0, await ThreadUnread(t.CA));   // wrote the last
        await Is(app.Call(Post, $"/api/conversations/{t.Chat}/members", new { gomId = t.D.GomId }, t.CA), HttpStatusCode.NoContent);
        await Said(thread, t.CA, "chào");
        Assert.Equal(0, await ThreadUnread(t.CD));   // neither written in nor named
        Assert.Equal(1, Assert.Single(await Threads(t.Chat, t.CD)).GetProperty("unread").GetInt32());
    }

    [Fact]
    [Trait("Requirement", "THR-13")]
    public async Task A_person_added_later_sees_old_threads_and_only_what_is_said_in_them_after_they_came()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Said(thread, t.CA, "trước");
        await Is(app.Call(Post, $"/api/conversations/{t.Chat}/members", new { gomId = t.D.GomId }, t.CA), HttpStatusCode.NoContent);
        await Said(thread, t.CA, "sau");

        Assert.Single(await Threads(t.Chat, t.CD));
        Assert.Equal(["sau"], await Words(thread, t.CD));
    }

    [Theory]
    [InlineData("leave")]
    [InlineData("remove")]
    [InlineData("delete account")]
    [Trait("Requirement", "THR-13")]
    public async Task A_person_who_is_gone_from_the_group_is_gone_from_its_threads(string how)
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Is(how switch
        {
            "leave" => app.Call(Delete, $"/api/conversations/{t.Chat}/members/me", cookie: t.CB),
            "remove" => app.Call(Delete, $"/api/conversations/{t.Chat}/members/{t.B.Id}", cookie: t.CA),
            _ => app.Call(Delete, "/api/me", new { gomId = t.B.GomId, password = AppFixture.Password }, t.CB),
        }, HttpStatusCode.NoContent);

        await using var db = app.Db.NewContext();
        Assert.False(await db.Members.AnyAsync(m => m.ConversationId == thread && m.UserId == t.B.Id, Ct));
        if (how != "delete account") await Is(Send(thread, t.CB, "còn đây"), HttpStatusCode.NotFound);
    }

    [Fact]
    [Trait("Requirement", "THR-14")]
    public async Task A_group_holds_at_most_fifty_open_threads()
    {
        var t = await NewTeam();
        var first = await Thread(t, t.CA);
        for (var i = 1; i < 50; i++) await Thread(t, t.CA, $"việc {i}");
        await Is(Start(t.Chat, t.CA), HttpStatusCode.Conflict, "too_many_threads");
        await Is(Close(first, t.CA), HttpStatusCode.NoContent);
        await Is(Start(t.Chat, t.CA), HttpStatusCode.OK);
        await Is(Close(first, t.CA, on: false), HttpStatusCode.Conflict, "too_many_threads");
    }

    [Theory]
    [InlineData("starter", HttpStatusCode.NoContent)]
    [InlineData("leader", HttpStatusCode.NoContent)]
    [InlineData("member", HttpStatusCode.Forbidden)]
    [Trait("Requirement", "THR-6")]
    public async Task Its_starter_the_leader_or_a_deputy_closes_a_thread(string who, HttpStatusCode status)
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CB);
        await Is(Close(thread, who switch { "starter" => t.CB, "leader" => t.CA, _ => t.CC }), status);
        await Is(app.Call(Put, $"/api/conversations/{t.Chat}/members/{t.C.Id}/role", new { role = "deputy" }, t.CA), HttpStatusCode.NoContent);
        await Is(Close(thread, t.CC, on: false), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "THR-6")]
    public async Task A_closed_thread_is_read_only_until_reopened_but_a_message_can_still_be_taken_back()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        var mine = await Said(thread, t.CA, "một");
        await Is(Close(thread, t.CA), HttpStatusCode.NoContent);

        await Is(Send(thread, t.CB, "hai"), HttpStatusCode.Forbidden, "thread_closed");
        await Is(app.Call(HttpMethod.Patch, $"/api/conversations/{thread}/messages/{mine}", new { body = "sửa" }, t.CA), HttpStatusCode.Forbidden, "thread_closed");
        await Is(app.Call(Put, $"/api/conversations/{thread}/messages/{mine}/reaction", new { emoji = "👍" }, t.CB), HttpStatusCode.Forbidden, "thread_closed");
        await Is(app.Call(HttpMethod.Put, $"/api/conversations/{thread}/messages/{mine}/pin", null, t.CB), HttpStatusCode.Forbidden, "thread_closed");
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{thread}/messages/{mine}/pin", null, t.CB), HttpStatusCode.Forbidden, "thread_closed");
        Assert.True(Assert.Single(await Threads(t.Chat, t.CB)).GetProperty("closed").GetBoolean());
        await Is(app.Call(Delete, $"/api/conversations/{thread}/messages/{mine}", cookie: t.CA), HttpStatusCode.NoContent);

        await Is(Close(thread, t.CA, on: false), HttpStatusCode.NoContent);
        await Is(Send(thread, t.CB, "hai"), HttpStatusCode.OK);
    }

    // no requirement: the new rows go with their group
    [Fact]
    public async Task A_group_with_threads_can_be_disbanded()
    {
        var t = await NewTeam();
        var thread = await Thread(t, t.CA);
        await Said(thread, t.CA, "một");
        await Is(app.Call(Delete, $"/api/conversations/{t.Chat}", cookie: t.CA), HttpStatusCode.NoContent);
        await Is(Send(thread, t.CA, "hai"), HttpStatusCode.NotFound);
        await app.PurgeClosedGroups();
        await using var db = app.Db.NewContext();
        Assert.False(await db.Conversations.AnyAsync(x => x.Id == thread || x.Id == t.Chat, Ct));
    }
}

/// <summary>Whom a thread's messages ring (THR-6), with push set up.</summary>
public class ThreadPushTests(PushFixture app) : IClassFixture<PushFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Put = HttpMethod.Put;

    private sealed record Team(User A, string CA, User B, string CB, User C, string CC, Guid Chat);

    private async Task<Team> NewTeam()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        foreach (var x in new[] { b, c }) await app.Befriend(a, x);
        using var r = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId, c.GomId } }, ca);
        return new Team(a, ca, b, cb, c, cc, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
    }

    private async Task<Guid> Thread(Team t, string cookie)
    {
        using var r = await app.Call(Post, $"/api/conversations/{t.Chat}/threads", new { name = "Cơm Chủ nhật" }, cookie);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task Said(Guid chat, string cookie, string body, Guid[]? mentions = null) =>
        Is(app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid().ToString(), body, mentions }, cookie), HttpStatusCode.OK);

    [Fact]
    [Trait("Requirement", "THR-6")]
    public async Task A_thread_tells_only_those_who_wrote_in_it_or_are_named_and_the_groups_mute_covers_it()
    {
        var t = await NewTeam();
        using var b = new FakeBrowser();
        using var c = new FakeBrowser();
        await Is(app.Call(Put, "/api/push", b.Subscription("words"), t.CB), HttpStatusCode.NoContent);
        await Is(app.Call(Put, "/api/push", c.Subscription("words"), t.CC), HttpStatusCode.NoContent);
        var thread = await Thread(t, t.CA);
        await Said(thread, t.CB, "tôi về");
        var before = app.Push.To(c.Endpoint).Count;

        await Said(thread, t.CA, "tốt");
        Assert.Equal("Cơm Chủ nhật · Nhà", b.Read((await app.Push.Next(b.Endpoint)).Body).GetProperty("title").GetString());
        Assert.Equal(before, app.Push.To(c.Endpoint).Count);

        await Is(app.Call(Put, $"/api/conversations/{t.Chat}/mute", new { muted = true }, t.CB), HttpStatusCode.NoContent);
        var had = app.Push.To(b.Endpoint).Count;
        await Said(thread, t.CA, "@" + t.C.DisplayName + " nhớ nhé", [t.C.Id]);
        await app.Push.Next(c.Endpoint, already: before);
        Assert.Equal(had, app.Push.To(b.Endpoint).Count);
    }
}

/// <summary>Threads of a group with keys, the server's part (THR-15).</summary>
public class ThreadKeyTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static async Task<JsonElement> Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        var json = r.Content.Headers.ContentType?.MediaType == "application/json" ? await AppFixture.Json(r) : default;
        if (error is not null) Assert.Equal(error, json.GetProperty("error").GetString());
        return json;
    }

    private async Task<(Keyed A, Keyed B, Guid Group, Guid Thread)> Make()
    {
        var a = await Keyed.Make(app);
        var b = await Keyed.Make(app);
        await app.Befriend(a.User, b.User);
        var group = (await Is(app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.User.GomId } }, a.Cookie), HttpStatusCode.OK)).GetProperty("id").GetGuid();
        await Is(a.Step(app, group, 1, [a.Device, b.Device], people: [a.User.Id, b.User.Id]), HttpStatusCode.NoContent);
        var thread = (await Is(app.Call(HttpMethod.Post, $"/api/conversations/{group}/threads", new { name = "Cơm" }, b.Cookie), HttpStatusCode.OK)).GetProperty("id").GetGuid();
        return (a, b, group, thread);
    }

    private Task<HttpResponseMessage> Send(Keyed who, Guid chat, object body) => app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", body, who.Cookie);
    private static object Sealed(int number) => new { clientId = Guid.NewGuid().ToString(), @sealed = new { keyNumber = number, ciphertext = Keyed.B64(48, 3), signature = Keyed.B64(64, 3) } };

    [Fact]
    [Trait("Requirement", "THR-15")]
    public async Task A_thread_of_a_group_with_keys_takes_only_messages_sealed_under_them()
    {
        var (a, _, _, thread) = await Make();
        await Is(Send(a, thread, new { clientId = Guid.NewGuid().ToString(), body = "đọc được" }), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(Send(a, thread, Sealed(2)), HttpStatusCode.Conflict, "keys_stale");
        await Is(Send(a, thread, Sealed(1)), HttpStatusCode.OK);
    }

    [Fact]
    [Trait("Requirement", "THR-15")]
    public async Task After_someone_leaves_a_thread_waits_for_the_groups_new_key_and_has_none_of_its_own()
    {
        var (a, b, group, thread) = await Make();
        await Is(app.Call(HttpMethod.Get, $"/api/keys/chats/{thread}", cookie: a.Cookie), HttpStatusCode.NotFound);
        await Is(a.Step(app, thread, 1, [a.Device, b.Device], people: [a.User.Id, b.User.Id]), HttpStatusCode.NotFound);
        using (await app.Call(HttpMethod.Delete, $"/api/conversations/{group}/members/me", cookie: b.Cookie)) { }
        await Is(Send(a, thread, Sealed(1)), HttpStatusCode.Conflict, "keys_stale");
    }
}
