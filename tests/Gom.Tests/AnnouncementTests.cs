using Gom.Web.Auth;
using System.Net;
using System.Text.Json;
using Gom.Web;
using Gom.Web.Chat;
using Gom.Web.Data;
using Gom.Web.Push;
using Microsoft.EntityFrameworkCore;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>The announcement channel: made once, everyone in it, only the owner writes, and it is the same for everyone.</summary>
public class AnnouncementTests(AppFixture app) : IClassFixture<AppFixture>
{
    /// <summary>Runs what the server runs at start (and again after people were added, as a deploy to an existing site does).</summary>
    private async Task<Guid> Channel()
    {
        await app.Owner();
        await using var db = app.Db.NewContext();
        await Announcements.EnsureAsync(db, app.Clock, default);
        return await db.Conversations.Where(c => c.Kind == ConversationKind.Announce).Select(c => c.Id).SingleAsync();
    }

    private async Task<JsonElement> Say(string cookie, Guid chat, string body)
    {
        using var r = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task<string> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString()!;

    private async Task<JsonElement[]> Listed(string cookie)
    {
        using var r = await app.Call(Get, "/api/conversations", cookie: cookie);
        return (await AppFixture.Json(r)).EnumerateArray().ToArray();
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task The_channel_is_made_once_and_has_every_member_in_it_but_not_a_waiting_request_or_a_deleted_account()
    {
        var first = await Channel();
        var (member, _) = await app.Member();
        var waiting = await app.AddUser();
        var gone = await app.AddUser();
        await using (var db = app.Db.NewContext())
        {
            await db.Users.Where(u => u.Id == waiting.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.RequestedAt, app.Clock.Now), cancellationToken: TestContext.Current.CancellationToken);
            await db.Users.Where(u => u.Id == gone.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DeletedAt, app.Clock.Now).SetProperty(u => u.DisabledAt, app.Clock.Now), cancellationToken: TestContext.Current.CancellationToken);
        }
        Assert.Equal(first, await Channel());   // run again: the same one, not a second

        await using var check = app.Db.NewContext();
        var inside = await check.Members.Where(m => m.ConversationId == first).Select(m => m.UserId).ToListAsync(TestContext.Current.CancellationToken);
        Assert.Contains(member.Id, inside);
        Assert.DoesNotContain(waiting.Id, inside);
        Assert.DoesNotContain(gone.Id, inside);
        Assert.Equal(inside.Count, inside.Distinct().Count());
        Assert.Equal(1, await check.Conversations.CountAsync(c => c.Kind == ConversationKind.Announce, cancellationToken: TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task It_comes_first_in_everyones_list_before_a_pinned_chat_and_is_never_hidden()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var direct = await app.OpenChat(ca, b.GomId);
        using (var pin = await app.Call(Put, $"/api/conversations/{direct}/pinned", new { on = true }, ca)) Assert.Equal(HttpStatusCode.NoContent, pin.StatusCode);
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        await Say(oc, channel, "Họp mặt Chủ nhật 8h");

        var list = await Listed(ca);
        Assert.Equal(channel, list[0].GetProperty("id").GetGuid());
        Assert.Equal("announce", list[0].GetProperty("kind").GetString());
        Assert.Equal(direct, list[1].GetProperty("id").GetGuid());
        Assert.False(list[0].GetProperty("hidden").GetBoolean());
        Assert.Equal(1, list[0].GetProperty("unread").GetInt32());
        Assert.Equal("Họp mặt Chủ nhật 8h", list[0].GetProperty("lastMessage").GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task Only_the_owner_writes_in_it_and_everyone_else_is_told_so()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var (_, mc) = await app.Member();
        await Channel();

        await Say(oc, channel, "Gom bảo trì lúc 23h");
        using var refused = await app.Call(Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid(), body = "tôi cũng muốn nói" }, mc);
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal("owner_only", await ErrorOf(refused));
        using var sticker = await app.Call(Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid(), sticker = "1f602" }, mc);
        Assert.Equal(HttpStatusCode.Forbidden, sticker.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task A_member_cannot_put_a_picture_in_it_nor_copy_one_into_it_but_the_owner_can()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var (_, mc) = await app.Member();
        await Channel();

        using var refused = await app.CallBytes(Post, $"/api/conversations/{channel}/attachments?name=a.jpg", TestImages.Jpeg(200, 100), mc);
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal("owner_only", await ErrorOf(refused));
        using var copy = await app.Call(Post, $"/api/conversations/{channel}/attachments/copy", new { from = Guid.NewGuid() }, mc);
        Assert.Equal(HttpStatusCode.Forbidden, copy.StatusCode);
        using var allowed = await app.CallBytes(Post, $"/api/conversations/{channel}/attachments?name=a.jpg", TestImages.Jpeg(200, 100), oc);
        Assert.Equal(HttpStatusCode.Created, allowed.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task Pins_there_are_the_owners_a_member_neither_pins_nor_unpins()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var (_, mc) = await app.Member();
        await Channel();
        var said = (await Say(oc, channel, "Nội quy nhóm")).GetProperty("id").GetGuid();

        using var no = await app.Call(Put, $"/api/conversations/{channel}/messages/{said}/pin", cookie: mc);
        Assert.Equal(HttpStatusCode.Forbidden, no.StatusCode);
        Assert.Equal("owner_only", await ErrorOf(no));
        using var yes = await app.Call(Put, $"/api/conversations/{channel}/messages/{said}/pin", cookie: oc);
        Assert.Equal(HttpStatusCode.NoContent, yes.StatusCode);
        using var noUnpin = await app.Call(Delete, $"/api/conversations/{channel}/messages/{said}/pin", cookie: mc);
        Assert.Equal(HttpStatusCode.Forbidden, noUnpin.StatusCode);
        using var pins = await app.Call(Get, $"/api/conversations/{channel}/pins", cookie: mc);
        Assert.Single((await AppFixture.Json(pins)).GetProperty("pins").EnumerateArray());   // still pinned, and a member reads them
        using var gone = await app.Call(Delete, $"/api/conversations/{channel}/messages/{said}/pin", cookie: oc);
        Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task A_member_reads_all_of_it_and_reacts_but_nobody_answers_a_message()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var said = await Say(oc, channel, "Nhớ đóng tiền quỹ nhé");
        var (_, mc) = await app.Member();
        await Channel();

        using var history = await app.Call(Get, $"/api/conversations/{channel}/messages", cookie: mc);
        Assert.Equal(HttpStatusCode.OK, history.StatusCode);   // what was said before they came is theirs to read
        Assert.Contains((await AppFixture.Json(history)).GetProperty("messages").EnumerateArray(), m => m.GetProperty("body").GetString() == "Nhớ đóng tiền quỹ nhé");
        using var react = await app.Call(Put, $"/api/conversations/{channel}/messages/{said.GetProperty("id").GetGuid()}/reaction", new { emoji = "❤️" }, mc);
        Assert.Equal(HttpStatusCode.NoContent, react.StatusCode);

        using var answer = await app.Call(Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid(), body = "ok", replyTo = said.GetProperty("id").GetGuid() }, oc);
        Assert.Equal(HttpStatusCode.BadRequest, answer.StatusCode);
        Assert.Equal("invalid_reply", await ErrorOf(answer));
    }

    [Fact]
    [Trait("Requirement", "GRP-17")]
    public async Task Someone_who_joins_later_reads_what_was_said_and_none_of_it_is_unread()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        await Say(oc, channel, "một");
        var last = (await Say(oc, channel, "hai")).GetProperty("seq").GetInt64();   // other tests write there too: count from this one
        var token = await app.NewInviteToken();
        using var joined = await app.Call(Post, $"/api/join#{token}", new { gomId = "n" + Guid.NewGuid().ToString("N")[..10], password = AppFixture.Password, displayName = "Mới", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });
        Assert.Equal(HttpStatusCode.OK, joined.StatusCode);
        var cookie = AppFixture.CookieValue(joined)!;

        var mine = (await Listed(cookie)).Single(c => c.GetProperty("kind").GetString() == "announce");
        Assert.Equal(0, mine.GetProperty("unread").GetInt32());
        Assert.Equal(last, mine.GetProperty("lastSeq").GetInt64());
        using var history = await app.Call(Get, $"/api/conversations/{channel}/messages", cookie: cookie);
        var bodies = (await AppFixture.Json(history)).GetProperty("messages").EnumerateArray().Select(m => m.GetProperty("body").GetString()).ToList();
        Assert.Contains("một", bodies);   // what was said before they came is theirs to read
        Assert.Contains("hai", bodies);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task A_request_to_join_is_in_it_once_the_owner_approves_and_not_before()
    {
        await Channel();
        var (_, oc) = await app.Owner();
        using (var open = await app.Call(Put, "/api/sign-up-open", new { open = true }, oc)) Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        var id = "q" + Guid.NewGuid().ToString("N")[..10];
        app.Clock.Advance(TimeSpan.FromDays(1));
        using (var ask = await app.Call(Post, "/api/sign-up", new { gomId = id, password = AppFixture.Password, displayName = "Hỏi", note = "con cô Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version })) Assert.Equal(HttpStatusCode.OK, ask.StatusCode);
        var user = await app.SignIn(id);
        await using (var db = app.Db.NewContext())
            Assert.False(await db.Members.AnyAsync(m => db.Users.Any(u => u.GomId == id && u.Id == m.UserId) && db.Conversations.Any(c => c.Id == m.ConversationId && c.Kind == ConversationKind.Announce), cancellationToken: TestContext.Current.CancellationToken));

        using var approve = await app.Call(Post, $"/api/join-requests/{id}/approve", cookie: oc);
        Assert.Equal(HttpStatusCode.NoContent, approve.StatusCode);
        Assert.Contains(await Listed(user), c => c.GetProperty("kind").GetString() == "announce");
    }

    [Theory]
    [InlineData("PUT", "hidden", "{\"on\":true}")]
    [InlineData("POST", "clear", "{}")]
    [InlineData("PUT", "look", "{\"palette\":\"la\"}")]
    [InlineData("PUT", "disappear", "{\"seconds\":900}")]
    [Trait("Requirement", "GRP-17")]
    public async Task It_is_the_same_for_everyone_so_nobody_hides_clears_restyles_or_sets_it_to_disappear(string method, string what, string json)
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var (_, mc) = await app.Member();
        await Channel();
        foreach (var cookie in new[] { mc, oc })
        {
            using var r = await app.Call(new HttpMethod(method), $"/api/conversations/{channel}/{what}", JsonSerializer.Deserialize<JsonElement>(json), cookie);
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
            Assert.Equal("not_allowed", await ErrorOf(r));
        }
    }

    [Fact]
    [Trait("Requirement", "NOT-6")]
    public async Task A_member_can_mute_it()
    {
        var channel = await Channel();
        var (_, mc) = await app.Member();
        await Channel();
        using var mute = await app.Call(Put, $"/api/conversations/{channel}/mute", new { muted = true }, mc);
        Assert.Equal(HttpStatusCode.NoContent, mute.StatusCode);
        Assert.True((await Listed(mc)).Single(c => c.GetProperty("kind").GetString() == "announce").GetProperty("muted").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task Words_and_mentions_in_it_name_the_channel_and_name_nobody()
    {
        var channel = await Channel();
        var (_, oc) = await app.Owner();
        var said = await Say(oc, channel, "@all họp 8h");
        Assert.False(said.TryGetProperty("mentionsAll", out var all) && all.GetBoolean());   // everyone is told already

        var job = new PushJob(channel, 1, Guid.NewGuid(), "bi_nha", 0, 0, Text: "Họp 8h");
        Assert.Equal(("Bảng tin", "Họp 8h"), PushSender.Words(job, ConversationKind.Announce, null, ServerText.Vi, words: true));
        Assert.Equal(("Notice board", "Họp 8h"), PushSender.Words(job, ConversationKind.Announce, null, ServerText.En, words: true));
        Assert.Equal(("Bảng tin", "Tin nhắn mới"), PushSender.Words(job, ConversationKind.Announce, null, ServerText.Vi));
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task There_is_never_a_second_announcement_channel()
    {
        await Channel();
        var (owner, _) = await app.Owner();
        await using var db = app.Db.NewContext();
        db.Conversations.Add(new Conversation { Id = Guid.NewGuid(), Kind = ConversationKind.Announce, CreatedBy = owner.Id, CreatedAt = app.Clock.Now });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "OWN-9")]
    public async Task The_owners_clearing_everywhere_keeps_the_channel_unless_asked_to_take_it()
    {
        var channel = await Channel();
        var (_, co) = await app.Owner();
        Guid file;
        using (var up = await app.CallBytes(Post, $"/api/conversations/{channel}/attachments?name=a.jpg", TestImages.Jpeg(100, 80), co))
        {
            Assert.Equal(HttpStatusCode.Created, up.StatusCode);
            file = (await AppFixture.Json(up)).GetProperty("id").GetGuid();
        }
        Guid said;
        using (var send = await app.Call(Post, $"/api/conversations/{channel}/messages", new { clientId = Guid.NewGuid(), body = "Họp 8h", attachments = new[] { file } }, co))
            said = (await AppFixture.Json(send)).GetProperty("id").GetGuid();
        app.Clock.Advance(TimeSpan.FromSeconds(2));
        var before = app.Clock.Now;

        async Task<JsonElement> Clear(string what, object body)
        {
            using var r = await app.Call(Post, $"/api/owner/trim/{what}", body, co);
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            return await AppFixture.Json(r);
        }
        async Task<(bool Said, bool FileThere)> Left()
        {
            await using var db = app.Db.NewContext();
            return (await db.Messages.AnyAsync(m => m.Id == said), await db.Attachments.AnyAsync(a => a.Id == file && a.RemovedAt == null));
        }

        var files = new { before, kind = "all", where = "all", confirm = "Delete" };
        var withFiles = new { before, kind = "all", where = "all", announcements = true, confirm = "Delete" };
        async Task<int> Pictures(string what, object body) => (await Clear(what, body)).GetProperty("pictures").GetProperty("count").GetInt32();
        // A preview counts what the clearing would take: only with the tick is the channel's picture among them.
        Assert.Equal(await Pictures("files/preview", files) + 1, await Pictures("files/preview", withFiles));
        await Clear("files", files);
        await Clear("messages", new { before, where = "all", confirm = "Delete" });
        Assert.Equal((true, true), await Left());

        Assert.Equal(1, await Pictures("files", withFiles));
        Assert.Equal((true, false), await Left());

        // A preview counts what the clearing would take: without the tick the channel's message is not among them.
        var kept = (await Clear("messages/preview", new { before, where = "all" })).GetProperty("messages").GetInt32();
        var taken = (await Clear("messages/preview", new { before, where = "all", announcements = true })).GetProperty("messages").GetInt32();
        await using (var db = app.Db.NewContext())
            Assert.Equal(await db.Messages.CountAsync(m => m.ConversationId == channel && m.Notice == null && m.CreatedAt < before, TestContext.Current.CancellationToken), taken - kept);
        await Clear("messages", new { before, where = "all", announcements = true, confirm = "Delete" });
        Assert.Equal((false, false), await Left());
    }

    /// <summary>Two members who have nothing in common but the channel.</summary>
    private async Task<(Guid Channel, User Seen, string SeenCookie, User Looking, string LookingCookie)> Strangers()
    {
        var channel = await Channel();
        var (seen, sc) = await app.Member();
        var (looking, lc) = await app.Member();
        await Channel();   // takes the two new members in
        return (channel, seen, sc, looking, lc);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task The_channel_shows_nobody_who_else_is_in_it()
    {
        var s = await Strangers();
        using (var members = await app.Call(Get, $"/api/conversations/{s.Channel}/members", cookie: s.LookingCookie))
        {
            Assert.Equal(HttpStatusCode.Forbidden, members.StatusCode);
            Assert.Equal("not_allowed", await ErrorOf(members));
        }
        using (var read = await app.Call(Post, $"/api/conversations/{s.Channel}/read", new { seq = 1 }, s.SeenCookie)) { }
        using var reads = await app.Call(Get, $"/api/conversations/{s.Channel}/reads", cookie: s.LookingCookie);
        Assert.Equal(HttpStatusCode.OK, reads.StatusCode);
        Assert.Empty((await AppFixture.Json(reads)).GetProperty("reads").EnumerateArray());
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task Sharing_only_the_channel_opens_nobodys_card_or_picture_and_asks_nobody_to_be_friends()
    {
        var s = await Strangers();
        using (var set = await app.CallBytes(Put, "/api/me/avatar", TestImages.Jpeg(300, 300), s.SeenCookie, "image/jpeg")) Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Guid avatar;
        await using (var db = app.Db.NewContext()) avatar = (await db.Users.SingleAsync(u => u.Id == s.Seen.Id, TestContext.Current.CancellationToken)).AvatarId!.Value;

        using (var card = await app.Call(Get, $"/api/people/{s.Seen.Id}", cookie: s.LookingCookie)) Assert.Equal(HttpStatusCode.NotFound, card.StatusCode);
        using (var picture = await app.Call(Get, $"/api/avatars/{avatar}", cookie: s.LookingCookie)) Assert.Equal(HttpStatusCode.NotFound, picture.StatusCode);
        using (var ask = await app.Call(Post, $"/api/conversations/{s.Channel}/members/{s.Seen.Id}/friend-request", cookie: s.LookingCookie)) Assert.Equal(HttpStatusCode.Forbidden, ask.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.False(await check.Friendships.AnyAsync(f => f.RequestedBy == s.Looking.Id, TestContext.Current.CancellationToken));

        // As friends they see each other, channel or not.
        await app.Befriend(s.Looking, s.Seen);
        using var now = await app.Call(Get, $"/api/people/{s.Seen.Id}", cookie: s.LookingCookie);
        Assert.Equal(HttpStatusCode.OK, now.StatusCode);
        using var seen = await app.Call(Get, $"/api/avatars/{avatar}", cookie: s.LookingCookie);
        Assert.Equal(HttpStatusCode.OK, seen.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-16")]
    public async Task Reading_the_channel_tells_nobody_live()
    {
        var s = await Strangers();
        await Say((await app.Owner()).Cookie, s.Channel, "tin");
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={s.LookingCookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var ws = await client.ConnectAsync(new Uri("ws://localhost/ws"), TestContext.Current.CancellationToken);
        var frames = new List<string>();
        var buffer = new byte[65536];
        async Task Next(TimeSpan most)
        {
            using var cts = new CancellationTokenSource(most);
            var r = await ws.ReceiveAsync(buffer, cts.Token);
            frames.Add(System.Text.Encoding.UTF8.GetString(buffer, 0, r.Count));
        }
        await Next(TimeSpan.FromSeconds(5));   // "ready"

        long last;
        await using (var db = app.Db.NewContext()) last = (await db.Conversations.SingleAsync(c => c.Id == s.Channel, TestContext.Current.CancellationToken)).LastSeq;
        using (var read = await app.Call(Post, $"/api/conversations/{s.Channel}/read", new { seq = last }, s.SeenCookie)) Assert.True(read.IsSuccessStatusCode);
        try { while (true) await Next(TimeSpan.FromSeconds(1)); }
        catch (OperationCanceledException) { }
        Assert.DoesNotContain(frames, f => f.Contains(s.Seen.Id.ToString()));
    }

    [Fact]
    [Trait("Requirement", "OWN-11")]
    public async Task An_owner_without_two_step_can_neither_post_edit_nor_pin_there()
    {
        var channel = await Channel();
        var (owner, oc) = await app.Owner();
        var said = (await Say(oc, channel, "Nội quy nhóm")).GetProperty("id").GetGuid();
        byte[] key;
        await using (var db = app.Db.NewContext())
        {
            key = (await db.Users.Where(u => u.Id == owner.Id).Select(u => u.TwoStepKey).SingleAsync(TestContext.Current.CancellationToken))!;
            await db.Users.Where(u => u.Id == owner.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, (byte[]?)null), TestContext.Current.CancellationToken);
        }
        try
        {
            var at = $"/api/conversations/{channel}";
            foreach (var call in new Func<Task<HttpResponseMessage>>[]
            {
                () => app.Call(Post, $"{at}/messages", new { clientId = Guid.NewGuid(), body = "mới" }, oc),
                () => app.CallBytes(Post, $"{at}/attachments?name=a.jpg", TestImages.Jpeg(20, 20), oc),
                () => app.Call(Patch, $"{at}/messages/{said}", new { body = "đổi" }, oc),
                () => app.Call(Put, $"{at}/messages/{said}/pin", cookie: oc),
                () => app.Call(Delete, $"{at}/messages/{said}/pin", cookie: oc),
            })
            {
                using var refused = await call();
                Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
                Assert.Equal("two_step_required", await ErrorOf(refused));
            }
        }
        finally
        {
            await using var db = app.Db.NewContext();
            await db.Users.Where(u => u.Id == owner.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, key), TestContext.Current.CancellationToken);
        }
    }
}
