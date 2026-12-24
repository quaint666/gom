using System.Net;
using System.Text.Json;
using Gom.Web.Chat;
using Gom.Web.Social;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Gom.Tests;

/// <summary>Groups, messages and live delivery, by what they must do (docs/requirements.md): what the other test files leave open.</summary>
public class MessagingSpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<(Gom.Web.Data.User A, string CA, Gom.Web.Data.User B, string CB, Guid Group)> Group()
    {
        var (a, ca) = await app.Member();
        var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId } }, ca);
        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        return (a, ca, b, cb, (await AppFixture.Json(made)).GetProperty("id").GetGuid());
    }

    private Task<HttpResponseMessage> Say(Guid chat, string cookie, string body) =>
        app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body }, cookie);

    [Fact]
    [Trait("Requirement", "GRP-3")]
    public async Task A_stranger_an_unknown_ID_and_a_locked_member_are_refused_in_the_same_words()
    {
        var g = await Group();
        var (stranger, _) = await app.Member();
        var locked = await app.AddUser(disabled: true);
        await app.Befriend(g.A, locked);
        var answers = new List<string>();
        foreach (var id in new[] { stranger.GomId, "nobody_here", locked.GomId })
        {
            using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{g.Group}/members", new { gomId = id }, g.CA);
            answers.Add($"{(int)r.StatusCode} {await r.Content.ReadAsStringAsync(Ct)}");
        }
        Assert.Single(answers.Distinct());
        Assert.StartsWith("403", answers[0]);
    }

    [Fact]
    [Trait("Requirement", "GRP-13")]
    public async Task A_send_to_a_group_just_disbanded_finds_nothing()
    {
        var g = await Group();
        using (var gone = await app.Call(HttpMethod.Delete, $"/api/conversations/{g.Group}", cookie: g.CA)) Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
        foreach (var cookie in new[] { g.CA, g.CB })
        {
            using var r = await Say(g.Group, cookie, "còn ai không");
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        }
    }

    [Fact]
    [Trait("Requirement", "GRP-15")]
    public async Task A_group_left_closed_is_purged_when_the_server_starts_and_the_sweep_runs_every_five_minutes()
    {
        var g = await Group();
        using (var said = await Say(g.Group, g.CA, "tin cũ")) Assert.Equal(HttpStatusCode.OK, said.StatusCode);
        using (var gone = await app.Call(HttpMethod.Delete, $"/api/conversations/{g.Group}", cookie: g.CA)) Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
        async Task<bool> There()
        {
            await using var db = app.Db.NewContext();
            return await db.Conversations.AnyAsync(c => c.Id == g.Group, Ct);
        }
        Assert.True(await There());   // the fixture runs no sweep of its own

        await using var factory = app.Factory.WithWebHostBuilder(b => b.ConfigureTestServices(s => s.AddHostedService<GroupPurger>()));
        using var client = factory.CreateClient();
        for (var i = 0; i < 100 && await There(); i++) await Task.Delay(50, Ct);

        Assert.False(await There());
        Assert.Equal(TimeSpan.FromMinutes(5), GroupPurge.Every);
    }

    [Fact]
    [Trait("Requirement", "MSG-25")]
    public async Task Names_that_arrive_as_plain_words_as_a_forwarded_message_carries_them_mention_nobody()
    {
        var g = await Group();
        using var r = await Say(g.Group, g.CA, $"@{g.B.DisplayName} họp tối nay");   // as the page forwards it: the words, no ids
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var message = await AppFixture.Json(r);
        Assert.False(message.TryGetProperty("mentions", out var m) && m.ValueKind == JsonValueKind.Array && m.GetArrayLength() > 0);
    }

    [Fact]
    [Trait("Requirement", "MSG-25")]
    public async Task A_forwarded_message_that_says_at_all_mentions_nobody()
    {
        var g = await Group();
        using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{g.Group}/messages", new { clientId = Guid.NewGuid(), body = "@all họp tối nay", noMentions = true }, g.CA);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var message = await AppFixture.Json(r);
        Assert.False(message.TryGetProperty("mentionsAll", out var all) && all.GetBoolean());
        using var list = await app.Call(HttpMethod.Get, "/api/conversations", cookie: g.CB);
        var row = (await AppFixture.Json(list)).EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == g.Group);
        Assert.False(row.GetProperty("mentioned").GetBoolean());
        Assert.Equal("@all họp tối nay", message.GetProperty("body").GetString());   // the words are not touched
    }

    [Fact]
    [Trait("Requirement", "DLV-3")]
    [Trait("Requirement", "DLV-4")]
    [Trait("Requirement", "DLV-6")]
    [Trait("Requirement", "DLV-8")]
    public void The_live_line_is_bounded_and_timed_as_written_unless_set_otherwise()
    {
        var options = new ChatOptions();
        Assert.Equal((64, 10), (options.SocketQueue, options.SocketSendTimeoutSeconds));
        Assert.Equal(5, options.MaxSocketsPerUser);
        Assert.Equal(25, options.HeartbeatSeconds);
        Assert.Equal(300, options.SessionCheckSeconds);
    }

    [Fact]
    [Trait("Requirement", "MSG-1")]
    public async Task The_blank_space_at_the_ends_of_a_message_is_trimmed_off()
    {
        var g = await Group();
        using var r = await Say(g.Group, g.CA, " \n\t xin  chào \n cả nhà \t\n ");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("xin  chào \n cả nhà", (await AppFixture.Json(r)).GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "MSG-10")]
    [Trait("Requirement", "MSG-11")]
    public async Task A_message_can_still_be_changed_and_taken_back_a_year_after_it_was_sent()
    {
        var g = await Group();
        using var said = await Say(g.Group, g.CA, "năm ngoái");
        var id = (await AppFixture.Json(said)).GetProperty("id").GetGuid();
        app.Clock.Advance(TimeSpan.FromDays(365));
        var later = await app.SignIn(g.A.GomId);   // the old sign-in ran out unused

        using var edited = await app.Call(HttpMethod.Patch, $"/api/conversations/{g.Group}/messages/{id}", new { body = "năm nay" }, later);
        Assert.Equal(HttpStatusCode.NoContent, edited.StatusCode);
        using var recalled = await app.Call(HttpMethod.Delete, $"/api/conversations/{g.Group}/messages/{id}", cookie: later);
        Assert.Equal(HttpStatusCode.NoContent, recalled.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-2")]
    public async Task Members_can_ask_each_other_to_be_friends_only_while_they_still_share_the_group()
    {
        var g = await Group();
        var (c, cc) = await app.Member();
        await app.Befriend(g.A, c);
        using (var added = await app.Call(HttpMethod.Post, $"/api/conversations/{g.Group}/members", new { gomId = c.GomId }, g.CA)) Assert.True(added.IsSuccessStatusCode);
        using (var left = await app.Call(HttpMethod.Delete, $"/api/conversations/{g.Group}/members/me", cookie: cc)) Assert.Equal(HttpStatusCode.NoContent, left.StatusCode);

        using var fromLeaver = await app.Call(HttpMethod.Post, $"/api/conversations/{g.Group}/members/{g.B.Id}/friend-request", cookie: cc);
        using var toLeaver = await app.Call(HttpMethod.Post, $"/api/conversations/{g.Group}/members/{c.Id}/friend-request", cookie: g.CB);

        Assert.Equal(HttpStatusCode.NotFound, fromLeaver.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, toLeaver.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "GRP-15")]
    public async Task A_trim_cannot_name_a_group_that_is_closed_and_waiting_to_be_purged()
    {
        var g = await Group();
        using (var said = await Say(g.Group, g.CA, "tin cũ")) Assert.Equal(HttpStatusCode.OK, said.StatusCode);
        using (var gone = await app.Call(HttpMethod.Delete, $"/api/conversations/{g.Group}", cookie: g.CA)) Assert.Equal(HttpStatusCode.NoContent, gone.StatusCode);
        var (_, owner) = await app.Owner();
        foreach (var path in new[] { "/api/owner/trim/messages/preview", "/api/owner/trim/messages", "/api/owner/trim/files/preview", "/api/owner/trim/files" })
        {
            using var r = await app.Call(HttpMethod.Post, path, new { before = app.Clock.Now, where = g.Group.ToString(), kind = "all", confirm = "Delete" }, owner);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Equal("invalid_trim", (await AppFixture.Json(r)).GetProperty("error").GetString());
        }
    }
}
