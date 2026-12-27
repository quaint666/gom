using System.Net;
using System.Net.Http.Json;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

public class SignInLimitTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string Right = AppFixture.Password, Wrong = "not the password at all";
    private const string Stranger = "203.0.113.5", Home = "198.51.100.7";

    private sealed record Answer(HttpStatusCode Status, string? Error, int? Wait, string? Session, string? Device);

    private static string? Cookie(HttpResponseMessage response, string name) =>
        response.Headers.TryGetValues("Set-Cookie", out var all)
            ? all.FirstOrDefault(c => c.StartsWith(name + "=", StringComparison.Ordinal))?.Split(';')[0][(name.Length + 1)..] : null;

    private async Task<Answer> Call(HttpMethod method, string path, object? body, string? session = null, string? device = null, string ip = Stranger, HttpClient? on = null)
    {
        var own = on is null ? app.Client() : null;
        using var request = AppFixture.Request(method, path);
        if (body is not null) request.Content = JsonContent.Create(body);
        var cookies = new List<string>();
        if (session is not null) cookies.Add($"{SessionCookie.Name}={session}");
        if (device is not null) cookies.Add($"{DeviceCookie.Name}={device}");
        if (cookies.Count > 0) request.Headers.Add("Cookie", string.Join("; ", cookies));
        request.Headers.Add("Origin", AppFixture.Origin);
        request.Headers.Add("X-Test-Ip", ip);
        using var response = await (on ?? own!).SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var error = text.StartsWith('{') && System.Text.Json.JsonDocument.Parse(text).RootElement.TryGetProperty("error", out var e) ? e.GetString() : null;
        own?.Dispose();
        return new Answer(response.StatusCode, error, (int?)response.Headers.RetryAfter?.Delta?.TotalSeconds,
            Cookie(response, SessionCookie.Name), Cookie(response, DeviceCookie.Name));
    }

    private Task<Answer> SignIn(string gomId, string password = Right, string? device = null, string ip = Stranger, string? code = null) =>
        Call(HttpMethod.Post, "/api/session", new { gomId, password, code }, device: device, ip: ip);

    /// <summary>Wrong passwords one at a time, each after the short wait between tries is over.</summary>
    private async Task Fail(string gomId, int times, string? device = null, string ip = Stranger)
    {
        for (var i = 0; i < times; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            var answer = await SignIn(gomId, Wrong, device, ip);
            Assert.Equal((HttpStatusCode.Unauthorized, "invalid_credentials"), (answer.Status, answer.Error));
        }
    }

    /// <summary>All 30: ten, the hour, ten, the hour, ten.</summary>
    private async Task Close(string gomId, string? device = null)
    {
        for (var round = 0; round < 3; round++)
        {
            if (round > 0) app.Clock.Advance(TimeSpan.FromHours(1));
            await Fail(gomId, 10, device);
        }
    }

    /// <summary>A browser that has signed this person in: its own cookie.</summary>
    private async Task<(string Session, string Device)> Known(string gomId)
    {
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        var answer = await SignIn(gomId, ip: Home);
        Assert.Equal(HttpStatusCode.OK, answer.Status);
        return (answer.Session!, answer.Device!);
    }

    /// <summary>The owner signed in as of now: other tests move the clock far enough to end an earlier session.</summary>
    private async Task<string> OwnerNow()
    {
        var (owner, _) = await app.Owner();
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        var signedIn = await Call(HttpMethod.Post, "/api/session", new { gomId = owner.GomId, password = Right, code = app.OwnerCode() }, ip: Home);
        return signedIn.Session!;
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task After_10_wrong_tries_even_the_right_password_waits_an_hour()
    {
        var user = await app.AddUser();
        await Fail(user.GomId, 10);

        var held = await SignIn(user.GomId);
        app.Clock.Advance(TimeSpan.FromHours(1));
        var after = await SignIn(user.GomId);

        Assert.Equal((HttpStatusCode.TooManyRequests, "too_many_attempts", (int?)3600), (held.Status, held.Error, held.Wait));
        Assert.Equal(HttpStatusCode.OK, after.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task After_30_wrong_tries_the_password_is_refused_from_new_devices_for_good()
    {
        var user = await app.AddUser();
        await Close(user.GomId);
        app.Clock.Advance(TimeSpan.FromDays(30));

        var answer = await SignIn(user.GomId);

        Assert.Equal((HttpStatusCode.Forbidden, "sign_in_closed"), (answer.Status, answer.Error));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task The_count_is_still_there_after_a_restart()
    {
        var user = await app.AddUser();
        await Fail(user.GomId, 10);
        await using var restarted = app.Factory.WithWebHostBuilder(_ => { });
        using var client = restarted.CreateClient(new() { BaseAddress = new Uri(AppFixture.Origin), HandleCookies = false });

        var answer = await Call(HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = Right }, on: client);

        Assert.Equal(HttpStatusCode.TooManyRequests, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_device_that_signed_in_before_is_not_slowed_or_closed_by_a_strangers_tries()
    {
        var user = await app.AddUser();
        var (_, device) = await Known(user.GomId);
        await Close(user.GomId);

        var answer = await SignIn(user.GomId, device: device, ip: Home);

        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_known_device_has_the_same_limits_on_its_own()
    {
        var user = await app.AddUser();
        var (_, device) = await Known(user.GomId);
        await Fail(user.GomId, 10, device, Home);

        var held = await SignIn(user.GomId, device: device, ip: Home);
        var fromElsewhere = await SignIn(user.GomId, ip: "192.0.2.44");

        Assert.Equal(HttpStatusCode.TooManyRequests, held.Status);
        Assert.Equal(HttpStatusCode.OK, fromElsewhere.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_device_known_for_one_account_is_new_to_another()
    {
        var mine = await app.AddUser();
        var theirs = await app.AddUser();
        var (_, device) = await Known(mine.GomId);
        await Fail(theirs.GomId, 10);

        var answer = await SignIn(theirs.GomId, device: device, ip: Home);

        Assert.Equal(HttpStatusCode.TooManyRequests, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Each_sign_in_gives_the_device_a_new_cookie_and_the_old_one_is_forgotten()
    {
        var user = await app.AddUser();
        var (_, first) = await Known(user.GomId);
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        var second = (await SignIn(user.GomId, device: first, ip: Home)).Device!;
        await Fail(user.GomId, 10);

        var old = await SignIn(user.GomId, device: first, ip: "192.0.2.45");
        var fresh = await SignIn(user.GomId, device: second, ip: Home);

        Assert.NotEqual(first, second);
        Assert.Equal(HttpStatusCode.TooManyRequests, old.Status);
        Assert.Equal(HttpStatusCode.OK, fresh.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Signing_out_leaves_the_device_known_even_one_signed_in_before_the_limits()
    {
        var user = await app.AddUser();
        var (session, _) = await Known(user.GomId);
        var device = (await Call(HttpMethod.Delete, "/api/session", null, session: session, ip: Home)).Device;
        await Fail(user.GomId, 10);

        var answer = await SignIn(user.GomId, device: device, ip: Home);

        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task An_ID_that_does_not_exist_is_answered_the_same_way()
    {
        const string nobody = "nobody_at_all";
        await Fail(nobody, 10);
        var held = await SignIn(nobody);
        app.Clock.Advance(TimeSpan.FromHours(1));
        await Fail(nobody, 10);
        app.Clock.Advance(TimeSpan.FromHours(1));
        await Fail(nobody, 10);
        var closed = await SignIn(nobody);

        Assert.Equal((HttpStatusCode.TooManyRequests, (int?)3600), (held.Status, held.Wait));
        Assert.Equal((HttpStatusCode.Forbidden, "sign_in_closed"), (closed.Status, closed.Error));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Wrong_two_step_codes_count_and_being_asked_for_one_does_not()
    {
        var user = await app.AddUser();
        await app.TurnOnTwoStep(user);
        for (var i = 0; i < 31; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            Assert.Equal("code_required", (await SignIn(user.GomId)).Error);
        }
        for (var i = 0; i < 10; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            Assert.Equal("invalid_code", (await SignIn(user.GomId, code: "000000")).Error);
        }

        var answer = await SignIn(user.GomId, code: "000000");

        Assert.Equal(HttpStatusCode.TooManyRequests, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Wrong_passwords_in_Settings_close_only_that_devices_tries()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        object Change(string current) => new { current, password = "another long password here" };
        for (var i = 0; i < 10; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            Assert.Equal("wrong_password", (await Call(HttpMethod.Put, "/api/me/password", Change(Wrong), session, device, Home)).Error);
        }

        var held = await Call(HttpMethod.Put, "/api/me/password", Change(Right), session, device, Home);
        var newDevice = await SignIn(user.GomId, ip: "192.0.2.46");

        Assert.Equal(HttpStatusCode.TooManyRequests, held.Status);
        Assert.Equal(HttpStatusCode.OK, newDevice.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_signed_in_device_can_open_sign_in_again()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        await Close(user.GomId);
        async Task<bool> SaysClosed()
        {
            using var me = await app.Call(HttpMethod.Get, "/api/me", cookie: session);
            return (await AppFixture.Json(me)).GetProperty("signInClosed").GetBoolean();
        }
        var before = await SaysClosed();

        var reopened = await Call(HttpMethod.Post, "/api/me/sign-in/reopen", new { password = Right }, session, device, Home);
        var answer = await SignIn(user.GomId, ip: "192.0.2.47");

        Assert.Equal(HttpStatusCode.NoContent, reopened.Status);
        Assert.Equal((true, false), (before, await SaysClosed()));
        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Opening_my_sign_in_again_opens_nobody_elses_and_only_mine_says_closed()
    {
        var mine = await app.AddUser();
        var theirs = await app.AddUser();
        var (session, device) = await Known(mine.GomId);
        var (other, _) = await Known(theirs.GomId);
        await Close(theirs.GomId);
        async Task<bool> SaysClosed(string cookie)
        {
            using var me = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
            return (await AppFixture.Json(me)).GetProperty("signInClosed").GetBoolean();
        }

        Assert.Equal((false, true), (await SaysClosed(session), await SaysClosed(other)));
        var reopened = await Call(HttpMethod.Post, "/api/me/sign-in/reopen", new { password = Right }, session, device, Home);

        Assert.Equal(HttpStatusCode.NoContent, reopened.Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await SignIn(theirs.GomId, ip: "192.0.2.52")).Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Sign_in_is_said_to_be_closed_after_30_wrong_tries_by_strangers_and_not_after_29_or_ones_on_a_known_device()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        async Task<bool> SaysClosed()
        {
            using var me = await app.Call(HttpMethod.Get, "/api/me", cookie: session);
            return (await AppFixture.Json(me)).GetProperty("signInClosed").GetBoolean();
        }

        await Close(user.GomId, device);
        var afterKnown = await SaysClosed();
        await Fail(user.GomId, 10); app.Clock.Advance(TimeSpan.FromHours(1));
        await Fail(user.GomId, 10); app.Clock.Advance(TimeSpan.FromHours(1));
        await Fail(user.GomId, 9);
        var after29 = await SaysClosed();
        await Fail(user.GomId, 1);

        Assert.Equal((false, false, true), (afterKnown, after29, await SaysClosed()));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_reset_link_opens_sign_in_again_and_leaves_its_device_known()
    {
        var user = await app.AddUser();
        await Close(user.GomId);
        var owner = await OwnerNow();
        using var link = await app.Call(HttpMethod.Post, $"/api/users/{user.GomId}/reset-link", cookie: owner);
        var token = (await AppFixture.Json(link)).GetProperty("token").GetString();

        var reset = await Call(HttpMethod.Post, $"/api/reset#{token}", new { password = Right }, ip: Home);
        var elsewhere = await SignIn(user.GomId, ip: "192.0.2.48");

        Assert.NotNull(reset.Device);
        Assert.Equal(HttpStatusCode.OK, elsewhere.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task The_server_command_opens_sign_in_again_for_the_owner()
    {
        var user = await app.AddUser();
        await Close(user.GomId);
        await using (var db = app.Db.NewContext()) Assert.Contains(user.GomId, await SignInAttempts.ReopenFromCommand(db, user.GomId, CancellationToken.None));
        app.Clock.Advance(TimeSpan.FromSeconds(61));

        var answer = await SignIn(user.GomId);

        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    // no requirement: tidying, so invented IDs and forgotten browsers do not pile up
    public async Task The_cleaner_drops_stale_counts_and_devices_and_keeps_a_closed_ID_closed()
    {
        var user = await app.AddUser();
        await Known(user.GomId);
        await Close(user.GomId);
        await Fail("someone_invented", 1);
        await Close("closed_nobody");
        app.Clock.Advance(TimeSpan.FromDays(DeviceCookie.Days + 1));

        await using var db = app.Db.NewContext();
        await EndedCleaner.RunOnce(db, app.Clock.Now, 30, CancellationToken.None);

        Assert.False(await db.SignInCounts.AnyAsync(c => c.GomId == "someone_invented", TestContext.Current.CancellationToken));
        Assert.False(await db.SignInCounts.AnyAsync(c => c.Device.StartsWith("session:"), TestContext.Current.CancellationToken));
        Assert.False(await db.KnownDevices.AnyAsync(d => d.UserId == user.Id, TestContext.Current.CancellationToken));
        Assert.True(await db.SignInCounts.AnyAsync(c => c.GomId == user.GomId && c.Device == "", TestContext.Current.CancellationToken));
        Assert.True(await db.SignInCounts.AnyAsync(c => c.GomId == "closed_nobody", TestContext.Current.CancellationToken));   // as a real one is: the two cannot be told apart
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_shared_browsers_new_cookie_does_not_start_another_persons_count_again()
    {
        var mine = await app.AddUser();
        var theirs = await app.AddUser();
        var (_, device) = await Known(theirs.GomId);
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        device = (await SignIn(mine.GomId, device: device, ip: Home)).Device!;
        await Fail(theirs.GomId, 9, device, Home);
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        device = (await SignIn(mine.GomId, device: device, ip: Home)).Device!;   // the cookie changes
        await Fail(theirs.GomId, 1, device, Home);

        var answer = await SignIn(theirs.GomId, device: device, ip: Home);

        Assert.Equal((HttpStatusCode.TooManyRequests, (int?)3600), (answer.Status, answer.Wait));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_stolen_session_cannot_open_sign_in_again_without_the_password()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        await Close(user.GomId);

        var answer = await Call(HttpMethod.Post, "/api/me/sign-in/reopen", new { password = Wrong }, session, device, Home);

        Assert.Equal("wrong_password", answer.Error);
        Assert.Equal(HttpStatusCode.Forbidden, (await SignIn(user.GomId, ip: "192.0.2.49")).Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task The_server_command_also_opens_an_owners_own_closed_device()
    {
        var user = await app.AddUser();
        var (_, device) = await Known(user.GomId);
        await Close(user.GomId, device);
        await using (var db = app.Db.NewContext()) await SignInAttempts.ReopenFromCommand(db, user.GomId, CancellationToken.None);
        app.Clock.Advance(TimeSpan.FromSeconds(61));

        var answer = await SignIn(user.GomId, device: device, ip: Home);

        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_right_password_without_the_code_does_not_wipe_out_wrong_codes()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        await app.TurnOnTwoStep(user);
        for (var i = 0; i < 9; i++)
        {
            app.Clock.Advance(TimeSpan.FromSeconds(61));
            Assert.Equal("invalid_code", (await Call(HttpMethod.Post, "/api/me/two-step/off", new { code = "000000", password = Right }, session, device, Home)).Error);
        }
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        await Call(HttpMethod.Put, "/api/me/password", new { current = Right, password = "another long password here" }, session, device, Home);
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        await Call(HttpMethod.Post, "/api/me/two-step/off", new { code = "000000", password = "another long password here" }, session, device, Home);
        app.Clock.Advance(TimeSpan.FromSeconds(61));   // past every short wait: only the hour's hold is left

        var answer = await Call(HttpMethod.Post, "/api/me/two-step/off", new { code = "000000", password = "another long password here" }, session, device, Home);

        Assert.Equal(HttpStatusCode.TooManyRequests, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-5")]
    public async Task Being_told_to_change_the_password_before_turning_two_step_off_is_not_a_wrong_try()
    {
        const string ownAddress = "192.0.2.51";   // no other test's wrong tries are counted here
        var user = await app.AddUser(password: "twelve chars");
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        var session = (await SignIn(user.GomId, "twelve chars", ip: ownAddress)).Session;
        await app.TurnOnTwoStep(user);

        for (var i = 0; i < 12; i++)
        {
            var answer = await Call(HttpMethod.Post, "/api/me/two-step/off", new { code = "000000", password = "twelve chars" }, session, ip: ownAddress);
            Assert.Equal("password_short_for_two_step_off", answer.Error);
        }
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Tries_at_an_ID_before_anyone_has_it_do_not_close_the_account_made_later()
    {
        const string id = "not_yet_here";
        await Close(id);
        using var invite = await app.Call(HttpMethod.Post, "/api/invites", new { uses = 1 }, cookie: await OwnerNow());
        var token = (await AppFixture.Json(invite)).GetProperty("token").GetString();
        using (var joined = await app.Call(HttpMethod.Post, $"/api/join#{token}", new { gomId = id, password = Right, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version })) Assert.Equal(HttpStatusCode.OK, joined.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(61));

        var answer = await SignIn(id, ip: "192.0.2.50");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_device_that_stays_signed_in_stays_known()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        for (var i = 0; i < 3; i++)
        {
            app.Clock.Advance(TimeSpan.FromDays(25));
            using var client = app.Client();
            var kept = await Call(HttpMethod.Get, "/api/me", null, session, device, Home);
            Assert.Equal(device, kept.Device);
        }
        await using var db = app.Db.NewContext();

        Assert.Equal(app.Clock.Now, await db.KnownDevices.Where(d => d.UserId == user.Id).Select(d => d.LastSeenAt).SingleAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public void Addresses_in_one_IPv6_block_are_slowed_as_one()
    {
        var throttle = new SignInThrottle(app.Clock);
        for (var i = 1; i <= 3; i++) throttle.Begin("2001:db8:1:2::" + i, "id_" + i);

        Assert.True(throttle.Wait("2001:db8:1:2::ffff", "another") > TimeSpan.Zero);
        Assert.Equal(TimeSpan.Zero, throttle.Wait("2001:db8:1:3::1", "another"));
    }

    [Fact]
    [Trait("Requirement", "ACC-13")]
    public async Task Deleting_an_account_forgets_its_devices_and_counts()
    {
        var user = await app.AddUser();
        var (session, device) = await Known(user.GomId);
        await Fail(user.GomId, 1);

        var deleted = await Call(HttpMethod.Delete, "/api/me", new { gomId = user.GomId, password = AppFixture.Password }, session, device, Home);

        Assert.Equal(HttpStatusCode.NoContent, deleted.Status);
        await using var db = app.Db.NewContext();
        Assert.False(await db.KnownDevices.AnyAsync(d => d.UserId == user.Id, TestContext.Current.CancellationToken));
        Assert.False(await db.SignInCounts.AnyAsync(c => c.GomId == user.GomId, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "ACC-10")]
    public async Task A_new_password_forgets_the_other_devices_the_account_knew_and_keeps_this_one()
    {
        var user = await app.AddUser();
        var here = await Known(user.GomId);
        var other = await Known(user.GomId);
        const string next = "another long password here";

        app.Clock.Advance(TimeSpan.FromSeconds(61));
        var changed = await Call(HttpMethod.Put, "/api/me/password", new { current = Right, password = next }, here.Session, here.Device, Home);
        Assert.Equal(HttpStatusCode.NoContent, changed.Status);
        await Fail(user.GomId, 10);   // strangers' tries: whoever is not known now waits

        app.Clock.Advance(TimeSpan.FromSeconds(61));
        Assert.Equal(HttpStatusCode.TooManyRequests, (await SignIn(user.GomId, next, other.Device)).Status);
        app.Clock.Advance(TimeSpan.FromSeconds(61));
        Assert.Equal(HttpStatusCode.OK, (await SignIn(user.GomId, next, here.Device)).Status);
    }
}
