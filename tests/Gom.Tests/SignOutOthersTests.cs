using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

public class SignOutOthersTests(AppFixture app) : IClassFixture<AppFixture>
{
    private Task<HttpResponseMessage> EndOthers(string? cookie, string? password = AppFixture.Password) =>
        app.Call(HttpMethod.Post, "/api/sessions/end-others", new { password }, cookie);

    /// <summary>An encryption device bound to each of the person's sessions, oldest first.</summary>
    private async Task<Guid[]> Devices(User user)
    {
        var sessions = await app.SessionsOf(user.Id);
        await using var db = app.Db.NewContext();
        var made = sessions.Select(s => new Device { Id = Guid.NewGuid(), UserId = user.Id, SessionId = s.Id, PublicKey = new byte[32], Certificate = new byte[64], CreatedAt = app.Clock.Now }).ToArray();
        db.Devices.AddRange(made);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        return made.Select(d => d.Id).ToArray();
    }

    private async Task<Guid> Add(User user, Guid? session, bool retired = false)
    {
        var device = new Device { Id = Guid.NewGuid(), UserId = user.Id, SessionId = session, PublicKey = new byte[32], Certificate = new byte[64], CreatedAt = app.Clock.Now, RetiredAt = retired ? app.Clock.Now : null };
        await using var db = app.Db.NewContext();
        db.Devices.Add(device);
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        return device.Id;
    }

    private async Task<bool> Removed(Guid device)
    {
        await using var db = app.Db.NewContext();
        return await db.Devices.Where(d => d.Id == device).Select(d => d.RemovedAt != null).SingleAsync(TestContext.Current.CancellationToken);
    }

    private async Task<(HttpStatusCode Status, string? Error, string? User)> Me(string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        var text = await r.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        if (r.StatusCode == HttpStatusCode.OK || text.Length == 0) return (r.StatusCode, null, null);
        var json = JsonDocument.Parse(text).RootElement;
        return (r.StatusCode, json.GetProperty("error").GetString(), json.TryGetProperty("user", out var u) ? u.GetString() : null);
    }

