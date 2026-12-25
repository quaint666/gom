using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Removing someone else's message. A group of A (leader), B (deputy), C and D.</summary>
public class RemoveMessageTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Get = HttpMethod.Get;

    private sealed record Team(User A, string CA, User B, string CB, User C, string CC, User D, string CD, Guid Chat);

    private async Task<Team> NewTeam()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member(); var (d, cd) = await app.Member();
        foreach (var x in new[] { b, c, d }) await app.Befriend(a, x);
        using var r = await app.Call(Post, "/api/conversations/group", new { title = "Nhà mình", members = new[] { b.GomId, c.GomId, d.GomId } }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var chat = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        using var role = await app.Call(HttpMethod.Put, $"/api/conversations/{chat}/members/{b.Id}/role", new { role = "deputy" }, ca);
        Assert.Equal(HttpStatusCode.NoContent, role.StatusCode);
        return new Team(a, ca, b, cb, c, cc, d, cd, chat);
    }

    private async Task<Guid> Say(string cookie, Guid chat, string body)
    {
        using var r = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private Task<HttpResponseMessage> Remove(string cookie, Guid chat, Guid message, string? origin = AppFixture.Origin) =>
        app.Call(Post, $"/api/conversations/{chat}/messages/{message}/remove", cookie: cookie, origin: origin);

    private async Task<Message> Stored(Guid id)
    {
        await using var db = app.Db.NewContext();
        return await db.Messages.SingleAsync(m => m.Id == id);
    }

    private async Task<List<ModerationAction>> Recorded(Guid message)
    {
        await using var db = app.Db.NewContext();
        return await db.ModerationActions.Where(a => a.MessageId == message).ToListAsync();
    }

    [Fact]
    [Trait("Requirement", "MSG-60")]
    public async Task The_leader_removes_a_members_message_and_everyone_sees_that_it_was_removed()
    {
        var t = await NewTeam();
        var id = await Say(t.CC, t.Chat, "điều không nên nói");

        using var r = await Remove(t.CA, t.Chat, id);

        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        using var history = await app.Call(Get, $"/api/conversations/{t.Chat}/messages", cookie: t.CD);
        var shown = (await AppFixture.Json(history)).GetProperty("messages").EnumerateArray().Single(m => m.GetProperty("id").GetGuid() == id);
        Assert.Equal((true, true, ""), (shown.GetProperty("deleted").GetBoolean(), shown.GetProperty("removed").GetBoolean(), shown.GetProperty("body").GetString()));
        Assert.Equal("", (await Stored(id)).Body);
        using var list = await app.Call(Get, "/api/conversations", cookie: t.CD);
        var last = (await AppFixture.Json(list)).EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == t.Chat).GetProperty("lastMessage");
        Assert.True(last.GetProperty("removed").GetBoolean());
    }

    [Theory]
    [Trait("Requirement", "MSG-60")]
    [InlineData("deputy")]
    [InlineData("member")]
    [InlineData("outsider")]
    public async Task Nobody_else_may_remove_it(string who)
    {
        var t = await NewTeam();
        var (_, outsider) = await app.Member();
        var id = await Say(t.CC, t.Chat, "vẫn còn");

        using var r = await Remove(who == "deputy" ? t.CB : who == "member" ? t.CD : outsider, t.Chat, id);

        Assert.Equal(who == "outsider" ? HttpStatusCode.NotFound : HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("vẫn còn", (await Stored(id)).Body);
        Assert.Empty(await Recorded(id));
    }

    [Fact]
    [Trait("Requirement", "MSG-60")]
    public async Task Nobody_removes_the_others_message_in_a_one_to_one_chat()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var id = await Say(cb, chat, "của tôi");

        using var r = await Remove(ca, chat, id);

        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("của tôi", (await Stored(id)).Body);
    }

    [Fact]
    [Trait("Requirement", "MSG-60")]
    public async Task The_owner_removes_a_message_in_a_group_they_are_in_only_with_two_step_on()
    {
        var (owner, cookie) = await app.Owner();
        var (a, ca) = await app.Member();
        await app.Befriend(a, owner);
        using var made = await app.Call(Post, "/api/conversations/group", new { title = "Nhóm", members = new[] { owner.GomId } }, ca);
        var chat = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        var id = await Say(ca, chat, "chủ gỡ");

        using var r = await Remove(cookie, chat, id);

        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal(owner.Id, (await Stored(id)).RemovedBy);
    }

    [Fact]
    [Trait("Requirement", "MSG-60")]
    public async Task A_leaders_own_message_is_taken_back_not_removed()
    {
        var t = await NewTeam();
        var id = await Say(t.CA, t.Chat, "của trưởng nhóm");

        using var r = await Remove(t.CA, t.Chat, id);

        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MSG-61")]
    public async Task Removing_twice_changes_nothing_and_a_pin_goes_with_it()
    {
        var t = await NewTeam();
        var id = await Say(t.CC, t.Chat, "ghim rồi");
        using (var pin = await app.Call(HttpMethod.Put, $"/api/conversations/{t.Chat}/messages/{id}/pin", cookie: t.CC)) Assert.Equal(HttpStatusCode.NoContent, pin.StatusCode);

        using var first = await Remove(t.CA, t.Chat, id);
        using var again = await Remove(t.CA, t.Chat, id);

        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        await using var db = app.Db.NewContext();
        Assert.False(await db.Pins.AnyAsync(p => p.MessageId == id, TestContext.Current.CancellationToken));
        Assert.Equal(1, await db.Events.CountAsync(e => e.MessageId == id && e.Kind == EventKind.Deleted, TestContext.Current.CancellationToken));
        Assert.Single(await Recorded(id));
    }

    [Fact]
    [Trait("Requirement", "MSG-61")]
    public async Task Another_site_cannot_ask_for_it()
    {
        var t = await NewTeam();
        var id = await Say(t.CC, t.Chat, "còn đây");

        using var r = await Remove(t.CA, t.Chat, id, origin: "https://elsewhere.test");

        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal("còn đây", (await Stored(id)).Body);
    }

    [Fact]
    [Trait("Requirement", "SEC-27")]
    public async Task A_removal_is_recorded_with_who_and_whose_and_no_words()
    {
        var t = await NewTeam();
        var id = await Say(t.CC, t.Chat, "lời không được lưu");

        using var r = await Remove(t.CA, t.Chat, id);

        var action = Assert.Single(await Recorded(id));
        Assert.Equal((t.A.Id, t.C.Id, t.Chat, ModerationKind.Removed, app.Clock.Now), (action.ActorId, action.AboutUserId, action.ConversationId, action.Kind, action.At));
        await using var db = app.Db.NewContext();
        var row = await db.Database.SqlQuery<string>($"SELECT row_to_json(a)::text AS \"Value\" FROM moderation_actions a WHERE message_id = {id}").SingleAsync(TestContext.Current.CancellationToken);
        Assert.DoesNotContain("lời không được lưu", row);
    }
}
