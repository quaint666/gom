using System.Net;
using System.Text.Json;
using Gom.Web;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

/// <summary>A server set up for an Android app: its package and two signing fingerprints, one written in lower case and once more in upper.</summary>
public sealed class AppLinksFixture : AppFixture
{
    public static readonly string One = Fingerprint(0x11);
    public static readonly string Two = Fingerprint(0xA0);
    public static string Fingerprint(int start) => string.Join(':', Enumerable.Range(0, 32).Select(i => ((start + i) % 256).ToString("X2")));

    protected override void Settings(IWebHostBuilder b)
    {
        b.UseSetting("AppLinks:AndroidPackage", "io.example.gom");
        b.UseSetting("AppLinks:AndroidFingerprints:0", One.ToLowerInvariant());
        b.UseSetting("AppLinks:AndroidFingerprints:1", One);
        b.UseSetting("AppLinks:AndroidFingerprints:2", Two);
    }
}

/// <summary>/.well-known/assetlinks.json: what lets Android open an invite link in the app instead of the browser.</summary>
public class AppLinksTests(AppLinksFixture app) : IClassFixture<AppLinksFixture>
{
    [Fact]
    [Trait("Requirement", "PLT-8")]
    public async Task Names_the_package_and_each_fingerprint_once_in_upper_case_as_plain_json_with_no_redirect_and_no_sign_in()
    {
        var client = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false });
        using var response = await client.GetAsync("/.well-known/assetlinks.json", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        var statements = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)).RootElement;
        var one = Assert.Single(statements.EnumerateArray());
        Assert.Contains("delegate_permission/common.handle_all_urls", one.GetProperty("relation").EnumerateArray().Select(e => e.GetString()));
        Assert.Equal("android_app", one.GetProperty("target").GetProperty("namespace").GetString());
        Assert.Equal("io.example.gom", one.GetProperty("target").GetProperty("package_name").GetString());
        Assert.Equal([AppLinksFixture.One, AppLinksFixture.Two], one.GetProperty("target").GetProperty("sha256_cert_fingerprints").EnumerateArray().Select(e => e.GetString()));
    }
}

public class AppLoginSharingTests(AppLinksFixture app) : IClassFixture<AppLinksFixture>
{
    [Fact]
    [Trait("Requirement", "PLT-58")]
    public async Task Tells_Android_that_the_app_may_use_the_logins_saved_for_the_site()
    {
        var body = await app.Factory.CreateClient().GetStringAsync("/.well-known/assetlinks.json", TestContext.Current.CancellationToken);

        var one = Assert.Single(JsonDocument.Parse(body).RootElement.EnumerateArray());
        Assert.Contains("delegate_permission/common.get_login_creds", one.GetProperty("relation").EnumerateArray().Select(e => e.GetString()));
    }
}

public class AppLinksNotSetUpTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    [Trait("Requirement", "PLT-8")]
    public async Task Serves_nothing_when_no_app_is_set_up()
    {
        using var response = await factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false })
            .GetAsync("/.well-known/assetlinks.json", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}

public class AppLinksSettingsTests
{
    private static readonly string Good = AppLinksFixture.One;

    [Fact]
    [Trait("Requirement", "PLT-8")]
    public void Nothing_set_is_fine_and_a_package_with_a_fingerprint_is_fine()
    {
        Assert.Null(AppLinks.Problem(new AppLinksOptions()));
        Assert.Null(AppLinks.Problem(new AppLinksOptions { AndroidPackage = "io.example.gom", AndroidFingerprints = [Good] }));
        Assert.Null(AppLinks.Problem(new AppLinksOptions { AndroidPackage = "io.example.gom.staging", AndroidFingerprints = [Good, Good.ToLowerInvariant()] }));
        Assert.Null(AppLinks.Statements(new AppLinksOptions()));
    }

    [Theory]
    [Trait("Requirement", "PLT-8")]
    [InlineData("", "AB:CD")]                                        // fingerprints without a package
    [InlineData("gom", "FP")]                                        // a package has at least two parts
    [InlineData("io.example gom", "FP")]
    [InlineData("io.example.gom", "")]                               // a package without a fingerprint
    [InlineData("io.example.gom", "BAD")]
    [InlineData("io.example.gom", "11:12:13")]                       // too short
    [InlineData("io.example.gom", "ZZ")]                             // not hex
    public void Refuses_a_package_or_fingerprint_that_is_not_one(string package, string fingerprint)
    {
        var fingerprints = fingerprint == "" ? Array.Empty<string>() : [fingerprint == "FP" ? Good : fingerprint];
        Assert.NotNull(AppLinks.Problem(new AppLinksOptions { AndroidPackage = package, AndroidFingerprints = fingerprints }));
    }

    [Fact]
    [Trait("Requirement", "PLT-8")]
    public void Refuses_a_fingerprint_of_the_wrong_length_or_with_other_separators()
    {
        Assert.NotNull(AppLinks.Problem(new AppLinksOptions { AndroidPackage = "io.example.gom", AndroidFingerprints = [Good + ":00"] }));
        Assert.NotNull(AppLinks.Problem(new AppLinksOptions { AndroidPackage = "io.example.gom", AndroidFingerprints = [Good.Replace(':', '-')] }));
        Assert.NotNull(AppLinks.Problem(new AppLinksOptions { AndroidPackage = "io.example.gom", AndroidFingerprints = [Good[..^3]] }));
    }
}
