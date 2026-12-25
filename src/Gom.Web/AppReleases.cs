using System.Text.RegularExpressions;

namespace Gom.Web;

/// <summary>
/// Which Android app releases this server still serves (PLT-37). The app names its release on every request
/// (<see cref="Header"/>) and on the socket (<c>?app=</c>); one older than <see cref="Lowest"/> is refused. It is not a security
/// control, as any client can leave the name out or lie, so nothing protective may depend on it.
/// </summary>
public sealed partial record AppReleases(string Lowest)
{
    /// <summary>
    /// The lowest release this code serves. It states what the code can still answer, so it is not a setting; raise it only as
    /// docs/releases.md says.
    /// </summary>
    public const string LowestServed = "0.0.0";

    public const string Header = "Gom-App-Version";

    /// <summary>The code of the refusal, its own so that it is never taken for a page's "update_required".</summary>
    public const string Refusal = "app_update_required";

    [GeneratedRegex(@"^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$")] private static partial Regex Shape();

    /// <summary>True for an app that named an older release. Naming none, or nothing readable, is let through.</summary>
    public bool TooOld(string? sent) => sent is not null && Shape().IsMatch(sent) && Version.Parse(sent) < Version.Parse(Lowest);

    /// <summary>What even a refused app may still do: ask what is served, and sign out.</summary>
    public static bool AlwaysAnswered(HttpRequest request) =>
        (HttpMethods.IsGet(request.Method) && request.Path.Equals("/api/client", StringComparison.OrdinalIgnoreCase))
        || (HttpMethods.IsDelete(request.Method) && request.Path.Equals("/api/session", StringComparison.OrdinalIgnoreCase));
}
