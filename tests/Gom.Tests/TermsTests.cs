using System.Net;
using Gom.Web.Auth;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>Accepting the terms: at joining, at asking to join, and once by someone already here.</summary>
public class TermsTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Post = HttpMethod.Post, Get = HttpMethod.Get;
    private static string NewId() => "t_" + Guid.NewGuid().ToString("N")[..10];

    private async Task<User?> Find(string gomId)
    {
        await using var db = app.Db.NewContext();
        return await db.Users.SingleOrDefaultAsync(u => u.GomId == gomId);
    }

    private async Task<bool> Needed(string cookie)
    {
        using var r = await app.Call(Get, "/api/me", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("termsNeeded").GetBoolean();
    }

    private Task<HttpResponseMessage> Accept(string? cookie, object body, string? origin = AppFixture.Origin) => app.Call(Post, "/api/me/terms", body, cookie, origin);

    private static object Both => new { version = Terms.Version, acceptTerms = true, acceptTransfer = true };

    private static object Joining(string id, string? termsVersion) =>
        new { gomId = id, password = AppFixture.Password, note = "Con của cô Lan", acceptTerms = true, acceptTransfer = true, termsVersion };

    [Fact]
    [Trait("Requirement", "TRM-1")]
    public async Task Joining_keeps_the_version_and_the_time_of_both_ticks()
    {
        var id = NewId();
        var token = await app.NewInviteToken();

        using var r = await app.Call(Post, $"/api/join#{token}", new { gomId = id, password = AppFixture.Password, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });

        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var user = (await Find(id))!;
        Assert.Equal((Terms.Version, (DateTimeOffset?)app.Clock.Now, (DateTimeOffset?)app.Clock.Now), (user.TermsVersion, user.TermsAcceptedAt, user.TransferAcceptedAt));
        Assert.False(await Needed(AppFixture.CookieValue(r)!));
    }

    [Theory]
    [Trait("Requirement", "TRM-1")]
    [InlineData("join", false, true)]
    [InlineData("join", true, false)]
    [InlineData("sign-up", false, true)]
    [InlineData("sign-up", true, false)]
    public async Task Without_both_ticks_no_account_is_made_and_the_invite_is_not_used(string how, bool terms, bool transfer)
    {
        var (_, owner) = await app.Owner();
        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner)) Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        var id = NewId();
        var token = await app.NewInviteToken();
        var path = how == "join" ? $"/api/join#{token}" : "/api/sign-up";

        using var r = await app.Call(Post, path, new { gomId = id, password = AppFixture.Password, note = "Con của cô Lan", acceptTerms = terms, acceptTransfer = transfer, termsVersion = Terms.Version });

        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("terms_required", (await AppFixture.Json(r)).GetProperty("error").GetString());
        Assert.Null(await Find(id));
        if (how == "join")
        {
            using var peek = await app.Call(Get, $"/api/join#{token}");
            Assert.Equal(HttpStatusCode.OK, peek.StatusCode);
        }
    }

    [Theory]
    [Trait("Requirement", "TRM-5")]
    [InlineData("join", "2000-01-01")]
    [InlineData("join", null)]
    [InlineData("sign-up", "2000-01-01")]
    [InlineData("sign-up", null)]
    public async Task A_join_naming_other_words_or_none_makes_no_account_and_uses_no_invite(string how, string? version)
    {
        var (_, owner) = await app.Owner();
        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner)) Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        var id = NewId();
        var path = how == "join" ? $"/api/join#{await app.NewInviteToken()}" : "/api/sign-up";

        using var r = await app.Call(Post, path, Joining(id, version));

        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("update_required", (await AppFixture.Json(r)).GetProperty("error").GetString());
        Assert.Null(await Find(id));
        // The invite, which lets one person in, is still there for the words as they are now.
        using var again = await app.Call(Post, path, Joining(id, Terms.Version));
        Assert.Equal(HttpStatusCode.OK, again.StatusCode);
    }

    [Theory]
    [Trait("Requirement", "TRM-5")]
    [InlineData("2000-01-01")]
    [InlineData(null)]
    public async Task A_later_acceptance_naming_other_words_or_none_is_refused(string? version)
    {
        var (user, cookie) = await app.Member();

        using var r = await Accept(cookie, new { version, acceptTerms = true, acceptTransfer = true });

        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Null((await Find(user.GomId))!.TermsVersion);
    }

    [Fact]
    [Trait("Requirement", "TRM-2")]
    public async Task Someone_already_here_is_asked_until_they_accept_and_a_second_tap_keeps_the_first_time()
    {
        var (user, cookie) = await app.Member();
        Assert.True(await Needed(cookie));
        var first = app.Clock.Now;
        using (var r = await Accept(cookie, Both)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        app.Clock.Advance(TimeSpan.FromDays(1));
        using (var again = await Accept(cookie, Both)) Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);

        Assert.False(await Needed(cookie));
        Assert.Equal(first, (await Find(user.GomId))!.TermsAcceptedAt);
    }

    [Fact]
    [Trait("Requirement", "TRM-2")]
    public async Task One_persons_yes_is_nobody_elses()
    {
        var (_, cookie) = await app.Member();
        var (other, theirs) = await app.Member();

        using (var r = await Accept(cookie, Both)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        Assert.True(await Needed(theirs));
        Assert.Null((await Find(other.GomId))!.TermsAcceptedAt);
    }

    [Theory]
    [Trait("Requirement", "TRM-2")]
    [InlineData(false, true, Terms.Version)]
    [InlineData(true, false, Terms.Version)]
    [InlineData(true, true, "2000-01-01")]
    public async Task Half_a_yes_or_a_yes_to_other_words_records_nothing(bool terms, bool transfer, string version)
    {
        var (user, cookie) = await app.Member();

        using var r = await Accept(cookie, new { version, acceptTerms = terms, acceptTransfer = transfer });

        Assert.False(r.IsSuccessStatusCode);
        Assert.Null((await Find(user.GomId))!.TermsVersion);
    }

    [Fact]
    [Trait("Requirement", "TRM-2")]
    public async Task A_visitor_and_another_site_cannot_accept()
    {
        var (user, cookie) = await app.Member();
        using var visitor = await Accept(null, Both);
        using var elsewhere = await Accept(cookie, Both, "https://elsewhere.test");
        Assert.Equal((HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden), (visitor.StatusCode, elsewhere.StatusCode));
        Assert.Null((await Find(user.GomId))!.TermsVersion);
    }

    [Theory]
    [Trait("Requirement", "TRM-3")]
    [InlineData("/terms")]
    [InlineData("/delete-account")]
    public async Task The_terms_and_the_deletion_page_open_signed_out(string path)
    {
        using var r = await app.Call(Get, path);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }
}
