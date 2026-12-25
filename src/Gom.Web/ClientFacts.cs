using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Microsoft.Extensions.FileProviders;

namespace Gom.Web;

/// <summary>
/// GET /api/client: what a page reads from its HTML, for a client that has no page from the server (the Android app, the Linux app),
/// answered to anyone and
/// holding nothing about any person (PLT-36). Made once at start-up, as the pages are.
/// </summary>
public static class ClientFacts
{
    /// <summary>The terms gate's words, written by the web build from the pages' own (build.mjs).</summary>
    private const string TermsWordsFile = "terms-words.json";

    public static void MapClient(this IEndpointRouteBuilder app, string limits, SiteOptions site, AppReleases releases, IFileProvider webRoot, string appPackage)
    {
        using var words = webRoot.GetFileInfo(TermsWordsFile).CreateReadStream();
        var said = JsonSerializer.Deserialize<JsonElement>(words);
        var answer = JsonSerializer.Serialize(new
        {
            release = Pages.Release,
            minApp = releases.Lowest,
            minLinux = releases.LowestLinux,
            source = site.Source(),
            // The rest of what a page is served with, for the pages the Linux app carries itself (PLT-42).
            @operator = site.OperatorName(),
            proxy = site.ProxyName(),
            backupDays = site.BackupDays(),
            appPackage,
            // The same text as every page's data-limits, so the two cannot differ.
            limits = JsonSerializer.Deserialize<JsonElement>(limits),
            reactions = Reactions.Allowed,
            terms = new { version = Terms.Version, vi = said.GetProperty("vi"), en = said.GetProperty("en") },
        });
        app.MapGet("/api/client", () => Results.Content(answer, "application/json; charset=utf-8"));
    }
}
