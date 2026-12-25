using System.Net;
using Gom.Web.Auth;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Gom.Tests;

/// <summary>Accounts, by what they must do (docs/requirements.md, ACC): what the other test files leave open.</summary>
public class AccountSpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "ACC-3")]
    public async Task Sending_a_new_Gom_ID_with_any_change_to_an_account_leaves_it_as_it_was()
    {
        var (user, cookie) = await app.Member();
        foreach (var (method, path, body) in new (HttpMethod, string, object)[]
        {
            (HttpMethod.Patch, "/api/me", new { displayName = "Tên mới", gomId = "another_id" }),
            (HttpMethod.Put, "/api/me/about", new { about = "Xin chào", gomId = "another_id" }),
            (HttpMethod.Put, "/api/me/language", new { language = "en", gomId = "another_id" }),
        })
        {
            using var r = await app.Call(method, path, body, cookie);
            Assert.True(r.IsSuccessStatusCode, $"{path}: {(int)r.StatusCode}");
        }
        await using var db = app.Db.NewContext();
        Assert.Equal(user.GomId, await db.Users.Where(u => u.Id == user.Id).Select(u => u.GomId).SingleAsync(Ct));
    }

    [Fact]
    [Trait("Requirement", "ACC-12")]
    public async Task Locking_a_member_deletes_nothing_of_theirs_and_they_return_to_it()
    {
        var (_, owner) = await app.Owner();
        var (a, ca) = await app.Member();
        var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        using (var sent = await app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "vẫn còn đây" }, ca)) Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        async Task<(int Messages, int Friends, int Chats)> Theirs()
        {
            await using var db = app.Db.NewContext();
            return (await db.Messages.CountAsync(m => m.SenderId == a.Id, Ct), await db.Friendships.CountAsync(f => f.UserLow == a.Id || f.UserHigh == a.Id, Ct),
                await db.Members.CountAsync(m => m.UserId == a.Id, Ct));
        }
        var before = await Theirs();

        using (var locked = await app.Call(HttpMethod.Post, $"/api/users/{a.GomId}/disable", cookie: owner)) Assert.Equal(HttpStatusCode.NoContent, locked.StatusCode);
        Assert.Equal(before, await Theirs());

        using (var opened = await app.Call(HttpMethod.Post, $"/api/users/{a.GomId}/enable", cookie: owner)) Assert.Equal(HttpStatusCode.NoContent, opened.StatusCode);
        using var history = await app.Call(HttpMethod.Get, $"/api/conversations/{chat}/messages", cookie: await app.SignIn(a.GomId));
        Assert.Contains("vẫn còn đây", (await AppFixture.Json(history)).GetProperty("messages")[0].GetProperty("body").GetString());
    }

    /// <summary>Counts the checks made against the dummy hash. Time itself is not measured: a test must not depend on the clock.</summary>
    private sealed class Counting() : PasswordService(1_000)
    {
        public int Dummies;
        public override void BurnTime(string password)
        {
            Interlocked.Increment(ref Dummies);
            base.BurnTime(password);
        }
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task An_ID_that_does_not_exist_is_checked_against_a_dummy_hash_so_it_takes_as_long()
    {
        var (user, _) = await app.Member();
        var passwords = new Counting();
        await using var factory = app.Factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.RemoveAll<PasswordService>();
            s.AddSingleton<PasswordService>(passwords);
        }));
        using var client = factory.CreateClient();
        async Task Try(string gomId)
        {
            using var r = await AppFixture.Send(client, HttpMethod.Post, "/api/session", new { gomId, password = "not the password" });
            Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        }

        await Try(user.GomId);
        Assert.Equal(0, passwords.Dummies);   // a real account is checked against its own hash
        await Try("nobody_here");
        Assert.Equal(1, passwords.Dummies);
    }

    [Fact]
    [Trait("Requirement", "ACC-6")]
    public async Task A_deleted_account_is_checked_against_the_dummy_hash_too()
    {
        var (user, cookie) = await app.Member();
        using (var deleted = await app.Call(HttpMethod.Delete, "/api/me", new { gomId = user.GomId, password = AppFixture.Password }, cookie)) Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        var passwords = new Counting();
        await using var factory = app.Factory.WithWebHostBuilder(b => b.ConfigureTestServices(s =>
        {
            s.RemoveAll<PasswordService>();
            s.AddSingleton<PasswordService>(passwords);
        }));
        using var client = factory.CreateClient();

        using var answer = await AppFixture.Send(client, HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = "not the password" });

        Assert.Equal(HttpStatusCode.Unauthorized, answer.StatusCode);
        Assert.Equal(1, passwords.Dummies);
    }

    [Fact]
    [Trait("Requirement", "ACC-13")]
    public async Task The_Gom_ID_of_a_deleted_account_is_not_given_to_anyone_again()
    {
        var (gone, cookie) = await app.Member();
        using (var deleted = await app.Call(HttpMethod.Delete, "/api/me", new { gomId = gone.GomId, password = AppFixture.Password }, cookie)) Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        var token = await app.NewInviteToken();

        using var again = await app.Call(HttpMethod.Post, $"/api/join#{token}", new { gomId = gone.GomId.ToUpperInvariant(), password = AppFixture.Password, acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version });

        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
    }
}
