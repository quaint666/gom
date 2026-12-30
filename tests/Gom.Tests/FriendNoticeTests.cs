using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;

namespace Gom.Tests;

/// <summary>A friend request is never waiting unseen: the person asked is told on every device and open page, and so is the one who asked when it is accepted.</summary>
public class FriendNoticeTests(CallFixture app) : IClassFixture<CallFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Get = HttpMethod.Get, Delete = HttpMethod.Delete;

    private async Task Ask(string cookie, string gomId)
    {
        using var r = await app.Call(Post, "/api/friends/requests", new { gomId }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    private async Task Subscribe(string cookie, FakeBrowser browser, string? level = null)
    {
        using var r = await app.Call(HttpMethod.Put, "/api/push", browser.Subscription(level), cookie);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
    }

    private async Task<JsonElement> Read(FakeBrowser browser, int already = 0) => browser.Read((await app.Push.Next(browser.Endpoint, already)).Body);

    private async Task<WebSocket> Connect(string cookie)
    {
        var client = app.Factory.Server.CreateWebSocketClient();
        client.ConfigureRequest = r => { r.Headers["Cookie"] = $"__Host-gom={cookie}"; r.Headers["Origin"] = AppFixture.Origin; };
        var ws = await client.ConnectAsync(new Uri("ws://localhost/ws"), CancellationToken.None);
        Assert.Equal("ready", (await Next(ws)).GetProperty("t").GetString());
        return ws;
    }

    private static async Task<JsonElement> Next(WebSocket ws)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        var buffer = new byte[65536];
        var r = await ws.ReceiveAsync(buffer, cts.Token);
        return JsonDocument.Parse(Encoding.UTF8.GetString(buffer, 0, r.Count)).RootElement.Clone();
    }

    /// <summary>True when a frame of this type arrives soon, false when none does (the socket is quiet but for its heartbeat).</summary>
    private static async Task<bool> Gets(WebSocket ws, string type)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(600));
        var buffer = new byte[65536];
        try
        {
            while (true)
            {
                var r = await ws.ReceiveAsync(buffer, cts.Token);
                if (JsonDocument.Parse(Encoding.UTF8.GetString(buffer, 0, r.Count)).RootElement.GetProperty("t").GetString() == type) return true;
            }
        }
        catch (OperationCanceledException) { return false; }
    }

    [Fact]
    [Trait("Requirement", "FRD-2")]
    [Trait("Requirement", "FRD-10")]
    public async Task The_person_asked_is_told_by_name_on_a_browser_and_by_ids_only_on_the_app()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(cb, browser, "name");
        var phone = await app.App(await app.SignIn(b.GomId, userAgent: "Phone"));   // the app is its own session: it would replace a browser on this one

        await Ask(ca, b.GomId);

        var note = await Read(browser);
        Assert.Equal($"{a.DisplayName} muốn kết bạn với bạn", note.GetProperty("body").GetString());
        Assert.Equal("friends", note.GetProperty("open").GetString());
        var fcm = await app.Fcm.Next(phone);
        Assert.Equal("friend", fcm.Data["t"]);
        Assert.Equal("request", fcm.Data["kind"]);
        Assert.DoesNotContain(a.DisplayName, string.Join(' ', fcm.Data.Values));   // Google never sees a name
    }

    [Fact]
    [Trait("Requirement", "NOT-2")]
    public async Task At_the_level_that_names_nobody_the_notice_names_nobody()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(cb, browser, "nothing");

        await Ask(ca, b.GomId);

        var body = (await Read(browser)).GetProperty("body").GetString()!;
        Assert.Equal("Có người muốn kết bạn với bạn", body);
        Assert.DoesNotContain(a.DisplayName, body);
    }

    [Fact]
    [Trait("Requirement", "FRD-2")]
    [Trait("Requirement", "FRD-10")]
    public async Task Accepting_tells_the_one_who_asked_and_only_them()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using var asker = new FakeBrowser(); using var accepter = new FakeBrowser();
        await Subscribe(ca, asker, "name"); await Subscribe(cb, accepter, "name");
        await Ask(ca, b.GomId);
        await Read(accepter);   // the request itself

        using (var r = await app.Call(Post, $"/api/friends/requests/{a.GomId}/accept", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        Assert.Equal($"{b.DisplayName} đã chấp nhận lời mời của bạn", (await Read(asker)).GetProperty("body").GetString());
        Assert.Single(app.Push.To(accepter.Endpoint));   // the accepter heard only of the request, not of their own answer
    }

    [Fact]
    [Trait("Requirement", "FRD-10")]
    public async Task New_friends_find_each_other_in_their_lists_without_either_writing()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await Ask(ca, b.GomId);

        using (var r = await app.Call(Post, $"/api/friends/requests/{a.GomId}/accept", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        foreach (var cookie in new[] { ca, cb })
        {
            using var list = await app.Call(Get, "/api/conversations", cookie: cookie);
            var chats = (await AppFixture.Json(list)).EnumerateArray().Where(c => c.GetProperty("kind").GetString() == "direct").ToList();
            Assert.Single(chats);
            Assert.Equal(0, chats[0].GetProperty("unread").GetInt32());
        }
        using var again = await app.Call(Post, "/api/conversations/direct", new { gomId = b.GomId }, ca);   // opening it later finds the same one
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "FRD-3")]
    public async Task Asking_someone_who_asked_you_makes_you_friends_and_tells_them_so()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using var first = new FakeBrowser();
        await Subscribe(ca, first, "name");
        await Ask(ca, b.GomId);

        await Ask(cb, a.GomId);

        Assert.Equal($"{b.DisplayName} đã chấp nhận lời mời của bạn", (await Read(first)).GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "FRD-18")]
    public async Task Asking_again_after_withdrawing_tells_nobody_again_within_an_hour()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(cb, browser, "name");
        async Task Gone(string cookie, string gomId) => (await app.Call(Delete, $"/api/friends/requests/{gomId}", cookie: cookie)).EnsureSuccessStatusCode().Dispose();
        async Task<bool> Quiet()
        {
            using var r = await app.Call(Get, "/api/friends", cookie: cb);
            return (await AppFixture.Json(r)).GetProperty("incoming")[0].GetProperty("quiet").GetBoolean();
        }
        async Task<int> Pushes(int expected)
        {
            if (expected > 0) await app.Push.Next(browser.Endpoint, expected - 1);
            await Task.Delay(300, TestContext.Current.CancellationToken);
            return app.Push.To(browser.Endpoint).Count;
        }

        await Ask(ca, b.GomId);
        Assert.Equal(1, await Pushes(1));
        Assert.False(await Quiet());

        await Gone(ca, b.GomId);
        app.Clock.Advance(TimeSpan.FromMinutes(59));
        await Ask(ca, b.GomId);
        Assert.Equal(1, await Pushes(0));
        Assert.True(await Quiet());

        await Gone(ca, b.GomId);
        app.Clock.Advance(TimeSpan.FromMinutes(2));
        await Ask(ca, b.GomId);
        Assert.Equal(2, await Pushes(2));
        Assert.False(await Quiet());

        // Declined by the one asked, not withdrawn: a new request is news again.
        await Gone(cb, a.GomId);
        await Ask(ca, b.GomId);
        Assert.Equal(3, await Pushes(3));
    }

    [Fact]
    [Trait("Requirement", "FRD-5")]
    [Trait("Requirement", "FRD-10")]
    public async Task Someone_who_blocked_you_is_not_told_and_you_are_not_told_why()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        using (var r = await app.Call(Post, $"/api/blocks/{a.GomId}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        using var browser = new FakeBrowser();
        await Subscribe(cb, browser, "name");
        var phone = await app.App(await app.SignIn(b.GomId, userAgent: "Phone"));
        using var ws = await Connect(cb);

        await Ask(ca, b.GomId);   // the asker sees an ordinary "sent"

        Assert.False(await Gets(ws, "friends"));
        await Task.Delay(300, TestContext.Current.CancellationToken);
        Assert.Empty(app.Push.To(browser.Endpoint));
        Assert.Empty(app.Fcm.To(phone));
    }

    [Fact]
    [Trait("Requirement", "FRD-2")]
    [Trait("Requirement", "FRD-10")]
    public async Task Open_pages_are_told_when_a_request_comes_is_answered_or_declined_but_a_decline_sends_no_push()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        using var wa = await Connect(ca); using var wb = await Connect(cb); using var wc = await Connect(cc);
        using var browser = new FakeBrowser();
        await Subscribe(ca, browser, "name");

        await Ask(ca, b.GomId);
        Assert.True(await Gets(wb, "friends"));
        Assert.False(await Gets(wa, "friends"));   // the one who asked already knows

        using (var r = await app.Call(Post, $"/api/friends/requests/{a.GomId}/accept", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.True(await Gets(wa, "friends"));

        await Ask(cc, a.GomId);
        Assert.True(await Gets(wa, "friends"));
        await Read(browser);   // the acceptance of b
        await Read(browser, 1);   // c's request
        using (var r = await app.Call(Delete, $"/api/friends/requests/{c.GomId}", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.True(await Gets(wc, "friends"));   // c's page drops it
        await Task.Delay(300, TestContext.Current.CancellationToken);
        Assert.Equal(2, app.Push.To(browser.Endpoint).Count);   // a decline is quiet
    }

    [Fact]
    [Trait("Requirement", "NOT-11")]
    public async Task The_apps_words_name_the_newest_request_unless_the_level_names_nobody()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.App(cb);
        await Ask(ca, b.GomId);

        using var named = await app.Call(Get, "/api/push/notice?friend=request", cookie: cb);
        var words = await AppFixture.Json(named);
        Assert.Equal($"{a.DisplayName} muốn kết bạn với bạn", words.GetProperty("body").GetString());
        Assert.Equal("/friends", words.GetProperty("url").GetString());

        var (c, cc) = await app.Member();
        await app.App(cc, "nothing");
        await Ask(ca, c.GomId);
        using var plain = await app.Call(Get, "/api/push/notice?friend=request", cookie: cc);
        Assert.Equal("Có người muốn kết bạn với bạn", (await AppFixture.Json(plain)).GetProperty("body").GetString());

        using var other = await app.Call(Get, "/api/push/notice?friend=whatever", cookie: cb);
        Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "NOT-11")]
    public async Task The_apps_words_for_an_acceptance_name_who_accepted()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.App(ca);
        await Ask(ca, b.GomId);
        using (var r = await app.Call(Post, $"/api/friends/requests/{a.GomId}/accept", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        using var asked = await app.Call(Get, "/api/push/notice?friend=accepted", cookie: ca);

        Assert.Equal($"{b.DisplayName} đã chấp nhận lời mời của bạn", (await AppFixture.Json(asked)).GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "FRD-10")]
    public async Task A_request_can_be_looked_at_before_answering_but_a_stranger_or_a_blocked_asker_cannot()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (stranger, _) = await app.Member();
        using (var before = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, before.StatusCode);
        await Ask(ca, b.GomId);

        using var card = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb);

        Assert.Equal(HttpStatusCode.OK, card.StatusCode);
        var json = await AppFixture.Json(card);
        Assert.Equal("received", json.GetProperty("friend").GetString());
        Assert.Equal(a.GomId, json.GetProperty("gomId").GetString());
        using (var sent = await app.Call(Get, $"/api/people/{b.Id}", cookie: ca)) Assert.Equal(HttpStatusCode.NotFound, sent.StatusCode);   // the asker cannot look the other up
        using (var none = await app.Call(Get, $"/api/people/{stranger.Id}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);

        using (var r = await app.Call(Post, $"/api/blocks/{a.GomId}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        await Ask(ca, b.GomId);
        using var blocked = await app.Call(Get, $"/api/people/{a.Id}", cookie: cb);
        Assert.Equal(HttpStatusCode.NotFound, blocked.StatusCode);
    }

    [Fact]
    // no requirement: the shape of the list the page reads
    public async Task Each_request_in_the_list_carries_the_id_the_card_is_opened_by()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await Ask(ca, b.GomId);

        using var list = await app.Call(Get, "/api/friends", cookie: cb);

        var incoming = (await AppFixture.Json(list)).GetProperty("incoming")[0];
        Assert.Equal(a.Id, incoming.GetProperty("id").GetGuid());
        Assert.Equal(a.GomId, incoming.GetProperty("gomId").GetString());
    }

    [Theory]
    // no requirement: each of your own devices keeps up with what you did on one
    [InlineData("decline")]
    [InlineData("cancel")]
    [InlineData("unfriend")]
    [InlineData("block")]
    public async Task Your_other_open_pages_hear_what_you_did(string act)
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await Ask(ca, b.GomId);
        if (act == "unfriend")
            using (var r = await app.Call(Post, $"/api/friends/requests/{a.GomId}/accept", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var (method, path, cookie) = act switch
        {
            "decline" => (Delete, $"/api/friends/requests/{a.GomId}", cb),
            "cancel" => (Delete, $"/api/friends/requests/{b.GomId}", ca),
            "unfriend" => (Delete, $"/api/friends/{a.GomId}", cb),
            _ => (Post, $"/api/blocks/{a.GomId}", cb),
        };
        using var other = await Connect(cookie);

        using (var r = await app.Call(method, path, cookie: cookie)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        Assert.True(await Gets(other, "friends"));
    }

    [Fact]
    [Trait("Requirement", "CON-12")]
    public async Task The_owner_s_open_app_is_told_of_the_friend_an_approval_makes()
    {
        var (_, owner) = await app.Owner();
        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner)) Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        var id = "r" + Guid.NewGuid().ToString("N")[..12];
        app.Clock.Advance(TimeSpan.FromDays(1));
        using (var asked = await app.Call(HttpMethod.Post, "/api/sign-up", new { gomId = id, password = AppFixture.Password, displayName = "Bi", note = "Bi", acceptTerms = true, acceptTransfer = true, termsVersion = Gom.Web.Auth.Terms.Version }))
            Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        using var ws = await Connect(owner);

        using (var approved = await app.Call(HttpMethod.Post, $"/api/join-requests/{id}/approve", cookie: owner)) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);

        Assert.True(await Gets(ws, "friends"));
    }

    [Fact]
    [Trait("Requirement", "CON-12")]
    public async Task The_inviter_s_open_app_is_told_of_the_friend_who_joins_by_their_link()
    {
        var (_, owner) = await app.Owner();
        var token = await app.NewInviteToken();
        using var ws = await Connect(owner);

        using (var joined = await app.Call(HttpMethod.Post, $"/api/join#{token}", new { gomId = "j" + Guid.NewGuid().ToString("N")[..12], password = AppFixture.Password, acceptTerms = true, acceptTransfer = true, termsVersion = Gom.Web.Auth.Terms.Version }))
            Assert.Equal(HttpStatusCode.OK, joined.StatusCode);

        Assert.True(await Gets(ws, "friends"));
    }
}
