using System.Net;
using Gom.Web.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Gom.Tests;

/// <summary>Two-step keys are kept sealed under TwoStep__EncryptionKey (H, 2026-12-02).</summary>
[Trait("Requirement", "SEC-11")]
public class TwoStepKeyTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly byte[] Key = "12345678901234567890"u8.ToArray();
    private static readonly TwoStepKeys Mine = TwoStepKeys.Parse(TestKeys.TwoStep);
    private static readonly TwoStepKeys Other = TwoStepKeys.Parse(Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)(i * 7)).ToArray()));

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public void A_key_is_sealed_to_its_person_and_to_the_servers_key()
    {
        var me = Guid.NewGuid();
        var sealedKey = Mine.Seal(Key, me);
        Assert.Equal(TwoStepKeys.SealedBytes, sealedKey.Length);
        Assert.True(sealedKey.AsSpan().IndexOf(Key) < 0, "the raw key is in it");
        Assert.Equal(Key, Mine.Open(sealedKey, me));
        Assert.NotEqual(sealedKey, Mine.Seal(Key, me));      // a new nonce each time
        Assert.Null(Mine.Open(sealedKey, Guid.NewGuid()));   // copied onto another account
        Assert.Null(Other.Open(sealedKey, me));              // another server key
        var tampered = (byte[])sealedKey.Clone();
        tampered[20] ^= 1;
        Assert.Null(Mine.Open(tampered, me));
        Assert.Null(Mine.Open(sealedKey[..30], me));
        Assert.Null(Mine.Open(Key, me));                     // not sealed at all
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not base64 at all!")]
    [InlineData("AAECAwQFBgcICQoLDA0ODw==")]   // 16 bytes
    [Trait("Requirement", "SEC-11")]
    public void The_servers_key_must_be_32_bytes_of_base64(string? setting)
    {
        var e = Assert.Throws<InvalidOperationException>(() => TwoStepKeys.Parse(setting));
        Assert.Contains("TwoStep__EncryptionKey", e.Message);
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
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
        Assert.Equal(HttpStatusCode.OK, on.StatusCode);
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
    [Trait("Requirement", "SEC-11")]
    public async Task What_the_database_holds_is_sealed_and_signing_in_with_a_code_still_works()
    {
        var (user, _, bytes) = await WithTwoStep();
        var stored = await Stored(user.Id);
        Assert.Equal(TwoStepKeys.SealedBytes, stored.Length);
        Assert.True(stored.AsSpan().IndexOf(bytes) < 0, "the raw key is in the database");
        using var ok = await SignInWith(user.GomId, bytes);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
    }

    /// <summary>Gom 1.8 and 1.9 sealed the keys kept raw before them. One still raw (an old backup restored) must be said out loud.</summary>
    [Fact]
    [Trait("Requirement", "SEC-11")]
    public async Task A_key_still_stored_unsealed_is_not_taken_and_stops_the_start()
    {
        var (user, _, bytes) = await WithTwoStep();
        var sealedKey = await Stored(user.Id);
        async Task Keep(byte[] stored)
        {
            await using var db = app.Db.NewContext();
            await db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, stored), TestContext.Current.CancellationToken);
        }
        await Keep(bytes);   // as 1.7 kept it
        try
        {
            using (var signIn = await SignInWith(user.GomId, bytes)) Assert.NotEqual(HttpStatusCode.OK, signIn.StatusCode);
            var e = await Assert.ThrowsAsync<InvalidOperationException>(() => Startup(Mine).StartAsync(CancellationToken.None));
            Assert.Contains("unsealed", e.Message);
            Assert.Equal(bytes, await Stored(user.Id));
        }
        finally { await Keep(sealedKey); }   // the class shares its database
    }

    private static readonly string OtherSetting = Convert.ToBase64String(Enumerable.Range(1, 32).Select(i => (byte)(i * 7)).ToArray());

    /// <summary>Runs, then puts every stored key back: the class shares its database.</summary>
    private async Task KeepingStoredKeys(Func<Task> act)
    {
        await using var db = app.Db.NewContext();
        var before = await db.Users.Where(u => u.TwoStepKey != null).Select(u => new { u.Id, u.TwoStepKey }).ToListAsync();
        try { await act(); }
        finally
        {
            foreach (var row in before)
                await db.Users.Where(u => u.Id == row.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, row.TwoStepKey));
        }
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public async Task Keys_sealed_under_the_previous_key_are_sealed_again_at_start()
    {
        var (user, _, bytes) = await WithTwoStep();
        await KeepingStoredKeys(async () =>
        {
            await Startup(TwoStepKeys.Parse(OtherSetting, TestKeys.TwoStep)).StartAsync(CancellationToken.None);

            var stored = await Stored(user.Id);
            Assert.Equal(bytes, Other.Open(stored, user.Id));   // with the new key alone
            Assert.Null(Mine.Open(stored, user.Id));
            await Startup(Other).StartAsync(CancellationToken.None);   // the previous one can now be taken out
        });
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public async Task The_setting_for_the_previous_key_is_read()
    {
        var (user, _, bytes) = await WithTwoStep();
        await KeepingStoredKeys(async () =>
        {
            await using var factory = app.Factory.WithWebHostBuilder(b =>
            {
                b.UseSetting("TwoStep:EncryptionKey", OtherSetting);
                b.UseSetting("TwoStep:PreviousEncryptionKey", TestKeys.TwoStep);
            });
            using var client = factory.CreateClient();   // starting is what seals them again

            Assert.Equal(bytes, Other.Open(await Stored(user.Id), user.Id));
        });
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public void A_key_sealed_under_the_previous_key_still_opens()
    {
        var me = Guid.NewGuid();
        Assert.Equal(Key, TwoStepKeys.Parse(OtherSetting, TestKeys.TwoStep).Open(Mine.Seal(Key, me), me));
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public void A_previous_key_of_the_wrong_shape_is_refused()
    {
        var e = Assert.Throws<InvalidOperationException>(() => TwoStepKeys.Parse(TestKeys.TwoStep, "short"));
        Assert.Contains("TwoStep__PreviousEncryptionKey", e.Message);
    }

    [Fact]
    [Trait("Requirement", "SEC-11")]
    public async Task A_server_key_that_does_not_open_the_stored_keys_stops_the_start_instead_of_locking_people_out()
    {
        await WithTwoStep();
        var e = await Assert.ThrowsAsync<InvalidOperationException>(() => Startup(Other).StartAsync(CancellationToken.None));
        Assert.Contains("does not open", e.Message);
        await Startup(Mine).StartAsync(CancellationToken.None);   // the right one is fine
    }
}
