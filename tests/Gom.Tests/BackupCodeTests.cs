using System.Net;
using System.Text.Json;
using Gom.Web.Auth;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>The one code that stands in for the phone's 6 digits.</summary>
[Trait("Requirement", "ACC-29")]
public class BackupCodeTests(AppFixture app) : IClassFixture<AppFixture>
{
    private const string NewPassword = "another long password";

    private string CodeNow(byte[] key) => Totp.Code(key, Totp.StepAt(app.Clock.Now));

    private static async Task<string?> Text(HttpResponseMessage response, string name) =>
        (await AppFixture.Json(response)).TryGetProperty(name, out var value) ? value.GetString() : null;

    /// <summary>A member who turned two-step on, and so was given a backup code.</summary>
    private async Task<(string GomId, string Cookie, byte[] Key, string Backup)> WithTwoStep()
    {
        var (user, cookie) = await app.Member();
        var key = Totp.NewKey();
        using var on = await app.Call(HttpMethod.Put, "/api/me/two-step", new { key = Totp.Base32(key), code = CodeNow(key), password = AppFixture.Password }, cookie);
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        return (user.GomId, AppFixture.CookieValue(on)!, key, (await Text(on, "backupCode"))!);
    }

    private Task<HttpResponseMessage> SignIn(string gomId, string code, string password = AppFixture.Password) =>
        app.Call(HttpMethod.Post, "/api/session", new { gomId, password, code });

    [Fact]
    public async Task Turning_two_step_on_gives_a_code_of_23_characters_and_stores_only_its_hash()
    {
        var (gomId, _, _, backup) = await WithTwoStep();

        Assert.Matches("^[0-9A-HJKMNP-TV-Z]{23}$", backup);
        await using var db = app.Db.NewContext();
        var stored = await db.Users.Where(u => u.GomId == gomId).Select(u => u.TwoStepBackupHash).SingleAsync(TestContext.Current.CancellationToken);
        Assert.Equal(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.ASCII.GetBytes(backup)), stored);
    }

    [Fact]
    [Trait("Requirement", "ACC-40")]
    public async Task It_signs_in_however_it_is_typed_and_a_new_one_is_shown()
    {
        var (gomId, _, _, backup) = await WithTwoStep();
        var typed = " " + string.Join('-', backup.ToLowerInvariant().Chunk(4).Select(c => new string(c)));

        using var response = await SignIn(gomId, typed);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var next = await Text(response, "backupCode");
        Assert.NotNull(next);
        Assert.NotEqual(backup, next);
    }

    [Fact]
    public async Task It_works_once_and_the_new_one_works_after_it()
    {
        var (gomId, _, _, backup) = await WithTwoStep();
        using var first = await SignIn(gomId, backup);
        var next = (await Text(first, "backupCode"))!;

        using var again = await SignIn(gomId, backup);
        using var after = await SignIn(gomId, next);

        Assert.Equal("invalid_code", await Text(again, "error"));
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    public async Task The_phones_code_gives_no_new_backup_code()
    {
        var (gomId, _, key, _) = await WithTwoStep();

        using var response = await SignIn(gomId, CodeNow(key));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Null(await Text(response, "backupCode"));
    }

    [Fact]
    public async Task It_does_not_sign_in_without_the_password()
    {
        var (gomId, _, _, backup) = await WithTwoStep();

        using var response = await SignIn(gomId, backup, "not the password");

        Assert.Equal("invalid_credentials", await Text(response, "error"));
        using var still = await SignIn(gomId, backup);
        Assert.Equal(HttpStatusCode.OK, still.StatusCode);
    }

    [Fact]
    public async Task It_changes_the_password_and_the_answer_holds_the_new_one()
    {
        var (_, cookie, _, backup) = await WithTwoStep();

        using var response = await app.Call(HttpMethod.Put, "/api/me/password", new { current = AppFixture.Password, password = NewPassword, code = backup }, cookie);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotEqual(backup, await Text(response, "backupCode"));
    }

    [Fact]
    public async Task It_turns_two_step_off()
    {
        var (gomId, cookie, _, backup) = await WithTwoStep();

        using var off = await app.Call(HttpMethod.Post, "/api/me/two-step/off", new { code = backup, password = AppFixture.Password }, cookie);

        Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        using var plain = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = AppFixture.Password });
        Assert.Equal(HttpStatusCode.OK, plain.StatusCode);
    }

    [Fact]
    public async Task A_new_one_can_be_made_with_the_password_and_a_code_and_the_old_one_ends()
    {
        var (gomId, cookie, key, backup) = await WithTwoStep();

        using var made = await app.Call(HttpMethod.Post, "/api/me/two-step/backup-code", new { code = CodeNow(key), password = AppFixture.Password }, cookie);

        Assert.Equal(HttpStatusCode.OK, made.StatusCode);
        var next = (await Text(made, "backupCode"))!;
        using var old = await SignIn(gomId, backup);
        using var fresh = await SignIn(gomId, next);
        Assert.Equal("invalid_code", await Text(old, "error"));
        Assert.Equal(HttpStatusCode.OK, fresh.StatusCode);
    }

    [Theory]
    [InlineData("not the password", true, "wrong_password")]
    [InlineData(AppFixture.Password, false, "invalid_code")]
    public async Task A_new_one_is_refused_without_both(string password, bool rightCode, string error)
    {
        var (gomId, cookie, key, backup) = await WithTwoStep();
        var code = rightCode ? CodeNow(key) : Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5);

        using var response = await app.Call(HttpMethod.Post, "/api/me/two-step/backup-code", new { code, password }, cookie);

        Assert.Equal(error, await Text(response, "error"));
        using var old = await SignIn(gomId, backup);
        Assert.Equal(HttpStatusCode.OK, old.StatusCode);
    }

    [Fact]
    public async Task Without_two_step_there_is_none_to_make()
    {
        var (_, cookie) = await app.Member();

        using var response = await app.Call(HttpMethod.Post, "/api/me/two-step/backup-code", new { code = "123456", password = AppFixture.Password }, cookie);

        Assert.Equal("two_step_off", await Text(response, "error"));
    }

    [Fact]
    [Trait("Requirement", "ACC-13")]
    public async Task Deleting_the_account_removes_both()
    {
        var (gomId, cookie, _, _) = await WithTwoStep();

        using var deleted = await app.Call(HttpMethod.Delete, "/api/me", new { gomId, password = AppFixture.Password }, cookie);

        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        await using var db = app.Db.NewContext();
        var row = await db.Users.Where(u => u.GomId == gomId).Select(u => new { u.TwoStepKey, u.TwoStepBackupHash }).SingleAsync(TestContext.Current.CancellationToken);
        Assert.Null(row.TwoStepKey);
        Assert.Null(row.TwoStepBackupHash);
    }

    // ---- the owner's reset link

    private async Task<string> ResetLink(string gomId, object? choice = null)
    {
        var (_, owner) = await app.Owner();
        using var link = await app.Call(HttpMethod.Post, $"/api/users/{gomId}/reset-link", choice, owner);
        return (await Text(link, "token"))!;
    }

    [Fact]
    [Trait("Requirement", "ACC-23")]
    public async Task A_reset_keeps_two_step_on_and_asks_for_a_code()
    {
        var (gomId, _, _, _) = await WithTwoStep();
        var token = await ResetLink(gomId);

        using var peek = await app.Call(HttpMethod.Get, $"/api/reset#{token}");
        using var without = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.True((await AppFixture.Json(peek)).GetProperty("twoStep").GetBoolean());
        Assert.Equal("code_required", await Text(without, "error"));
        Assert.Null(AppFixture.CookieValue(without));
    }

    [Fact]
    [Trait("Requirement", "ACC-23")]
    public async Task A_reset_with_the_backup_code_takes_them_in_and_leaves_two_step_on()
    {
        var (gomId, _, key, backup) = await WithTwoStep();
        var token = await ResetLink(gomId);

        using var reset = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword, code = backup });

        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        Assert.NotNull(await Text(reset, "backupCode"));
        using var passwordOnly = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = NewPassword });
        Assert.Equal("code_required", await Text(passwordOnly, "error"));
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task Wrong_codes_at_a_reset_are_counted_and_leave_the_link_unused()
    {
        var (gomId, _, key, _) = await WithTwoStep();
        var token = await ResetLink(gomId);
        var wrong = Totp.Code(key, Totp.StepAt(app.Clock.Now) + 5);
        var last = HttpStatusCode.OK;

        for (var i = 0; i < 11; i++)
        {
            using var response = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword, code = wrong });
            last = response.StatusCode;
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, last);
        app.Clock.Advance(TimeSpan.FromHours(1));
        using var right = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword, code = CodeNow(key) });
        Assert.Equal(HttpStatusCode.OK, right.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "ACC-11")]
    public async Task A_reset_link_made_to_turn_two_step_off_does()
    {
        var (gomId, _, _, _) = await WithTwoStep();
        var token = await ResetLink(gomId, new { turnOffTwoStep = true });

        using var reset = await app.Call(HttpMethod.Post, $"/api/reset#{token}", new { password = NewPassword });

        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        using var plain = await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = NewPassword });
        Assert.Equal(HttpStatusCode.OK, plain.StatusCode);
    }
}