    [Fact]
    [Trait("Requirement", "ACC-30")]
    public async Task Every_other_session_ends_with_its_encryption_device_and_this_one_stays()
    {
        var (user, first) = await app.Member();
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        var second = await app.SignIn(user.GomId);
        app.Clock.Advance(TimeSpan.FromMinutes(1));
        var here = await app.SignIn(user.GomId);
        var devices = await Devices(user);
        var (other, theirs) = await app.Member();

        using var r = await EndOthers(here);

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(2, (await AppFixture.Json(r)).GetProperty("ended").GetInt32());
        Assert.Equal(HttpStatusCode.Unauthorized, (await Me(first)).Status);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Me(second)).Status);
        Assert.Equal(HttpStatusCode.OK, (await Me(here)).Status);
        Assert.Equal(HttpStatusCode.OK, (await Me(theirs)).Status);
        Assert.Equal(new[] { true, true, false }, new[] { await Removed(devices[0]), await Removed(devices[1]), await Removed(devices[2]) });

        // A second tap ends nobody, and leaves this one.
        using var again = await EndOthers(here);
        Assert.Equal(0, (await AppFixture.Json(again)).GetProperty("ended").GetInt32());
        Assert.Equal(HttpStatusCode.OK, (await Me(here)).Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-30")]
    public async Task A_session_that_had_already_ended_another_way_loses_its_device_and_is_told_so()
    {
        var (user, ranOut) = await app.Member();
        app.Clock.Advance(TimeSpan.FromDays(31));
        var changedAway = await app.SignIn(user.GomId);
        var here = await app.SignIn(user.GomId);
        var devices = await Devices(user);
        var rowGone = await Add(user, null);   // its session's row was cleared away long ago
        using var change = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = "another long passphrase" }, here);
        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);

        here = AppFixture.CookieValue(change) ?? here;   // the change hands this one a new cookie

        using var r = await EndOthers(here, "another long passphrase");

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);

        Assert.Equal(0, (await AppFixture.Json(r)).GetProperty("ended").GetInt32());
        Assert.Equal(new[] { true, true, false }, new[] { await Removed(devices[0]), await Removed(devices[1]), await Removed(devices[2]) });
        Assert.True(await Removed(rowGone));
        foreach (var cookie in new[] { ranOut, changedAway })
            Assert.Equal((HttpStatusCode.Unauthorized, "ended_by_you", user.Id.ToString()), await Me(cookie));
        Assert.Equal(HttpStatusCode.OK, (await Me(here)).Status);
    }

    [Fact]
    [Trait("Requirement", "ACC-30")]
    public async Task The_device_the_page_names_as_its_own_stays_though_not_yet_on_this_session()
    {
        var (user, _) = await app.Member();
        var here = await app.SignIn(user.GomId);
        var mine = await Add(user, null);
        var other = await Add(user, null);
        var retired = await Add(user, null, retired: true);

        using var r = await app.Call(HttpMethod.Post, "/api/sessions/end-others", new { password = AppFixture.Password, device = mine }, here);

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.False(await Removed(mine));
        Assert.True(await Removed(other));
        // Replaced already: it does nothing more, and is not told to wipe (E2E-25).
        Assert.False(await Removed(retired));
    }

    [Fact]
    [Trait("Requirement", "ACC-30")]
    public async Task A_wrong_or_missing_password_or_no_session_ends_nothing()
    {
        var (user, other) = await app.Member();
        var here = await app.SignIn(user.GomId);
        var devices = await Devices(user);

        using var wrong = await EndOthers(here, "not the password at all");
        using var none = await EndOthers(here, null);
        using var signedOut = await EndOthers(null);

        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Me(other)).Status);
        Assert.False(await Removed(devices[0]));
    }

    [Fact]
    [Trait("Requirement", "ACC-31")]
    public async Task A_device_signed_out_by_its_person_is_told_so()
    {
        var (user, all) = await app.Member();
        var one = await app.SignIn(user.GomId);
        var here = await app.SignIn(user.GomId);
        var id = (await app.SessionsOf(user.Id)).Single(s => s.TokenHash.SequenceEqual(Gom.Web.Auth.Tokens.Hash(one))).Id;

        using var end = await app.Call(HttpMethod.Delete, $"/api/sessions/{id}", new { password = AppFixture.Password }, here);
        Assert.Equal(HttpStatusCode.NoContent, end.StatusCode);
        Assert.Equal((HttpStatusCode.Unauthorized, "ended_by_you", user.Id.ToString()), await Me(one));
        using var rest = await EndOthers(here);
        Assert.Equal((HttpStatusCode.Unauthorized, "ended_by_you", user.Id.ToString()), await Me(all));
    }

    [Fact]
    [Trait("Requirement", "ACC-31")]
    public async Task A_session_that_ran_out_was_signed_out_here_or_went_with_a_password_change_is_not()
    {
        var (user, ranOut) = await app.Member();
        app.Clock.Advance(TimeSpan.FromDays(31));
        var changedAway = await app.SignIn(user.GomId);
        var signedOut = await app.SignIn(user.GomId);
        var here = await app.SignIn(user.GomId);
        using var bye = await app.Call(HttpMethod.Delete, "/api/session", cookie: signedOut);
        using var change = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = "another long passphrase" }, here);
        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);

        foreach (var cookie in new[] { ranOut, changedAway, signedOut, "A".PadRight(43, 'A') })
            Assert.Equal((HttpStatusCode.Unauthorized, null, null), await Me(cookie));
    }

    [Fact]
    [Trait("Requirement", "ACC-33")]
    public async Task Signing_out_and_deleting_the_account_drop_the_browsers_cache_and_nothing_else_does()
    {
        static string? Header(HttpResponseMessage r) => r.Headers.TryGetValues("Clear-Site-Data", out var v) ? string.Join(",", v) : null;
        var (user, here) = await app.Member();
        var spare = await app.SignIn(user.GomId);
        var id = (await app.SessionsOf(user.Id)).Single(s => s.TokenHash.SequenceEqual(Gom.Web.Auth.Tokens.Hash(spare))).Id;

        using var other = await app.Call(HttpMethod.Delete, $"/api/sessions/{id}", new { password = AppFixture.Password }, here);
        using var others = await EndOthers(here);
        using var refused = await app.Call(HttpMethod.Delete, "/api/me", new { gomId = user.GomId, password = "not the password at all" }, here);
        Assert.Null(Header(other));
        Assert.Null(Header(others));
        Assert.Null(Header(refused));

        using var signOut = await app.Call(HttpMethod.Delete, "/api/session", cookie: here);
        Assert.Equal("\"cache\"", Header(signOut));

        var (gone, cookie) = await app.Member();
        using var deleted = await app.Call(HttpMethod.Delete, "/api/me", new { gomId = gone.GomId, password = AppFixture.Password }, cookie);
        Assert.Equal("\"cache\"", Header(deleted));

        var (own, session) = await app.Member();
        var ownId = (await app.SessionsOf(own.Id)).Single().Id;
        using var ended = await app.Call(HttpMethod.Delete, $"/api/sessions/{ownId}", new { }, session);
        Assert.Equal("\"cache\"", Header(ended));
    }
}
