using System.Net;
using Gom.Web.Chat;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>
/// A role that changes while a request waits. Each test holds the group's lock as a change of roles does, sends the request, changes
/// the role while it waits, and lets it go on: what counts is who the person is by then, not who they were when they asked.
/// </summary>
[Trait("Requirement", "SEC-15")]
public class RoleRaceTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Put = HttpMethod.Put, Post = HttpMethod.Post, Delete = HttpMethod.Delete;

    private sealed record Team(User A, string CA, User B, string CB, User C, string CC, Guid Chat);

    /// <summary>A group led by A, with B and C.</summary>
    private async Task<Team> NewTeam()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        await app.Befriend(a, b); await app.Befriend(a, c);
        using var r = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId, c.GomId } }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return new Team(a, ca, b, cb, c, cc, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private async Task GiveRole(Team t, User who, GroupRole role)
    {
        await using var db = app.Db.NewContext();
        await db.Members.Where(m => m.ConversationId == t.Chat && m.UserId == who.Id).ExecuteUpdateAsync(s => s.SetProperty(m => m.Role, role));
    }

    private static Task Set(GomDbContext db, Team t, User who, GroupRole role) =>
        db.Members.Where(m => m.ConversationId == t.Chat && m.UserId == who.Id).ExecuteUpdateAsync(s => s.SetProperty(m => m.Role, role));

    /// <summary>The leader hands over to <paramref name="next"/>, as <c>HandOver</c> does.</summary>
    private static async Task HandOver(GomDbContext db, Team t, User next)
    {
        await Set(db, t, t.A, GroupRole.Member);
        await Set(db, t, next, GroupRole.Leader);
    }

    private async Task<HttpResponseMessage> BehindTheLock(Team t, Func<Task<HttpResponseMessage>> ask, Func<GomDbContext, Task> change)
    {
        var ct = TestContext.Current.CancellationToken;
        await using var db = app.Db.NewContext();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await Conversations.Lock(db, t.Chat, ct);
        var asked = ask();
        await using var watch = app.Db.NewContext();
        // Until the request waits on a lock, or has answered without ever needing one.
        for (var i = 0; i < 500 && !asked.IsCompleted; i++)
        {
            var waiting = await watch.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").ToListAsync(ct);
            if (waiting.Single() > 0) break;
            await Task.Delay(10, ct);
        }
        await change(db);
        await tx.CommitAsync(ct);
        return await asked;
    }

    private async Task<Dictionary<Guid, GroupRole>> Roles(Team t)
    {
        await using var db = app.Db.NewContext();
        return await db.Members.Where(m => m.ConversationId == t.Chat).ToDictionaryAsync(m => m.UserId, m => m.Role);
    }

    private static async Task<string?> ErrorOf(HttpResponseMessage r) => (await AppFixture.Json(r)).GetProperty("error").GetString();

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Someone_made_leader_while_leaving_stays_and_the_group_keeps_its_leader()
    {
        var t = await NewTeam();
        using var r = await BehindTheLock(t, () => app.Call(Delete, $"/api/conversations/{t.Chat}/members/me", cookie: t.CB), db => HandOver(db, t, t.B));
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("leader_must_hand_over", await ErrorOf(r));
        Assert.Equal(GroupRole.Leader, (await Roles(t))[t.B.Id]);
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_leader_who_handed_over_meanwhile_names_no_deputy()
    {
        var t = await NewTeam();
        using var r = await BehindTheLock(t, () => app.Call(Put, $"/api/conversations/{t.Chat}/members/{t.C.Id}/role", new { role = "deputy" }, t.CA), db => HandOver(db, t, t.B));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.Equal(GroupRole.Member, (await Roles(t))[t.C.Id]);
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_deputy_demoted_meanwhile_removes_nobody()
    {
        var t = await NewTeam();
        await GiveRole(t, t.B, GroupRole.Deputy);
        using var r = await BehindTheLock(t, () => app.Call(Delete, $"/api/conversations/{t.Chat}/members/{t.C.Id}", cookie: t.CB), db => Set(db, t, t.B, GroupRole.Member));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.True((await Roles(t)).ContainsKey(t.C.Id));
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_deputy_demoted_meanwhile_does_not_change_disappearing_messages()
    {
        var t = await NewTeam();
        await GiveRole(t, t.B, GroupRole.Deputy);
        using var r = await BehindTheLock(t, () => app.Call(Put, $"/api/conversations/{t.Chat}/disappear", new { seconds = 3600 }, t.CB), db => Set(db, t, t.B, GroupRole.Member));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.Null((await check.Conversations.SingleAsync(c => c.Id == t.Chat, TestContext.Current.CancellationToken)).DisappearSeconds);
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_deputy_demoted_meanwhile_does_not_set_the_group_picture_and_no_file_is_left()
    {
        var t = await NewTeam();
        await GiveRole(t, t.B, GroupRole.Deputy);
        var before = Directory.EnumerateFiles(app.UploadsDir, "*", SearchOption.AllDirectories).Count();
        var photo = TestImages.Encode(TestImages.Busy(600, 400), SKEncodedImageFormat.Jpeg);
        using var r = await BehindTheLock(t, () => app.CallBytes(Put, $"/api/conversations/{t.Chat}/avatar", photo, t.CB, "image/jpeg"), db => Set(db, t, t.B, GroupRole.Member));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.Null((await check.Conversations.SingleAsync(c => c.Id == t.Chat, TestContext.Current.CancellationToken)).AvatarId);
        Assert.Equal(before, Directory.EnumerateFiles(app.UploadsDir, "*", SearchOption.AllDirectories).Count());
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_deputy_demoted_meanwhile_does_not_take_the_group_picture_away()
    {
        var t = await NewTeam();
        var photo = TestImages.Encode(TestImages.Busy(600, 400), SKEncodedImageFormat.Jpeg);
        using (var set = await app.CallBytes(Put, $"/api/conversations/{t.Chat}/avatar", photo, t.CA, "image/jpeg")) Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        await GiveRole(t, t.B, GroupRole.Deputy);
        using var r = await BehindTheLock(t, () => app.Call(Delete, $"/api/conversations/{t.Chat}/avatar", cookie: t.CB), db => Set(db, t, t.B, GroupRole.Member));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.NotNull((await check.Conversations.SingleAsync(c => c.Id == t.Chat, TestContext.Current.CancellationToken)).AvatarId);
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_deputy_demoted_meanwhile_declines_nobody_elses_request()
    {
        var t = await NewTeam();
        var (d, _) = await app.Member();
        await app.Befriend(t.C, d);
        using (var on = await app.Call(HttpMethod.Put, $"/api/conversations/{t.Chat}/settings", new { joinApproval = true }, t.CA)) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        using (var asked = await app.Call(Post, $"/api/conversations/{t.Chat}/members", new { gomId = d.GomId }, t.CC)) Assert.Equal(HttpStatusCode.Accepted, asked.StatusCode);
        await GiveRole(t, t.B, GroupRole.Deputy);
        using var r = await BehindTheLock(t, () => app.Call(Delete, $"/api/conversations/{t.Chat}/requests/{d.Id}", cookie: t.CB), db => Set(db, t, t.B, GroupRole.Member));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.True(await check.JoinRequests.AnyAsync(x => x.ConversationId == t.Chat && x.UserId == d.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task A_leader_who_handed_over_meanwhile_lifts_no_ban()
    {
        var t = await NewTeam();
        using (var banned = await app.Call(Delete, $"/api/conversations/{t.Chat}/members/{t.C.Id}?ban=true", cookie: t.CA)) Assert.Equal(HttpStatusCode.NoContent, banned.StatusCode);
        using var r = await BehindTheLock(t, () => app.Call(Delete, $"/api/conversations/{t.Chat}/bans/{t.C.Id}", cookie: t.CA), db => HandOver(db, t, t.B));
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.True(await check.Bans.AnyAsync(x => x.ConversationId == t.Chat && x.UserId == t.C.Id, TestContext.Current.CancellationToken));
    }
}
