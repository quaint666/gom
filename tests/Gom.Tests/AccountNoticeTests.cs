using Microsoft.Extensions.DependencyInjection;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>What a person is told about their own account: a new sign-in to answer, and changes to how they sign in.</summary>
public class AccountNoticeTests(CallFixture app) : IClassFixture<CallFixture>
{
    private const string NewPassword = "another long password";
    private const string Pixel = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

    private sealed record Notice(Guid Id, string Kind, string Device, DateTimeOffset At);

    private async Task<List<Notice>> Notices(string cookie)
    {
        using var r = await app.Call(Get, "/api/me/notices", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).EnumerateArray().Select(n => new Notice(n.GetProperty("id").GetGuid(), n.GetProperty("kind").GetString()!,
            n.GetProperty("device").GetString()!, n.GetProperty("at").GetDateTimeOffset())).ToList();
    }

    /// <summary>Another sign-in of the same person, a minute later.</summary>
    private Task<string> Later(User user, string userAgent = Pixel, string password = AppFixture.Password)
    {
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        return app.SignIn(user.GomId, password, userAgent);
    }

    private async Task<HttpStatusCode> Status(HttpMethod method, string path, string cookie, object? body = null)
    {
        using var r = await app.Call(method, path, body, cookie);
        return r.StatusCode;
    }

    private async Task<(User User, string Old, string New, Notice Notice)> NewSignIn()
    {
        var (user, old) = await app.Member();
        var fresh = await Later(user);
        return (user, old, fresh, Assert.Single(await Notices(old)));
    }

