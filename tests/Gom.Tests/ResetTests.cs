using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

public class ResetTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string NewPassword = "a brand new password";

    private async Task<string> ResetToken(string gomId)
    {
        var (_, cookie) = await app.Owner();
        using var response = await app.Call(HttpMethod.Post, $"/api/users/{gomId}/reset-link", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
    }

    private async Task<OneTimeLink> LinkFor(string token)
    {
        await using var db = app.Db.NewContext();
        var hash = Tokens.Hash(token);
        return await db.Links.SingleAsync(l => l.TokenHash == hash);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task The_owner_makes_a_reset_link_for_a_member_that_lasts_24_hours()
    {
        var member = await app.AddUser();
        var (owner, cookie) = await app.Owner();

        using var response = await app.Call(HttpMethod.Post, $"/api/users/{member.GomId}/reset-link", cookie: cookie);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        var token = json.GetProperty("token").GetString()!;
        Assert.Equal("/reset/#" + token, json.GetProperty("path").GetString());
        var link = await LinkFor(token);
        Assert.Equal(LinkKind.Reset, link.Kind);
        Assert.Equal(member.Id, link.TargetUserId);
        Assert.Equal(owner.Id, link.CreatedBy);
        Assert.Equal(app.Clock.Now.AddHours(24), link.ExpiresAt);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_reset_link_for_someone_who_does_not_exist_is_a_404()
    {
        var (_, cookie) = await app.Owner();
        using var response = await app.Call(HttpMethod.Post, "/api/users/nobody_at_all/reset-link", cookie: cookie);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task Two_reset_links_made_at_once_leave_one_that_works()
    {
        var member = await app.AddUser();
        var (owner, cookie) = await app.Owner();

        // The other has its link written and not committed yet; this one arrives.
        using var response = await app.Meanwhile(async db =>
        {
            await Locks.Person(db, member.Id, TestContext.Current.CancellationToken);
            db.Links.Add(new OneTimeLink { Id = Guid.NewGuid(), Kind = LinkKind.Reset, TokenHash = Tokens.New().Hash, CreatedBy = owner.Id, TargetUserId = member.Id, CreatedAt = app.Clock.Now, ExpiresAt = app.Clock.Now.AddHours(24) });
            await db.SaveChangesAsync();
        }, () => app.Call(HttpMethod.Post, $"/api/users/{member.GomId}/reset-link", cookie: cookie));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var after = app.Db.NewContext();
        Assert.Equal(1, await after.Links.CountAsync(l => l.TargetUserId == member.Id && l.RevokedAt == null, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_new_reset_link_cancels_the_earlier_one()
    {
        var member = await app.AddUser();
        var first = await ResetToken(member.GomId);
        var second = await ResetToken(member.GomId);

        using var old = await app.Call(HttpMethod.Get, $"/api/reset#{first}");
        using var current = await app.Call(HttpMethod.Get, $"/api/reset#{second}");

        Assert.Equal(HttpStatusCode.NotFound, old.StatusCode);
        Assert.Equal(HttpStatusCode.OK, current.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_live_reset_link_says_whose_password_it_changes()
    {
        var member = await app.AddUser();
        var token = await ResetToken(member.GomId);

        using var response = await app.Call(HttpMethod.Get, $"/api/reset#{token}");

        var json = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        Assert.Equal(member.GomId, json.GetProperty("gomId").GetString());
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task Resetting_sets_the_new_password_ends_every_old_session_and_signs_in_the_new_one()
    {
        var member = await app.AddUser();
        var phone = await app.SignIn(member.GomId);
        var laptop = await app.SignIn(member.GomId);
        var token = await ResetToken(member.GomId);

        using var response = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var fresh = AppFixture.CookieValue(response)!;
        using var phoneNow = await app.Call(HttpMethod.Get, "/api/me", cookie: phone);
        using var laptopNow = await app.Call(HttpMethod.Get, "/api/me", cookie: laptop);
        using var freshNow = await app.Call(HttpMethod.Get, "/api/me", cookie: fresh);
        Assert.Equal(HttpStatusCode.Unauthorized, phoneNow.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, laptopNow.StatusCode);
        Assert.Equal(HttpStatusCode.OK, freshNow.StatusCode);
        using var oldPassword = await app.Call(HttpMethod.Post, "/api/session", new { gomId = member.GomId, password = AppFixture.Password });
        using var newPassword = await app.Call(HttpMethod.Post, "/api/session", new { gomId = member.GomId, password = NewPassword });
        Assert.Equal(HttpStatusCode.Unauthorized, oldPassword.StatusCode);
        Assert.Equal(HttpStatusCode.OK, newPassword.StatusCode);
        var link = await LinkFor(token);
        Assert.Equal(member.Id, link.TargetUserId);   // the person it was for (who used it is the same one)
        Assert.NotNull(link.ConsumedAt);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_reset_link_works_once()
    {
        var member = await app.AddUser();
        var token = await ResetToken(member.GomId);
        using var first = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });
        using var second = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = "another new password" });
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, second.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public async Task A_weak_new_password_is_a_400_and_the_link_stays_usable()
    {
        var member = await app.AddUser();
        var token = await ResetToken(member.GomId);

        using var weak = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = "short" });
        using var retry = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.Equal(HttpStatusCode.BadRequest, weak.StatusCode);
        Assert.Contains("password_too_short", await weak.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_reset_link_is_dead_after_24_hours()
    {
        var member = await app.AddUser();
        var token = await ResetToken(member.GomId);
        app.Clock.Advance(TimeSpan.FromHours(25));
        using var response = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-12")]
    public async Task A_reset_link_for_a_user_disabled_since_is_dead()
    {
        var member = await app.AddUser();
        var token = await ResetToken(member.GomId);
        await using (var db = app.Db.NewContext())
            await db.Users.Where(u => u.Id == member.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, app.Clock.Now), cancellationToken: TestContext.Current.CancellationToken);
        using var response = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task An_invite_token_does_not_work_as_a_reset_token_and_the_other_way_round()
    {
        var member = await app.AddUser();
        var invite = await app.NewInviteToken();
        var reset = await ResetToken(member.GomId);

        using var inviteAsReset = await app.Call(HttpMethod.Post, $"/api/reset#{invite}", new { password = NewPassword });
        using var resetAsInvite = await app.Call(HttpMethod.Post, $"/api/join#{reset}", new { gomId = "someone_new_1", password = NewPassword, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });

        Assert.Equal(HttpStatusCode.NotFound, inviteAsReset.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, resetAsInvite.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "SEC-21")]
    public async Task The_owner_can_list_members_and_a_member_cannot()
    {
        var member = await app.AddUser();
        var (_, ownerCookie) = await app.Owner();
        var memberCookie = await app.SignIn(member.GomId);

        using var asOwner = await app.Call(HttpMethod.Get, "/api/users", cookie: ownerCookie);
        using var asMember = await app.Call(HttpMethod.Get, "/api/users", cookie: memberCookie);

        Assert.Equal(HttpStatusCode.OK, asOwner.StatusCode);
        var text = await asOwner.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.Contains(member.GomId, text);
        Assert.DoesNotContain("passwordHash", text);
        Assert.Equal(HttpStatusCode.Forbidden, asMember.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-11")]
    public async Task A_link_for_the_owner_cannot_turn_two_step_off()
    {
        var (owner, cookie) = await app.Owner();

        using var r = await app.Call(HttpMethod.Post, $"/api/users/{owner.GomId}/reset-link", new { turnOffTwoStep = true }, cookie);

        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("owner_two_step", (await AppFixture.Json(r)).GetProperty("error").GetString());
        // One that leaves it on is the owner's to make, as anyone's is.
        using var kept = await app.Call(HttpMethod.Post, $"/api/users/{owner.GomId}/reset-link", new { turnOffTwoStep = false }, cookie);
        Assert.Equal(HttpStatusCode.OK, kept.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task A_reset_forgets_the_devices_the_account_knew_but_the_browser_that_did_it()
    {
        var member = await app.AddUser();
        await using (var db = app.Db.NewContext())
        {
            db.KnownDevices.Add(new KnownDevice { UserId = member.Id, TokenHash = Tokens.New().Hash, LastSeenAt = app.Clock.Now });
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }
        var token = await ResetToken(member.GomId);

        using var reset = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        var cookie = reset.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith(DeviceCookie.Name + "=", StringComparison.Ordinal)).Split(';')[0].Split('=', 2)[1];
        await using var check = app.Db.NewContext();
        var known = await check.KnownDevices.Where(d => d.UserId == member.Id).ToListAsync(TestContext.Current.CancellationToken);
        Assert.Equal(Tokens.Hash(cookie), Assert.Single(known).TokenHash);
    }
}
