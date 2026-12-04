using System.Net;
using Gom.Web.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Gom.Tests;

/// <summary>Two-step keys are kept sealed under TwoStep__EncryptionKey (H, 2026-12-02).</summary>
public class TwoStepKeyTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly byte[] Key = "12345678901234567890"u8.ToArray();
    private static readonly TwoStepKeys Mine = TwoStepKeys.Parse(TestKeys.TwoStep);
    private static readonly TwoStepKeys Other = TwoStepKeys.Parse(Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)(i * 7)).ToArray()));

    [Fact]
    public void A_key_is_sealed_to_its_person_and_to_the_servers_key()
    {
        var me = Guid.NewGuid();
        var sealedKey = Mine.Seal(Key, me);
        Assert.Equal(TwoStepKeys.SealedBytes, sealedKey.Length);
        Assert.True(TwoStepKeys.IsSealed(sealedKey));
        Assert.True(sealedKey.AsSpan().IndexOf(Key) < 0, "the raw key is in it");
        Assert.Equal(Key, Mine.Open(sealedKey, me));
        Assert.NotEqual(sealedKey, Mine.Seal(Key, me));      // a new nonce each time
        Assert.Null(Mine.Open(sealedKey, Guid.NewGuid()));   // copied onto another account
        Assert.Null(Other.Open(sealedKey, me));              // another server key
        var tampered = (byte[])sealedKey.Clone();
        tampered[20] ^= 1;
        Assert.Null(Mine.Open(tampered, me));
        Assert.Null(Mine.Open(sealedKey[..30], me));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not base64 at all!")]
    [InlineData("AAECAwQFBgcICQoLDA0ODw==")]   // 16 bytes
    public void The_servers_key_must_be_32_bytes_of_base64(string? setting)
    {
        var e = Assert.Throws<InvalidOperationException>(() => TwoStepKeys.Parse(setting));
        Assert.Contains("TwoStep__EncryptionKey", e.Message);
    }

    [Fact]
    public async Task The_app_does_not_start_without_the_key_or_with_a_bad_one()
    {
        foreach (var setting in new[] { "", "short" })
        {
            await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b =>
            {
                b.UseSetting("ConnectionStrings:Default", app.Db.ConnectionString);
                b.UseSetting("TwoStep:EncryptionKey", setting);
            });
            var e = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
            Assert.Contains("TwoStep__EncryptionKey", e.ToString());
        }
    }

    private async Task<(Gom.Web.Data.User User, string Cookie, byte[] Bytes)> WithTwoStep()
    {
        var (user, cookie) = await app.Member();
        using var fresh = await app.Call(HttpMethod.Get, "/api/me/two-step/new", cookie: cookie);
        var json = await AppFixture.Json(fresh);
        var bytes = Totp.FromBase32(json.GetProperty("key").GetString()!)!;
        var code = Totp.Code(bytes, Totp.StepAt(app.Clock.GetUtcNow()));
        using var on = await app.Call(HttpMethod.Put, "/api/me/two-step", new { key = json.GetProperty("key").GetString(), code, password = AppFixture.Password }, cookie);
        Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        return (user, cookie, bytes);
    }

    private async Task<byte[]> Stored(Guid userId)
    {
        await using var db = app.Db.NewContext();
        return await db.Users.Where(u => u.Id == userId).Select(u => u.TwoStepKey!).SingleAsync();
    }

    private async Task<HttpResponseMessage> SignInWith(string gomId, byte[] bytes) =>
        await app.Call(HttpMethod.Post, "/api/session", new { gomId, password = AppFixture.Password, code = Totp.Code(bytes, Totp.StepAt(app.Clock.GetUtcNow())) });

    private TwoStepKeysStartup Startup(TwoStepKeys keys) => new(app.Factory.Services.GetRequiredService<IServiceScopeFactory>(), keys, NullLogger<TwoStepKeysStartup>.Instance);

    [Fact]
    public async Task What_the_database_holds_is_sealed_and_signing_in_with_a_code_still_works()
    {
        var (user, _, bytes) = await WithTwoStep();
        var stored = await Stored(user.Id);
        Assert.True(TwoStepKeys.IsSealed(stored));
        Assert.True(stored.AsSpan().IndexOf(bytes) < 0, "the raw key is in the database");
        using var ok = await SignInWith(user.GomId, bytes);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
    }

    [Fact]
    public async Task Keys_stored_raw_before_this_are_sealed_at_start_and_go_on_working()
    {
        var (user, _, bytes) = await WithTwoStep();
        await using (var db = app.Db.NewContext())
            await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, bytes), TestContext.Current.CancellationToken);   // as 1.7 kept it
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        using (var before = await SignInWith(user.GomId, bytes)) Assert.Equal(HttpStatusCode.OK, before.StatusCode);   // taken until it is sealed

        await Startup(Mine).StartAsync(CancellationToken.None);

        var stored = await Stored(user.Id);
        Assert.True(TwoStepKeys.IsSealed(stored));
        Assert.Equal(bytes, Mine.Open(stored, user.Id));
        app.Clock.Advance(TimeSpan.FromSeconds(30));
        using var after = await SignInWith(user.GomId, bytes);
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    public async Task A_server_key_that_does_not_open_the_stored_keys_stops_the_start_instead_of_locking_people_out()
    {
        await WithTwoStep();
        var e = await Assert.ThrowsAsync<InvalidOperationException>(() => Startup(Other).StartAsync(CancellationToken.None));
        Assert.Contains("does not open", e.Message);
        await Startup(Mine).StartAsync(CancellationToken.None);   // the right one is fine
    }
}
