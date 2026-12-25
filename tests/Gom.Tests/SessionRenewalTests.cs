using System.Net;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>When a session is replaced or ended: signing in again, a new password, two-step on or off.</summary>
public class SessionRenewalTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string NewPassword = "another long password";

    private async Task<HttpStatusCode> Me(string cookie)
    {
        using var response = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        return response.StatusCode;
    }

    private static async Task<string?> Error(HttpResponseMessage response) =>
        (await AppFixture.Json(response)).GetProperty("error").GetString();

    private string CodeNow(byte[] key) => Totp.Code(key, Totp.StepAt(app.Clock.Now));

    /// <summary>A member who turned two-step on from <c>cookie</c>, with the clock past the code that did it.</summary>
    private async Task<(string GomId, string Cookie, byte[] Key)> WithTwoStep()
    {
        var (user, cookie) = await app.Member();
        var key = Totp.NewKey();
        using var on = await app.Call(HttpMethod.Put, "/api/me/two-step", new { key = Totp.Base32(key), code = CodeNow(key), password = AppFixture.Password }, cookie);
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        return (user.GomId, AppFixture.CookieValue(on) ?? cookie, key);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task Signing_in_again_ends_the_session_the_browser_held()
    {
        var user = await app.AddUser();
        var old = await app.SignIn(user.GomId);
        var elsewhere = await app.SignIn(user.GomId);

        using var again = await app.Call(HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }, old);

        Assert.Equal(HttpStatusCode.Unauthorized, await Me(old));
        Assert.Equal(HttpStatusCode.OK, await Me(AppFixture.CookieValue(again)!));
        Assert.Equal(HttpStatusCode.OK, await Me(elsewhere));
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task A_refused_sign_in_leaves_the_session_the_browser_held()
    {
        var user = await app.AddUser();
        var old = await app.SignIn(user.GomId);

        using var refused = await app.Call(HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = "not the password" }, old);

        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        Assert.Equal(HttpStatusCode.OK, await Me(old));
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task Joining_by_an_invite_ends_the_session_the_browser_held()
    {
        var (_, old) = await app.Member();
        var token = await app.NewInviteToken();

        using var join = await app.Call(HttpMethod.Post, $"/api/join#{token}", new { gomId = "joins_again", password = AppFixture.Password, displayName = "Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }, old);

        Assert.Equal(HttpStatusCode.OK, join.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(old));
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task A_reset_link_opened_on_a_browser_holding_another_persons_session_ends_it()
    {
        var (_, theirs) = await app.Member();
        var (mine, _) = await app.Member();
        var (_, owner) = await app.Owner();
        using var link = await app.Call(HttpMethod.Post, $"/api/users/{mine.GomId}/reset-link", cookie: owner);
        var token = (await AppFixture.Json(link)).GetProperty("token").GetString();

        using var reset = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword }, theirs);

        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(theirs));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task A_new_password_gives_this_device_a_new_token()
    {
        var user = await app.AddUser();
        var old = await app.SignIn(user.GomId);

        using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, old);

        var renewed = AppFixture.CookieValue(response);
        Assert.NotNull(renewed);
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(old));
        Assert.Equal(HttpStatusCode.OK, await Me(renewed));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task Turning_two_step_on_ends_the_other_sessions_and_renews_this_one()
    {
        var (user, here) = await app.Member();
        var elsewhere = await app.SignIn(user.GomId);
        var key = Totp.NewKey();

        using var on = await app.Call(HttpMethod.Put, "/api/me/two-step", new { key = Totp.Base32(key), code = CodeNow(key), password = AppFixture.Password }, here);

        Assert.Equal(HttpStatusCode.Unauthorized, await Me(elsewhere));
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(here));
        Assert.Equal(HttpStatusCode.OK, await Me(AppFixture.CookieValue(on)!));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task Turning_two_step_off_ends_the_other_sessions_and_renews_this_one()
    {
        var (gomId, here, key) = await WithTwoStep();
        using var signIn = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = AppFixture.Password, code = CodeNow(key) });
        var elsewhere = AppFixture.CookieValue(signIn)!;
        app.Clock.Advance(TimeSpan.FromSeconds(30));

        using var off = await app.Call(HttpMethod.Post, "/api/me/two-step/off", new { code = CodeNow(key), password = AppFixture.Password }, here);

        Assert.Equal(HttpStatusCode.Unauthorized, await Me(elsewhere));
        Assert.Equal(HttpStatusCode.Unauthorized, await Me(here));
        Assert.Equal(HttpStatusCode.OK, await Me(AppFixture.CookieValue(off)!));
    }

    [Fact]
    [Trait("Requirement", "ACC-21")]
    public async Task With_two_step_on_a_new_password_needs_a_code()
    {
        var (gomId, here, _) = await WithTwoStep();

        using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, here);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("code_required", await Error(response));
        Assert.Equal(HttpStatusCode.OK, await Me(here));
        using var old = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = AppFixture.Password });
        Assert.Equal("code_required", await Error(old));   // the old password still passes the first step
    }

    [Fact]
    [Trait("Requirement", "ACC-21")]
    public async Task With_two_step_on_a_wrong_code_changes_nothing()
    {
        var (_, here, key) = await WithTwoStep();
        var wrong = Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5);

        using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword, code = wrong }, here);

        Assert.Equal("invalid_code", await Error(response));
        Assert.Equal(HttpStatusCode.OK, await Me(here));
    }

    [Fact]
    [Trait("Requirement", "ACC-21")]
    public async Task With_two_step_on_the_password_and_a_code_change_it()
    {
        var (gomId, here, key) = await WithTwoStep();

        using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword, code = CodeNow(key) }, here);

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        using var signIn = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = NewPassword, code = CodeNow(key) });
        Assert.Equal(HttpStatusCode.OK, signIn.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Wrong_codes_at_a_password_change_are_counted()
    {
        var (_, here, key) = await WithTwoStep();
        var wrong = Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5);
        var last = HttpStatusCode.OK;

        for (var i = 0; i < 11; i++)
        {
            using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword, code = wrong }, here);
            last = response.StatusCode;
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, last);
    }

    [Theory]
    [InlineData("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 GomAndroid", "Gom app on Android")]
    [InlineData("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Gom/3.7.0 Chrome/156.0 Electron/45.7.0 Safari/537.36", "Gom app on Linux")]
    [Trait("Requirement", "ACC-8")]
    public void The_Gom_apps_are_named_as_such(string userAgent, string label) => Assert.Equal(label, DeviceLabel.From(userAgent));

    /// <summary>
    /// Sends a request while <paramref name="change"/> is made but not yet committed, so the request reads what was there before,
    /// and commits once the request waits for it (or has not waited at all).
    /// </summary>
    private async Task<HttpResponseMessage> Meanwhile(Func<GomDbContext, Task> change, Func<Task<HttpResponseMessage>> request)
    {
        await using var db = app.Db.NewContext();
        await using var tx = await db.Database.BeginTransactionAsync();
        await change(db);
        var sent = Task.Run(request);
        await using var watch = app.Db.NewContext();
        for (var i = 0; i < 200 && !sent.IsCompleted; i++)
        {
            var waiting = await watch.Database.SqlQuery<int>($"SELECT count(*)::int AS \"Value\" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").SingleAsync();
            if (waiting > 0) break;
            await Task.Delay(25);
        }
        await tx.CommitAsync();
        return await sent;
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task A_password_change_already_on_its_way_cannot_undo_a_reset()
    {
        var (user, cookie) = await app.Member();
        var reset = app.Passwords.Hash("set by the reset link 1");

        using var late = await Meanwhile(async db =>
        {
            await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, reset));
            await db.Sessions.Where(s => s.UserId == user.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, app.Clock.Now));
        }, () => app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, cookie));

        Assert.Equal(HttpStatusCode.Unauthorized, late.StatusCode);
        await using var check = app.Db.NewContext();
        Assert.Equal(reset, await check.Users.Where(u => u.Id == user.Id).Select(u => u.PasswordHash).SingleAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task A_sign_in_with_the_old_password_does_not_slip_past_a_change()
    {
        var user = await app.AddUser();
        var changed = app.Passwords.Hash(NewPassword);

        using var late = await Meanwhile(
            db => db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, changed)),
            () => app.Call(HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }));

        Assert.Equal(HttpStatusCode.Unauthorized, late.StatusCode);
        Assert.Empty(await app.SessionsOf(user.Id));
    }
}
