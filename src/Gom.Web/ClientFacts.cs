using System.Text.Json;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Microsoft.Extensions.FileProviders;

namespace Gom.Web;

/// <summary>
/// GET /api/client: what a page reads from its HTML, for a client that has no page (the Android app), answered to anyone and
/// holding nothing about any person (PLT-36). Made once at start-up, as the pages are.
/// </summary>
public static class ClientFacts
{
    /// <summary>The lowest Android app release this code serves. It states what the code can still answer, so it is not a setting.</summary>
    public const string LowestApp = "0.0.0";

    /// <summary>The terms gate's words, written by the web build from the pages' own (build.mjs).</summary>
    private const string TermsWordsFile = "terms-words.json";

    public static void MapClient(this IEndpointRouteBuilder app, string limits, SiteOptions site, IFileProvider webRoot)
    {
        using var words = webRoot.GetFileInfo(TermsWordsFile).CreateReadStream();
        var said = JsonSerializer.Deserialize<JsonElement>(words);
        var answer = JsonSerializer.Serialize(new
        {
            release = Pages.Release,
            minApp = LowestApp,
            source = site.Source(),
            // The same text as every page's data-limits, so the two cannot differ.
            limits = JsonSerializer.Deserialize<JsonElement>(limits),
            reactions = Reactions.Allowed,
            terms = new { version = Terms.Version, vi = said.GetProperty("vi"), en = said.GetProperty("en") },
        });
        app.MapGet("/api/client", () => Results.Content(answer, "application/json; charset=utf-8"));
    }
}