    /// <summary>Changes the password from this session; returns its new cookie.</summary>
    private async Task<string> ChangePassword(string cookie)
    {
        using var r = await app.Call(Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword }, cookie);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        return AppFixture.CookieValue(r)!;
    }

    private async Task Subscribe(string cookie, FakeBrowser browser)
    {
        using var r = await app.Call(Put, "/api/push", browser.Subscription(), cookie);
        Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
    }

    private async Task<JsonElement> Pushed(FakeBrowser browser, int already = 0) => browser.Read((await app.Push.Next(browser.Endpoint, already)).Body);

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task A_new_sign_in_is_told_to_the_devices_signed_in_before_it_with_its_name_and_time()
    {
        var (user, old) = await app.Member();
        var fresh = await Later(user);

        var notice = Assert.Single(await Notices(old));

        Assert.Equal(("sign_in", "Chrome on Android", app.Clock.Now), (notice.Kind, notice.Device, notice.At));
        Assert.Empty(await Notices(fresh));
    }

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task A_device_signed_in_after_it_is_not_told()
    {
        var (user, _) = await app.Member();
        await Later(user);
        var third = await Later(user);

        Assert.Empty(await Notices(third));
    }

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task A_new_sign_in_is_notified_to_the_devices_signed_in_before_it_and_not_to_itself()
    {
        var (user, old) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(old, browser);

        await Later(user);

        var note = await Pushed(browser);
        Assert.Equal("Đăng nhập mới: Chrome on Android", note.GetProperty("body").GetString());
        Assert.Equal(app.Clock.Now, note.GetProperty("at").GetDateTimeOffset());
    }

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task An_open_page_is_told_to_look_again()
    {
        var (user, old) = await app.Member();
        var socket = await app.Page(old);

        await Later(user);

        Assert.True(await Gets(socket, "notices"));
    }

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task The_app_is_woken_with_no_name_and_asks_for_the_words()
    {
        var (user, old) = await app.Member();
        var phone = await app.App(old);

        await Later(user);

        var data = (await app.Fcm.Next(phone)).Data;
        var notice = Assert.Single(await Notices(old));
        Assert.Equal(("account", "sign_in", notice.Id.ToString()), (data["t"], data["kind"], data["n"]));
        Assert.DoesNotContain(data.Values, v => v.Contains("Chrome", StringComparison.Ordinal));
        using var r = await app.Call(Get, $"/api/push/notice?account={notice.Id}", cookie: old);
        var words = await AppFixture.Json(r);
        Assert.Equal("Đăng nhập mới: Chrome on Android", words.GetProperty("body").GetString());
        Assert.Equal("/", words.GetProperty("url").GetString());
        Assert.Equal(notice.At, words.GetProperty("at").GetDateTimeOffset());
    }

    [Fact]
    [Trait("Requirement", "ACC-26")]
    public async Task It_was_me_clears_the_notice_on_every_device()
    {
        var (user, first) = await app.Member();
        var second = await Later(user, "TestAgent");
        var third = await Later(user);
        var about = (await Notices(first)).Single(n => n.Device == "Chrome on Android");

        Assert.Equal(HttpStatusCode.NoContent, await Status(Post, $"/api/me/notices/{about.Id}/ok", second));

        Assert.DoesNotContain(await Notices(first), n => n.Id == about.Id);
        Assert.DoesNotContain(await Notices(second), n => n.Id == about.Id);
        Assert.Equal(HttpStatusCode.OK, await Status(Get, "/api/me", third));
    }

    [Fact]
    [Trait("Requirement", "ACC-26")]
    public async Task A_session_cannot_answer_about_itself_or_one_older_than_it()
    {
        var (user, old, fresh, notice) = await NewSignIn();
        var later = await Later(user);

        foreach (var cookie in new[] { fresh, later })
        {
            Assert.Equal(HttpStatusCode.NotFound, await Status(Post, $"/api/me/notices/{notice.Id}/ok", cookie));
            Assert.Equal(HttpStatusCode.NotFound, await Status(Post, $"/api/me/notices/{notice.Id}/not-me", cookie, new { password = AppFixture.Password }));
        }

        Assert.Contains(await Notices(old), n => n.Id == notice.Id);
        Assert.Equal(HttpStatusCode.OK, await Status(Get, "/api/me", fresh));
    }

    [Fact]
    [Trait("Requirement", "ACC-26")]
    public async Task Another_person_cannot_answer()
    {
        var (_, old, _, notice) = await NewSignIn();
        var (_, stranger) = await app.Member();

        Assert.Equal(HttpStatusCode.NotFound, await Status(Post, $"/api/me/notices/{notice.Id}/ok", stranger));
        Assert.Single(await Notices(old));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("not the password")]
    [Trait("Requirement", "ACC-26")]
    public async Task Not_me_needs_the_password(string? password)
    {
        var (_, old, fresh, notice) = await NewSignIn();

        Assert.Equal(HttpStatusCode.BadRequest, await Status(Post, $"/api/me/notices/{notice.Id}/not-me", old, new { password }));

        Assert.Equal(HttpStatusCode.OK, await Status(Get, "/api/me", fresh));
        Assert.Single(await Notices(old));
    }

    [Fact]
    [Trait("Requirement", "ACC-26")]
    public async Task Not_me_ends_the_new_session_and_clears_the_notice()
    {
        var (_, old, fresh, notice) = await NewSignIn();

        Assert.Equal(HttpStatusCode.NoContent, await Status(Post, $"/api/me/notices/{notice.Id}/not-me", old, new { password = AppFixture.Password }));

        Assert.Equal(HttpStatusCode.Unauthorized, await Status(Get, "/api/me", fresh));
        Assert.Equal(HttpStatusCode.OK, await Status(Get, "/api/me", old));
        Assert.Empty(await Notices(old));
    }

    [Fact]
    [Trait("Requirement", "ACC-25")]
    public async Task The_notice_stays_after_the_new_device_signs_out()
    {
        var (_, old, fresh, notice) = await NewSignIn();
        Assert.Equal(HttpStatusCode.NoContent, await Status(Delete, "/api/session", fresh));

        Assert.Contains(await Notices(old), n => n.Id == notice.Id);
        Assert.Equal(HttpStatusCode.NoContent, await Status(Post, $"/api/me/notices/{notice.Id}/not-me", old, new { password = AppFixture.Password }));
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_new_password_is_told_to_devices_but_the_one_that_set_it()
    {
        var (user, cookie) = await app.Member();
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        var here = await ChangePassword(cookie);
        var at = app.Clock.Now;
        Assert.Empty(await Notices(here));

        var back = await Later(user, password: NewPassword);

        var notice = Assert.Single(await Notices(back));
        Assert.Equal(("password_changed", at), (notice.Kind, notice.At));
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_new_password_is_notified_to_the_devices_it_signs_out_and_not_to_the_one_that_set_it()
    {
        var (user, cookie) = await app.Member();
        using var mine = new FakeBrowser();
        using var theirs = new FakeBrowser();
        await Subscribe(cookie, mine);
        var other = await Later(user);
        await Subscribe(other, theirs);
        await Pushed(mine);   // of the other sign-in

        await ChangePassword(cookie);

        Assert.Equal("Mật khẩu của bạn đã được đổi", (await Pushed(theirs)).GetProperty("body").GetString());
        // The one that set it has only heard of the other sign-in.
        Assert.Single(app.Push.To(mine.Endpoint));
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task Two_step_turned_on_and_off_is_told()
    {
        var (user, cookie) = await app.Member();
        var key = Totp.NewKey();
        using var on = await app.Call(Put, "/api/me/two-step", new { key = Totp.Base32(key), code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, cookie);
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        using var off = await app.Call(Post, "/api/me/two-step/off", new { code = Totp.Code(key, Totp.StepAt(app.Clock.Now)), password = AppFixture.Password }, AppFixture.CookieValue(on));
        Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);

        var back = await Later(user);

        Assert.Equal(["two_step_off", "two_step_on"], (await Notices(back)).Select(n => n.Kind));
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task Two_step_turned_off_by_the_server_command_is_told()
    {
        var (user, cookie) = await app.Member();
        await app.TurnOnTwoStep(user);
        await using (var db = app.Db.NewContext()) await TwoStepEndpoints.TurnOffFromCommand(db, user.GomId, app.Clock.Now, app.Factory.Services.GetRequiredService<AuthLog>(), CancellationToken.None);

        Assert.Equal("two_step_off", Assert.Single(await Notices(await Later(user))).Kind);   // signed out, so read on signing in again
    }

    private async Task<string> ResetLink(User user, bool turnOffTwoStep = false)
    {
        var (_, owner) = await app.Owner();
        using var r = await app.Call(Post, $"/api/users/{user.GomId}/reset-link", new { turnOffTwoStep }, owner);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("token").GetString()!;
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_reset_link_made_for_someone_is_told_to_them()
    {
        var (user, cookie) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(cookie, browser);

        await ResetLink(user);

        Assert.Equal("reset_link", Assert.Single(await Notices(cookie)).Kind);
        Assert.Equal("Có người vừa tạo liên kết đặt lại mật khẩu cho bạn", (await Pushed(browser)).GetProperty("body").GetString());
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_reset_is_notified_to_the_devices_it_signs_out_and_shown_to_later_ones()
    {
        var (user, cookie) = await app.Member();
        using var browser = new FakeBrowser();
        await Subscribe(cookie, browser);
        var token = await ResetLink(user);
        await Pushed(browser);   // the link

        app.Clock.Advance(TimeSpan.FromMinutes(1));
        using var reset = await app.Call(Post, $"/api/reset#{token}", new { password = NewPassword });
        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);

        Assert.Equal("Mật khẩu của bạn đã được đặt lại", (await Pushed(browser, 1)).GetProperty("body").GetString());
        Assert.DoesNotContain(await Notices(AppFixture.CookieValue(reset)!), n => n.Kind == "password_reset");
        var back = await Later(user, password: NewPassword);
        Assert.Contains(await Notices(back), n => n.Kind == "password_reset");
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task Two_notifications_of_the_same_moment_do_not_take_each_others_place()
    {
        var (user, cookie) = await app.Member();
        await app.TurnOnTwoStep(user);
        using var browser = new FakeBrowser();
        await Subscribe(cookie, browser);
        var token = await ResetLink(user, turnOffTwoStep: true);
        await Pushed(browser);   // the link

        using var reset = await app.Call(Post, $"/api/reset#{token}", new { password = NewPassword });

        var first = await Pushed(browser, 1);
        var second = await Pushed(browser, 2);
        Assert.NotEqual(first.GetProperty("n").GetString(), second.GetProperty("n").GetString());
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_reset_that_turns_two_step_off_says_that_too()
    {
        var (user, _) = await app.Member();
        await app.TurnOnTwoStep(user);
        var token = await ResetLink(user, turnOffTwoStep: true);

        app.Clock.Advance(TimeSpan.FromMinutes(1));
        using var reset = await app.Call(Post, $"/api/reset#{token}", new { password = NewPassword });
        var back = await Later(user, password: NewPassword);

        Assert.Contains(await Notices(back), n => n.Kind == "two_step_off");
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task A_notice_stays_until_it_is_dismissed_and_then_is_gone_everywhere()
    {
        var (user, cookie) = await app.Member();
        var here = await ChangePassword(cookie);
        var one = await Later(user, password: NewPassword);
        var two = await Later(user, password: NewPassword);
        app.Clock.Advance(TimeSpan.FromDays(20));
        var notice = Assert.Single(await Notices(one), n => n.Kind == "password_changed");

        Assert.Equal(HttpStatusCode.NoContent, await Status(Post, $"/api/me/notices/{notice.Id}/ok", two));

        Assert.DoesNotContain(await Notices(one), n => n.Id == notice.Id);
        Assert.DoesNotContain(await Notices(here), n => n.Id == notice.Id);
    }

    [Fact]
    [Trait("Requirement", "ACC-28")]
    public async Task The_session_that_made_the_change_cannot_dismiss_it()
    {
        var (user, cookie) = await app.Member();
        var here = await ChangePassword(cookie);
        var back = await Later(user, password: NewPassword);
        var notice = Assert.Single(await Notices(back));

        Assert.Equal(HttpStatusCode.NotFound, await Status(Post, $"/api/me/notices/{notice.Id}/ok", here));
        Assert.Single(await Notices(back));
    }

    private static async Task<bool> Gets(WebSocket ws, string type)
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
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
}
