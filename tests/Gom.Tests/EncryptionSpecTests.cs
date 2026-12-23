using System.Net;
using Microsoft.AspNetCore.Hosting;

namespace Gom.Tests;

/// <summary>The app with encryption switched on.</summary>
public sealed class EncryptionAppFixture : AppFixture
{
    protected override void Settings(IWebHostBuilder b) => b.UseSetting("Encryption:Enabled", "true");
}

/// <summary>Encryption's keys (docs/requirements.md, E2E), switched off as it is by default.</summary>
public class EncryptionOffSpecTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "E2E-12")]
    public async Task With_encryption_off_a_key_address_is_not_there_and_the_page_is_told()
    {
        var (_, cookie) = await app.Member();
        using (var keys = await app.Call(HttpMethod.Get, "/api/keys", cookie: cookie)) Assert.Equal(HttpStatusCode.NotFound, keys.StatusCode);
        using var page = await app.Call(HttpMethod.Get, "/", cookie: cookie);
        Assert.Contains("&quot;encryption&quot;:false", await page.Content.ReadAsStringAsync(Ct));
    }
}

/// <summary>The same, switched on.</summary>
public class EncryptionSpecTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "E2E-12")]
    public async Task With_encryption_on_the_page_is_told()
    {
        var (_, cookie) = await app.Member();
        using var page = await app.Call(HttpMethod.Get, "/", cookie: cookie);
        Assert.Contains("&quot;encryption&quot;:true", await page.Content.ReadAsStringAsync(Ct));
    }
}