/// <summary>The owner's parts wait for two-step sign-in.</summary>
[Trait("Requirement", "OWN-11")]
public class OwnerNeedsTwoStepTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    public async Task Without_two_step_the_owner_is_refused_and_told_why()
    {
        var owner = await app.AddUser("plain_owner", owner: true);
        var cookie = await app.SignIn(owner.GomId);

        foreach (var path in new[] { "/api/users", "/api/invites", "/api/owner/storage" })
        {
            using var response = await app.Call(HttpMethod.Get, path, cookie: cookie);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            Assert.Equal("two_step_required", (await AppFixture.Json(response)).GetProperty("error").GetString());
        }
        using var me = await app.Call(HttpMethod.Get, "/api/me", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);

        await app.TurnOnTwoStep(owner);

        using var allowed = await app.Call(HttpMethod.Get, "/api/users", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, allowed.StatusCode);
    }

}

[Trait("Requirement", "OWN-11")]
public class OwnerPacksNeedTwoStepTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    public async Task Without_two_step_the_owner_cannot_change_the_packs_that_have_no_maker()
    {
        var owner = await app.AddUser("pack_owner", owner: true);
        var cookie = await app.SignIn(owner.GomId);
        var pack = Guid.NewGuid();
        await using (var db = app.Db.NewContext())
        {
            db.StickerPacks.Add(new Gom.Web.Data.StickerPack { Id = pack, Name = "Cũ", CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }

        using var rename = await app.Call(HttpMethod.Put, $"/api/sticker-packs/{pack}", new { name = "Mới" }, cookie);
        using var delete = await app.Call(HttpMethod.Delete, $"/api/sticker-packs/{pack}", cookie: cookie);

        Assert.Equal((HttpStatusCode.NotFound, HttpStatusCode.NotFound), (rename.StatusCode, delete.StatusCode));
    }
}
