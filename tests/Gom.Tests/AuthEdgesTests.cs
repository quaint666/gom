using System.Net;
using System.Net.Http.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>
/// Signing in, its sessions and its links at their edges: the moment a limit is met, and two things at the same moment. Where a
/// requirement gives a length of time and not what holds at its very end, the end is taken as over ("valid for 24 hours" ends at 24:00:00).
/// </summary>
public class AuthEdgesTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string NewPassword = "another long password";
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Put = HttpMethod.Put, Delete = HttpMethod.Delete;
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<string?> Error(HttpResponseMessage r) =>
        (await AppFixture.Json(r)).TryGetProperty("error", out var e) ? e.GetString() : null;

    private Task<HttpResponseMessage> SignIn(string gomId, string? code = null) =>
        app.Call(Post, "/api/session", new { gomId, password = AppFixture.Password, code });

    /// <summary>The owner signed in as of now: these tests move the clock past an earlier session's end.</summary>
    private async Task<string> OwnerNow()
    {
        var (owner, _) = await app.Owner();
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        using var r = await SignIn(owner.GomId, app.OwnerCode());
        return AppFixture.CookieValue(r)!;
    }

    private async Task<string> ResetLink(string gomId, string owner)
    {
        using var r = await app.Call(Post, $"/api/users/{gomId}/reset-link", null, owner);
        return (await AppFixture.Json(r)).GetProperty("token").GetString()!;
    }

    private async Task<(Guid Id, string Token)> Invite(object body, string owner)
    {
        using var r = await app.Call(Post, "/api/invites", body, owner);
        var json = await AppFixture.Json(r);
        return (json.GetProperty("id").GetGuid(), json.GetProperty("token").GetString()!);
    }

    private Task<HttpResponseMessage> Join(string token, string gomId) => app.Call(Post, $"/api/join#{token}",
        new { gomId, password = AppFixture.Password, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });

    // ---- a time limit, one second either side of it

    [Theory]
    [Trait("Requirement", "ACC-8")]
    [InlineData(-1, HttpStatusCode.OK)]
    [InlineData(0, HttpStatusCode.Unauthorized)]
    [InlineData(1, HttpStatusCode.Unauthorized)]
    public async Task A_session_not_used_for_30_days_ends_then_and_not_before(int seconds, HttpStatusCode expected)
    {
        var (_, cookie) = await app.Member();

        app.Clock.Advance(TimeSpan.FromDays(30) + TimeSpan.FromSeconds(seconds));
        using var r = await app.Call(Get, "/api/me", cookie: cookie);

        Assert.Equal(expected, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task The_list_of_sessions_leaves_out_those_that_ran_out_or_were_ended()
    {
        var (user, _) = await app.Member();
        app.Clock.Advance(TimeSpan.FromDays(30));
        var ended = await app.SignIn(user.GomId);
        var here = await app.SignIn(user.GomId, userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0");
        (await app.Call(Delete, "/api/session", cookie: ended)).Dispose();

        using var r = await app.Call(Get, "/api/sessions", cookie: here);

        Assert.Equal(["Firefox on Linux"], (await AppFixture.Json(r)).EnumerateArray().Select(s => s.GetProperty("deviceLabel").GetString()));
    }

    [Theory]
    [Trait("Requirement", "ACC-9")]
    [InlineData(-1, HttpStatusCode.OK)]
    [InlineData(0, HttpStatusCode.NotFound)]
    [InlineData(1, HttpStatusCode.NotFound)]
    public async Task A_reset_link_works_for_24_hours_and_not_a_second_more(int seconds, HttpStatusCode expected)
    {
        var user = await app.AddUser();
        var token = await ResetLink(user.GomId, await OwnerNow());

        app.Clock.Advance(TimeSpan.FromHours(24) + TimeSpan.FromSeconds(seconds));
        using var opened = await app.Call(Get, $"/api/reset#{token}");   // what the page asks before it shows the form
        using var r = await app.Call(Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.Equal((expected, expected), (opened.StatusCode, r.StatusCode));
    }

    [Theory]
    [Trait("Requirement", "INV-2")]
    [InlineData(-1, HttpStatusCode.OK)]
    [InlineData(0, HttpStatusCode.NotFound)]
    [InlineData(1, HttpStatusCode.NotFound)]
    public async Task An_invite_for_7_days_works_for_7_days_and_not_a_second_more(int seconds, HttpStatusCode expected)
    {
        var (_, token) = await Invite(new { days = 7, uses = 10 }, await OwnerNow());

        app.Clock.Advance(TimeSpan.FromDays(7) + TimeSpan.FromSeconds(seconds));
        using var opened = await app.Call(Get, $"/api/join#{token}");
        using var r = await Join(token, "edge_" + (seconds + 1));

        Assert.Equal((expected, expected), (opened.StatusCode, r.StatusCode));
    }

    // ---- two things at the same moment

    [Theory]
    [Trait("Requirement", "ACC-10")]
    [Trait("Requirement", "ACC-12")]
    [InlineData("two-step turned on")]
    [InlineData("locked")]
    public async Task A_sign_in_under_way_does_not_slip_past_a_change_to_the_account(string change)
    {
        var user = await app.AddUser();

        using var late = await app.Meanwhile(db => change == "locked"
                ? db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, app.Clock.Now))
                : db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, new byte[TwoStepKeys.SealedBytes])),
            () => SignIn(user.GomId));

        Assert.Equal(HttpStatusCode.Unauthorized, late.StatusCode);
        Assert.Empty(await app.SessionsOf(user.Id));
    }

    [Fact]
    [Trait("Requirement", "ACC-29")]
    public async Task Of_many_sign_ins_with_the_same_backup_code_at_once_exactly_one_gets_in()
    {
        var (user, cookie) = await app.Member();
        var key = Totp.NewKey();
        using var on = await app.Call(Put, "/api/me/two-step", new { key = Totp.Base32(key), code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, cookie);
        var backup = (await AppFixture.Json(on)).GetProperty("backupCode").GetString();

        // Read the code, then wait for the row: as the first of them would be, just before it takes the code.
        using var late = await app.Meanwhile(
            db => db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepBackupHash, BackupCode.Hash("0123456789ABCDEFGHJKMNP"))),
            () => SignIn(user.GomId, backup));

        Assert.Equal(HttpStatusCode.Unauthorized, late.StatusCode);
        Assert.Equal("invalid_code", await Error(late));
        using var next = await SignIn(user.GomId, "0123456789ABCDEFGHJKMNP");   // the other's new code is still the good one
        Assert.Equal(HttpStatusCode.OK, next.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_reset_link_used_by_someone_else_at_the_same_moment_sets_no_second_password()
    {
        var user = await app.AddUser();
        var token = await ResetLink(user.GomId, await OwnerNow());
        var hash = Tokens.Hash(token);

        using var late = await app.Meanwhile(
            db => db.Links.Where(l => l.TokenHash == hash).ExecuteUpdateAsync(s => s.SetProperty(l => l.ConsumedAt, app.Clock.Now)),
            () => app.Call(Post, $"/api/reset#{token}", new { password = NewPassword }));

        Assert.Equal((HttpStatusCode.NotFound, "invalid_link"), (late.StatusCode, await Error(late)));
        using var old = await SignIn(user.GomId);
        Assert.Equal(HttpStatusCode.OK, old.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "INV-3")]
    public async Task An_invite_revoked_while_someone_is_joining_lets_them_in_no_more_and_leaves_no_account()
    {
        var (id, token) = await Invite(new { days = 7, uses = 10 }, await OwnerNow());

        using var late = await app.Meanwhile(
            db => db.Links.Where(l => l.Id == id).ExecuteUpdateAsync(s => s.SetProperty(l => l.RevokedAt, app.Clock.Now)),
            () => Join(token, "just_too_late"));

        Assert.Equal((HttpStatusCode.NotFound, "invalid_link"), (late.StatusCode, await Error(late)));
        await using var db = app.Db.NewContext();
        Assert.False(await db.Users.AnyAsync(u => u.GomId == "just_too_late", Ct));
    }

    // ---- one person's own

    [Fact]
    [Trait("Requirement", "ACC-9")]
    public async Task A_reset_link_for_one_person_leaves_anothers_working()
    {
        var first = await app.AddUser();
        var second = await app.AddUser();
        var owner = await OwnerNow();
        var kept = await ResetLink(first.GomId, owner);
        await ResetLink(second.GomId, owner);

        using var r = await app.Call(Post, $"/api/reset#{kept}", new { password = NewPassword });

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Wrong_passwords_in_Settings_of_a_browser_without_its_device_cookie_do_not_hold_up_new_devices()
    {
        var (user, cookie) = await app.Member();
        for (var i = 0; i < 10; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            using var wrong = await app.Call(Put, "/api/me/password", new { current = "not the password at all", password = NewPassword }, cookie);
            Assert.Equal("wrong_password", await Error(wrong));
        }

        using var held = await app.Call(Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, cookie);
        using var elsewhere = await SignIn(user.GomId);

        Assert.Equal(HttpStatusCode.TooManyRequests, held.StatusCode);
        Assert.Equal(HttpStatusCode.OK, elsewhere.StatusCode);
    }

    [Theory]
    [Trait("Requirement", "ACC-5")]
    [InlineData("fourteen chars", HttpStatusCode.BadRequest)]
    [InlineData("fifteen chars !", HttpStatusCode.NoContent)]
    public async Task Two_step_is_turned_off_with_a_password_of_15_characters_and_not_of_14(string password, HttpStatusCode expected)
    {
        var user = await app.AddUser(password: password);
        var cookie = await app.SignIn(user.GomId, password);
        var key = await app.TurnOnTwoStep(user);

        using var off = await app.Call(Post, "/api/me/two-step/off", new { code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password }, cookie);

        Assert.Equal(expected, off.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-33")]
    public async Task Taking_back_a_request_to_join_drops_the_browsers_cache()
    {
        await using (var db = app.Db.NewContext()) await db.Site.ExecuteUpdateAsync(s => s.SetProperty(x => x.OpenSignUp, true), Ct);
        using var asked = await app.Call(Post, "/api/sign-up", new { gomId = "asked_once", password = AppFixture.Password, note = "Bạn của Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });

        using var r = await app.Call(Delete, "/api/sign-up", cookie: AppFixture.CookieValue(asked));

        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("\"cache\"", r.Headers.GetValues("Clear-Site-Data").Single());
    }

    // ---- what another site can say it is

    [Theory]
    [Trait("Requirement", "SEC-2")]
    [InlineData("null")]   // a page in a sandboxed frame, or a file
    [InlineData("http://gom.test")]
    [InlineData("https://gom.test:8443")]
    [InlineData("https://gom.test.evil.example")]
    [InlineData("https://evil.example/https://gom.test")]
    [InlineData("https://www.gom.test")]
    [InlineData("https://gom.tes")]
    [InlineData("https://gom.test, https://evil.example")]
    public async Task An_origin_that_only_looks_like_ours_is_refused(string origin)
    {
        var user = await app.AddUser();

        using var r = await app.Call(Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }, origin: origin);

        Assert.Equal((HttpStatusCode.Forbidden, "bad_origin"), (r.StatusCode, await Error(r)));
    }

    [Theory]
    [Trait("Requirement", "ACC-29")]
    [InlineData("0123456789ABCDEFGHJKMNP", "0123456789ABCDEFGHJKMNP")]
    [InlineData("o l23-456789abcdefghjkmnp", "0123456789ABCDEFGHJKMNP")]   // O is a zero, l a one
    [InlineData("OI23456789ABCDEFGHJKMNP", "0123456789ABCDEFGHJKMNP")]
    [InlineData("0123456789ABCDEFGHJKMN", null)]   // 22
    [InlineData("0123456789ABCDEFGHJKMNPQ", null)]   // 24
    [InlineData("U123456789ABCDEFGHJKMNP", null)]
    [InlineData("０123456789ABCDEFGHJKMNP", null)]   // a wide zero
    [InlineData("0123456789ABCDEFGHJKMN\0", null)]
    [InlineData("", null)]
    [InlineData("   ", null)]
    [InlineData(null, null)]
    public void A_backup_code_is_read_however_it_is_written_down(string? typed, string? read) => Assert.Equal(read, BackupCode.Read(typed));

    // RFC 6238, appendix B: the SHA-1 key "12345678901234567890" at second 1111111111 gives 14050471, so six digits are 050471.
    // Each of these is that number written some other way: none of them is the code.
    [Theory]
    [Trait("Requirement", "ACC-11")]
    [InlineData("050471", true)]
    [InlineData("050 471", true)]   // as some apps show it
    [InlineData("50471", false)]   // the leading zero left out
    [InlineData("0050471", false)]
    [InlineData("+50471", false)]
    [InlineData("-050471", false)]
    [InlineData("050471\0", false)]
    [InlineData("０５０４７１", false)]   // wide digits
    [InlineData("", false)]
    [InlineData("      ", false)]
    public void Only_the_six_digits_are_the_code(string typed, bool taken) =>
        Assert.Equal(taken, Totp.Match("12345678901234567890"u8.ToArray(), typed, DateTimeOffset.FromUnixTimeSeconds(1_111_111_111), 0) is not null);
}
