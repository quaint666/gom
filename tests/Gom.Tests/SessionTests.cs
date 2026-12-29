using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

public class SessionTests(AppFixture app) : IClassFixture<AppFixture>
{
    private Task<HttpResponseMessage> Call(HttpMethod method, string path, string? cookie, string? origin = AppFixture.Origin)
    {
        var client = app.Client();
        return AppFixture.Send(client, method, path, cookie: cookie, origin: origin);
    }

    [Fact]
    [Trait("Requirement", "SEC-20")]
    public async Task Me_is_401_without_a_cookie_and_with_a_made_up_one()
    {
        using var none = await Call(HttpMethod.Get, "/api/me", null);
        using var fake = await Call(HttpMethod.Get, "/api/me", "A".PadRight(43, 'A'));
        Assert.Equal(HttpStatusCode.Unauthorized, none.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, fake.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-1")]
    public async Task Me_returns_the_signed_in_user()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);

        using var response = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        Assert.Equal(user.GomId, json.GetProperty("gomId").GetString());
        Assert.True(json.TryGetProperty("isOwner", out _));
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task Signing_out_ends_that_session_and_clears_the_cookie()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);

        using var out1 = await Call(HttpMethod.Delete, "/api/session", cookie);
        using var after = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.NoContent, out1.StatusCode);
        Assert.Contains("expires=", AppFixture.SetCookieHeader(out1)!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
        Assert.NotNull((await app.SessionsOf(user.Id)).Single().RevokedAt);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task A_session_unused_for_30_days_is_over()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);

        app.Clock.Advance(TimeSpan.FromDays(31));
        using var response = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task Use_slides_the_expiry_and_reissues_the_cookie_with_no_end_for_a_device_in_use()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);

        for (var month = 1; month <= 5; month++)
        {
            app.Clock.Advance(TimeSpan.FromDays(29));
            using var used = await Call(HttpMethod.Get, "/api/me", cookie);
            Assert.Equal(HttpStatusCode.OK, used.StatusCode);
            Assert.NotNull(AppFixture.SetCookieHeader(used));   // a fresh expiry for the browser
            // 30 days, and the day the written-down use may be behind.
            Assert.Equal(app.Clock.Now.AddDays(31), (await app.SessionsOf(user.Id)).Single().ExpiresAt);
        }
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task A_device_used_every_30_days_stays_signed_in_even_when_its_last_use_was_not_written_down()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);
        app.Clock.Advance(TimeSpan.FromHours(23));
        using (var used = await Call(HttpMethod.Get, "/api/me", cookie)) Assert.Equal(HttpStatusCode.OK, used.StatusCode);
        app.Clock.Advance(TimeSpan.FromDays(29.5));

        using var later = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.OK, later.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task A_server_that_sets_a_longest_session_still_ends_it_then()
    {
        using var capped = app.Factory.WithWebHostBuilder(b => b.UseSetting("Auth:SessionMaxDays", "40"));
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);
        var started = (await app.SessionsOf(user.Id)).Single().CreatedAt;
        using var client = capped.CreateClient(new() { BaseAddress = new Uri("https://localhost") });
        async Task<HttpStatusCode> Me()
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/me");
            request.Headers.Add("Cookie", $"__Host-gom={cookie}");
            using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);
            return response.StatusCode;
        }

        app.Clock.Advance(TimeSpan.FromDays(29));
        Assert.Equal(HttpStatusCode.OK, await Me());
        Assert.Equal(started.AddDays(40), (await app.SessionsOf(user.Id)).Single().ExpiresAt);
        app.Clock.Advance(TimeSpan.FromDays(12));
        Assert.Equal(HttpStatusCode.Unauthorized, await Me());
    }

    [Fact]
    // no requirement: how often the database is written
    public async Task Last_seen_is_not_written_on_every_request()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);
        var first = (await app.SessionsOf(user.Id)).Single().LastSeenAt;

        app.Clock.Advance(TimeSpan.FromHours(3));
        using var again = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        Assert.Null(AppFixture.SetCookieHeader(again));
        Assert.Equal(first, (await app.SessionsOf(user.Id)).Single().LastSeenAt);
    }

    [Fact]
    [Trait("Requirement", "ACC-12")]
    public async Task Disabling_a_user_ends_their_sessions_at_once()
    {
        var user = await app.AddUser();
        var cookie = await app.SignIn(user.GomId);
        await using (var db = app.Db.NewContext())
            await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, app.Clock.Now), cancellationToken: TestContext.Current.CancellationToken);

        using var response = await Call(HttpMethod.Get, "/api/me", cookie);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task The_list_shows_only_my_sessions_and_marks_the_current_one()
    {
        var me = await app.AddUser();
        var other = await app.AddUser();
        var phone = await app.SignIn(me.GomId, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1");
        await app.SignIn(me.GomId, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0");
        await app.SignIn(other.GomId);

        using var response = await Call(HttpMethod.Get, "/api/sessions", phone);

        var list = (await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken)).EnumerateArray().ToList();
        Assert.Equal(2, list.Count);
        Assert.Single(list, s => s.GetProperty("current").GetBoolean());
        Assert.Contains(list, s => s.GetProperty("deviceLabel").GetString() == "Safari on iPhone" && s.GetProperty("current").GetBoolean());
        Assert.Contains(list, s => s.GetProperty("deviceLabel").GetString() == "Firefox on Windows");
        Assert.DoesNotContain("tokenHash", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }

    private Task<HttpResponseMessage> End(Guid session, string cookie, string? password = AppFixture.Password) =>
        app.Call(HttpMethod.Delete, $"/api/sessions/{session}", new { password }, cookie);

    [Theory]
    [Trait("Requirement", "ACC-8")]
    [InlineData(null, "missing_fields")]
    [InlineData("not my password at all", "wrong_password")]
    public async Task Ending_another_session_without_my_password_is_refused(string? password, string error)
    {
        var me = await app.AddUser();
        var phone = await app.SignIn(me.GomId);
        var laptop = await app.SignIn(me.GomId);
        var laptopId = (await app.SessionsOf(me.Id)).Single(s => s.TokenHash.SequenceEqual(Gom.Web.Auth.Tokens.Hash(laptop))).Id;

        using var attempt = await End(laptopId, phone, password);
        using var laptopNow = await Call(HttpMethod.Get, "/api/me", laptop);

        Assert.Equal(HttpStatusCode.BadRequest, attempt.StatusCode);
        Assert.Equal(error, (await AppFixture.Json(attempt)).GetProperty("error").GetString());
        Assert.Equal(HttpStatusCode.OK, laptopNow.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task Ending_the_session_I_am_using_needs_no_password()
    {
        var me = await app.AddUser();
        var phone = await app.SignIn(me.GomId);
        var id = (await app.SessionsOf(me.Id)).Single().Id;

        using var ended = await Call(HttpMethod.Delete, $"/api/sessions/{id}", phone);
        using var phoneNow = await Call(HttpMethod.Get, "/api/me", phone);

        Assert.Equal(HttpStatusCode.NoContent, ended.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, phoneNow.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task I_can_end_another_of_my_sessions()
    {
        var me = await app.AddUser();
        var phone = await app.SignIn(me.GomId);
        var laptop = await app.SignIn(me.GomId);
        var laptopId = (await app.SessionsOf(me.Id)).Single(s => s.TokenHash.SequenceEqual(Gom.Web.Auth.Tokens.Hash(laptop))).Id;

        using var ended = await End(laptopId, phone);
        using var laptopNow = await Call(HttpMethod.Get, "/api/me", laptop);
        using var phoneNow = await Call(HttpMethod.Get, "/api/me", phone);

        Assert.Equal(HttpStatusCode.NoContent, ended.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, laptopNow.StatusCode);
        Assert.Equal(HttpStatusCode.OK, phoneNow.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-8")]
    public async Task I_cannot_end_someone_elses_session_and_cannot_tell_it_exists()
    {
        var me = await app.AddUser();
        var other = await app.AddUser();
        var mine = await app.SignIn(me.GomId);
        var theirs = await app.SignIn(other.GomId);
        var theirId = (await app.SessionsOf(other.Id)).Single().Id;

        using var attempt = await End(theirId, mine);
        using var missing = await End(Guid.NewGuid(), mine);
        using var theirsStill = await Call(HttpMethod.Get, "/api/me", theirs);

        Assert.Equal(HttpStatusCode.NotFound, attempt.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.OK, theirsStill.StatusCode);
    }
}
