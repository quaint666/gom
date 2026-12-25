using System.Net;
using System.Text;
using Gom.Web.Auth;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Gom.Tests;

/// <summary>A password with marks can be typed composed on one device and decomposed on another: it is the same password.</summary>
public class PasswordFormTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly string Composed = "mật khẩu của riêng nhà mình".Normalize(NormalizationForm.FormC);
    private static readonly string Decomposed = Composed.Normalize(NormalizationForm.FormD);
    private const string Other = "another long password";

    private Task<HttpResponseMessage> SignIn(string gomId, string password, string? code = null) =>
        app.Call(HttpMethod.Post, "/api/session", code is null ? new { gomId, password } : (object)new { gomId, password, code });

    private async Task<HttpStatusCode> Status(HttpMethod method, string path, string cookie, object body)
    {
        using var r = await app.Call(method, path, body, cookie);
        return r.StatusCode;
    }

    /// <summary>A hash of the password exactly as typed, as every version before this one stored it.</summary>
    private async Task StoredAsTyped(Guid user, string password)
    {
        var rounds = app.Factory.Services.GetRequiredService<IOptions<AuthOptions>>().Value.PasswordIterations;
        var hash = new PasswordHasher<object>(Options.Create(new PasswordHasherOptions { IterationCount = rounds })).HashPassword(new object(), password);
        await using var db = app.Db.NewContext();
        await db.Users.Where(u => u.Id == user).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, hash), TestContext.Current.CancellationToken);
    }

    [Fact]
    [Trait("Requirement", "ACC-34")]
    public async Task A_password_set_in_one_form_signs_in_typed_in_the_other()
    {
        var one = await app.AddUser(password: Decomposed);
        var two = await app.AddUser(password: Composed);

        using var composed = await SignIn(one.GomId, Composed);
        using var decomposed = await SignIn(two.GomId, Decomposed);

        Assert.Equal((HttpStatusCode.OK, HttpStatusCode.OK), (composed.StatusCode, decomposed.StatusCode));
    }

    [Fact]
    [Trait("Requirement", "ACC-34")]
    public async Task A_password_set_before_keeps_working_and_from_then_on_in_either_form()
    {
        var user = await app.AddUser();
        await StoredAsTyped(user.Id, Decomposed);

        using var asTyped = await SignIn(user.GomId, Decomposed);
        using var composed = await SignIn(user.GomId, Composed);

        Assert.Equal((HttpStatusCode.OK, HttpStatusCode.OK), (asTyped.StatusCode, composed.StatusCode));
    }

    [Fact]
    [Trait("Requirement", "ACC-34")]
    public async Task Changing_the_password_takes_the_current_one_in_either_form_also_one_set_before()
    {
        var (user, cookie) = await app.Member();
        await StoredAsTyped(user.Id, Decomposed);
        Assert.Equal(HttpStatusCode.NoContent, await Status(HttpMethod.Put, "/api/me/password", cookie, new { current = Decomposed, password = Other }));

        var (second, fresh) = await app.Member();
        await StoredAsTyped(second.Id, Composed);
        Assert.Equal(HttpStatusCode.NoContent, await Status(HttpMethod.Put, "/api/me/password", fresh, new { current = Decomposed, password = Decomposed }));
        using var after = await SignIn(second.GomId, Composed);
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-34")]
    public async Task Turning_two_step_on_signing_in_with_it_and_deleting_the_account_take_either_form()
    {
        var (user, cookie) = await app.Member();
        await StoredAsTyped(user.Id, Composed);
        string key;
        using (var fresh = await app.Call(HttpMethod.Get, "/api/me/two-step/new", cookie: cookie))
            key = (await AppFixture.Json(fresh)).GetProperty("key").GetString()!;
        string Code(int steps) => Totp.Code(Totp.FromBase32(key)!, Totp.StepAt(app.Clock.Now) + steps);

        using var on = await app.Call(HttpMethod.Put, "/api/me/two-step", new { key, code = Code(-1), password = Decomposed }, cookie);
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        using var signedIn = await SignIn(user.GomId, Decomposed, Code(0));
        Assert.Equal(HttpStatusCode.OK, signedIn.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await Status(HttpMethod.Delete, "/api/me", AppFixture.CookieValue(signedIn)!,
            new { gomId = user.GomId, password = Decomposed }));
    }

    [Fact]
    [Trait("Requirement", "ACC-34")]
    public async Task A_wrong_password_checked_in_both_forms_is_one_wrong_try()
    {
        var user = await app.AddUser();
        for (var i = 0; i < 9; i++)
        {
            app.Clock.Advance(TimeSpan.FromMinutes(1));   // past the short wait after a few, far short of the hour after ten
            using var wrong = await SignIn(user.GomId, Decomposed);
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        }

        app.Clock.Advance(TimeSpan.FromMinutes(1));
        using var right = await SignIn(user.GomId, AppFixture.Password);

        Assert.Equal(HttpStatusCode.OK, right.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public void A_dummy_check_hashes_as_often_as_a_wrong_password_does()
    {
        // One hash for each form that differs, so an ID that does not exist takes as long as one that does.
        Assert.Equal([Composed, Decomposed], PasswordService.Forms(Decomposed));
        Assert.Equal([Composed], PasswordService.Forms(Composed));
    }
}
