using Gom.Web.Chat;
using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Social;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Reporting to the owner. A group of A, B and C; A is the reporter.</summary>
public class ReportTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Get = HttpMethod.Get, Delete = HttpMethod.Delete;

    private sealed record Team(User A, string CA, User B, string CB, User C, string CC, Guid Chat);

    private async Task<Team> NewTeam()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        await app.Befriend(a, b); await app.Befriend(a, c);
        using var r = await app.Call(Post, "/api/conversations/group", new { title = "Họp lớp", members = new[] { b.GomId, c.GomId } }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return new Team(a, ca, b, cb, c, cc, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private async Task<Guid> Say(string cookie, Guid chat, string body)
    {
        app.Clock.Advance(TimeSpan.FromSeconds(2));
        using var r = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Report(string? cookie, object body, string? origin = AppFixture.Origin) => app.Call(Post, "/api/reports", body, cookie, origin);

    private async Task<HttpStatusCode> Sent(string cookie, object body)
    {
        using var r = await Report(cookie, body);
        return r.StatusCode;
    }

    private async Task<List<Report>> From(User reporter)
    {
        await using var db = app.Db.NewContext();
        return await db.Reports.Where(r => r.ReporterId == reporter.Id).ToListAsync();
    }

    private async Task<List<JsonElement>> Listed(User reporter)
    {
        var (_, owner) = await app.Owner();
        using var r = await app.Call(Get, "/api/owner/reports", cookie: owner);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("reports").EnumerateArray()
            .Where(x => x.GetProperty("reporter").GetProperty("gomId").GetString() == reporter.GomId).ToList();
    }

    [Fact]
    [Trait("Requirement", "RPT-1")]
    public async Task A_report_of_a_message_reaches_the_owner_with_that_message_and_the_five_before()
    {
        var t = await NewTeam();
        for (var i = 1; i <= 7; i++) await Say(t.CC, t.Chat, $"tin {i}");
        var bad = await Say(t.CB, t.Chat, "lời xúc phạm");
        await Say(t.CB, t.Chat, "nói sau đó");

        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { conversationId = t.Chat, messageId = bad, note = "xem giúp" }));

        var report = Assert.Single(await Listed(t.A));
        Assert.Equal(("message", "xem giúp", "Họp lớp", t.B.GomId), (report.GetProperty("kind").GetString(), report.GetProperty("note").GetString(),
            report.GetProperty("group").GetString(), report.GetProperty("about").GetProperty("gomId").GetString()));
        var lines = report.GetProperty("lines").EnumerateArray().ToList();
        Assert.Equal(["tin 3", "tin 4", "tin 5", "tin 6", "tin 7", "lời xúc phạm"], lines.Select(l => l.GetProperty("body").GetString()!));
        Assert.Equal("lời xúc phạm", lines.Single(l => l.GetProperty("reported").GetBoolean()).GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "RPT-1")]
    public async Task The_copy_holds_only_what_the_reporter_can_see_and_stays_after_the_words_are_taken_back()
    {
        var t = await NewTeam();
        var hidden = await Say(t.CC, t.Chat, "tôi đã xóa với tôi");
        using (var h = await app.Call(HttpMethod.Put, $"/api/conversations/{t.Chat}/messages/{hidden}/hidden", cookie: t.CA)) Assert.Equal(HttpStatusCode.NoContent, h.StatusCode);
        var bad = await Say(t.CB, t.Chat, "rút lại sau");
        await Sent(t.CA, new { conversationId = t.Chat, messageId = bad });

        using (var r = await app.Call(Delete, $"/api/conversations/{t.Chat}/messages/{bad}", cookie: t.CB)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        var lines = Assert.Single(await Listed(t.A)).GetProperty("lines").EnumerateArray().Select(l => l.GetProperty("body").GetString()).ToList();
        Assert.Equal(["rút lại sau"], lines);
    }

    [Fact]
    [Trait("Requirement", "RPT-1")]
    public async Task A_person_and_a_group_can_be_reported_with_no_messages_copied()
    {
        var t = await NewTeam();
        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { userId = t.B.Id }));
        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { conversationId = t.Chat }));

        var listed = await Listed(t.A);
        Assert.Equal(["group", "person"], listed.Select(r => r.GetProperty("kind").GetString()!).Order());
        Assert.All(listed, r => Assert.Empty(r.GetProperty("lines").EnumerateArray()));
    }

    [Theory]
    [Trait("Requirement", "RPT-2")]
    [InlineData("own message")]
    [InlineData("not in the chat")]
    [InlineData("a stranger")]
    [InlineData("oneself")]
    [InlineData("nothing")]
    public async Task What_cannot_be_seen_cannot_be_reported(string what)
    {
        var t = await NewTeam();
        var mine = await Say(t.CA, t.Chat, "của tôi");
        var theirs = await Say(t.CB, t.Chat, "của B");
        var (stranger, outside) = await app.Member();

        var status = what switch
        {
            "own message" => await Sent(t.CA, new { conversationId = t.Chat, messageId = mine }),
            "not in the chat" => await Sent(outside, new { conversationId = t.Chat, messageId = theirs }),
            "a stranger" => await Sent(t.CA, new { userId = stranger.Id }),
            "oneself" => await Sent(t.CA, new { userId = t.A.Id }),
            _ => await Sent(t.CA, new { }),
        };

        Assert.True(status is HttpStatusCode.BadRequest or HttpStatusCode.NotFound, status.ToString());
        Assert.Empty(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-2")]
    public async Task A_visitor_and_another_site_cannot_report()
    {
        var t = await NewTeam();
        using var visitor = await Report(null, new { userId = t.B.Id });
        using var elsewhere = await Report(t.CA, new { userId = t.B.Id }, origin: "https://elsewhere.test");
        Assert.Equal((HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden), (visitor.StatusCode, elsewhere.StatusCode));
        Assert.Empty(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-3")]
    public async Task A_second_report_of_the_same_message_changes_nothing()
    {
        var t = await NewTeam();
        var bad = await Say(t.CB, t.Chat, "một lần thôi");
        await Sent(t.CA, new { conversationId = t.Chat, messageId = bad });

        var again = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Sent(t.CA, new { conversationId = t.Chat, messageId = bad })));

        Assert.All(again, s => Assert.Equal(HttpStatusCode.NoContent, s));
        Assert.Single(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-3")]
    public async Task Ten_reports_a_day_then_no_more_even_after_the_owner_closed_them()
    {
        var t = await NewTeam();
        var (_, owner) = await app.Owner();
        var messages = new List<Guid>();
        for (var i = 0; i < 11; i++) messages.Add(await Say(t.CB, t.Chat, $"số {i}"));
        for (var i = 0; i < 10; i++) Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { conversationId = t.Chat, messageId = messages[i] }));
        foreach (var r in await From(t.A)) (await app.Call(Delete, $"/api/owner/reports/{r.Id}", cookie: owner)).Dispose();

        using var eleventh = await Report(t.CA, new { conversationId = t.Chat, messageId = messages[10] });

        Assert.Equal(HttpStatusCode.TooManyRequests, eleventh.StatusCode);
        Assert.Equal("report_limit", (await AppFixture.Json(eleventh)).GetProperty("error").GetString());
        app.Clock.Advance(TimeSpan.FromHours(25));
        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { conversationId = t.Chat, messageId = messages[10] }));
    }

    [Fact]
    [Trait("Requirement", "RPT-4")]
    public async Task Block_with_a_report_blocks_a_friend()
    {
        var t = await NewTeam();
        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CA, new { userId = t.B.Id, block = true }));
        await using var db = app.Db.NewContext();
        Assert.True(await db.Blocks.AnyAsync(b => b.BlockerId == t.A.Id && b.BlockedId == t.B.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "RPT-4")]
    public async Task Without_the_tick_nobody_is_blocked_and_someone_who_is_no_friend_never_is()
    {
        var t = await NewTeam();
        await Sent(t.CA, new { userId = t.B.Id });
        await Sent(t.CB, new { userId = t.C.Id, block = true });   // B and C are not friends
        await using var db = app.Db.NewContext();
        Assert.False(await db.Blocks.AnyAsync(b => b.BlockerId == t.A.Id || b.BlockerId == t.B.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "RPT-5")]
    public async Task The_one_reported_is_told_nothing()
    {
        var t = await NewTeam();
        var bad = await Say(t.CB, t.Chat, "không biết gì");
        long before;
        await using (var db = app.Db.NewContext()) before = await db.Conversations.Where(c => c.Id == t.Chat).Select(c => c.LastSeq).SingleAsync(TestContext.Current.CancellationToken);

        await Sent(t.CA, new { conversationId = t.Chat, messageId = bad });

        await using var after = app.Db.NewContext();
        Assert.Equal(before, await after.Conversations.Where(c => c.Id == t.Chat).Select(c => c.LastSeq).SingleAsync(TestContext.Current.CancellationToken));
        Assert.False(await after.AccountNotices.AnyAsync(n => n.UserId == t.B.Id && n.At == app.Clock.Now, TestContext.Current.CancellationToken));
    }

    [Theory]
    [Trait("Requirement", "RPT-6")]
    [InlineData("GET", "")]
    [InlineData("DELETE", "/00000000-0000-0000-0000-000000000001")]
    [InlineData("DELETE", "/00000000-0000-0000-0000-000000000001/message")]
    public async Task Only_the_owner_with_two_step_on_sees_or_answers_reports(string method, string rest)
    {
        var (_, member) = await app.Member();
        using var r = await app.Call(new HttpMethod(method), "/api/owner/reports" + rest, cookie: member);
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "RPT-7")]
    public async Task Closing_deletes_the_report_and_its_copy()
    {
        var t = await NewTeam();
        await Sent(t.CA, new { userId = t.B.Id });
        var (_, owner) = await app.Owner();

        using var r = await app.Call(Delete, $"/api/owner/reports/{(await From(t.A)).Single().Id}", cookie: owner);

        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Empty(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-7")]
    public async Task A_report_nobody_closed_goes_after_180_days()
    {
        var t = await NewTeam();
        await Sent(t.CA, new { userId = t.B.Id });
        await using var db = app.Db.NewContext();

        await ReportCleaner.RunOnce(db, app.Clock.Now.AddDays(179), 180, TestContext.Current.CancellationToken);
        Assert.Single(await From(t.A));
        await ReportCleaner.RunOnce(db, app.Clock.Now.AddDays(181), 180, TestContext.Current.CancellationToken);
        Assert.Empty(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-8")]
    public async Task The_owner_removes_a_reported_message_from_a_chat_they_are_not_in()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var bad = await Say(cb, chat, "tin riêng bị báo cáo");
        await Sent(ca, new { conversationId = chat, messageId = bad });
        var (owner, cookie) = await app.Owner();

        using var r = await app.Call(Delete, $"/api/owner/reports/{(await From(a)).Single().Id}/message", cookie: cookie);

        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        await using var db = app.Db.NewContext();
        var message = await db.Messages.SingleAsync(m => m.Id == bad, TestContext.Current.CancellationToken);
        Assert.Equal(("", (Guid?)owner.Id), (message.Body, message.RemovedBy));
        Assert.False((await Listed(a)).Single().GetProperty("canRemove").GetBoolean());
    }

    // no requirement: only what a person said to others can be reported, and only by one who could read it
    [Fact]
    public async Task An_announcement_a_message_from_before_joining_and_a_one_to_one_chat_as_a_group_cannot_be_reported()
    {
        var t = await NewTeam();
        var early = await Say(t.CB, t.Chat, "trước khi vào");
        var (late, lateCookie) = await app.Member();
        await app.Befriend(t.A, late);
        using (var added = await app.Call(Post, $"/api/conversations/{t.Chat}/members", new { gomId = late.GomId }, t.CA)) Assert.Equal(HttpStatusCode.NoContent, added.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, await Sent(lateCookie, new { conversationId = t.Chat, messageId = early }));

        var (_, owner) = await app.Owner();
        Guid channel;
        await using (var db = app.Db.NewContext())
        {
            await Announcements.EnsureAsync(db, app.Clock, default);
            channel = await db.Conversations.Where(c => c.Kind == ConversationKind.Announce).Select(c => c.Id).SingleAsync(TestContext.Current.CancellationToken);
        }
        var news = await Say(owner, channel, "thông báo");
        Assert.Equal(HttpStatusCode.NotFound, await Sent(t.CA, new { conversationId = channel, messageId = news }));

        var direct = await app.OpenChat(t.CA, t.B.GomId);
        Assert.Equal(HttpStatusCode.NotFound, await Sent(t.CA, new { conversationId = direct }));
        Assert.Empty(await From(late));
        Assert.Empty(await From(t.A));
    }

    [Fact]
    [Trait("Requirement", "RPT-4")]
    public async Task Block_with_a_report_leaves_a_request_still_waiting_and_blocks_nobody()
    {
        var t = await NewTeam();
        using (var asked = await app.Call(Post, "/api/friends/requests", new { gomId = t.C.GomId }, t.CB)) Assert.True(asked.IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await Sent(t.CB, new { userId = t.C.Id, block = true }));
        await using var db = app.Db.NewContext();
        Assert.False(await db.Blocks.AnyAsync(b => b.BlockerId == t.B.Id, TestContext.Current.CancellationToken));
        Assert.True(await db.Friendships.AnyAsync(f => f.RequestedBy == t.B.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "RPT-7")]
    public async Task A_report_past_180_days_is_not_listed_even_before_it_is_deleted()
    {
        var t = await NewTeam();
        await Sent(t.CA, new { userId = t.B.Id });
        // The report is made old, not the clock moved on: that would sign the owner out.
        var old = app.Clock.Now - TimeSpan.FromDays(180) - TimeSpan.FromHours(1);
        await using (var db = app.Db.NewContext())
            await db.Reports.Where(r => r.ReporterId == t.A.Id).ExecuteUpdateAsync(x => x.SetProperty(r => r.CreatedAt, old), TestContext.Current.CancellationToken);
        Assert.Empty(await Listed(t.A));
        Assert.Single(await From(t.A));
    }
}
