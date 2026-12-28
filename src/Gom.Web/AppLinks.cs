using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace Gom.Web;

/// <summary>
/// "AppLinks" in the configuration: which Android app may open this server's invite links (https://host/join/...) instead of the browser,
/// and be offered the logins saved for this site.
/// Android asks the site (<c>/.well-known/assetlinks.json</c>) whether an app and the site belong together, and answers by the app's
/// package and the fingerprint of the certificate that signed it. Both are per server, so they are settings, not code.
/// </summary>
public sealed class AppLinksOptions
{
    /// <summary>
    /// The application id of the Android build that goes with this server (the real server's app, or the staging build with its own
    /// suffix). Empty: nothing is served, and a link opens in the browser.
    /// </summary>
    public string AndroidPackage { get; set; } = "";

    /// <summary>
    /// SHA-256 fingerprints of the certificates that sign that app, as Google Play shows them (32 pairs of hex digits with colons).
    /// Several are allowed: the key Play signs with, and the key of a build sideloaded outside Play.
    /// </summary>
    public string[] AndroidFingerprints { get; set; } = [];
}

public static partial class AppLinks
{
    [GeneratedRegex(@"^([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$")] private static partial Regex FingerprintShape();
    [GeneratedRegex(@"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$")] private static partial Regex PackageShape();

    /// <summary>What is wrong with the settings, or null when they are usable (including "not set": nothing is served then).</summary>
    public static string? Problem(AppLinksOptions o)
    {
        if (o.AndroidPackage == "" && o.AndroidFingerprints.Length == 0) return null;
        if (!PackageShape().IsMatch(o.AndroidPackage)) return "AppLinks:AndroidPackage must be the app's application id, like com.example.app (AppLinks__AndroidPackage).";
        if (o.AndroidFingerprints.Length == 0) return "AppLinks:AndroidFingerprints needs at least one SHA-256 certificate fingerprint (AppLinks__AndroidFingerprints__0).";
        return o.AndroidFingerprints.Any(f => !FingerprintShape().IsMatch(f))
            ? "AppLinks:AndroidFingerprints must be SHA-256 fingerprints: 32 pairs of hex digits with colons, like AB:CD:… (AppLinks__AndroidFingerprints__0)."
            : null;
    }

    /// <summary>Android's statement list for this server (upper case, each fingerprint once), or null when the app links are not set up.</summary>
    public static object[]? Statements(AppLinksOptions o) => o.AndroidPackage == "" ? null :
    [
        new
        {
            // The second lets a password manager offer the app what was saved from this site's pages (PLT-58).
            relation = new[] { "delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds" },
            target = new
            {
                @namespace = "android_app",
                package_name = o.AndroidPackage,
                sha256_cert_fingerprints = o.AndroidFingerprints.Select(f => f.ToUpperInvariant()).Distinct().ToArray(),
            },
        },
    ];

    /// <summary>
    /// GET /.well-known/assetlinks.json: public (a test asks without signing in), plain JSON, no redirect (Android refuses a redirected file). 404 when no app is set up.
    /// </summary>
    public static void MapAppLinks(this IEndpointRouteBuilder app) =>
        app.MapGet("/.well-known/assetlinks.json", (IOptions<AppLinksOptions> options) =>
                Statements(options.Value) is { } statements ? Results.Json(statements, contentType: "application/json") : Results.NotFound());
}
