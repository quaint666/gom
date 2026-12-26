using System.Text.RegularExpressions;

namespace Gom.Web;

/// <summary>
/// Which app releases this server still serves (PLT-37, PLT-43). The Android app names its release on every request
/// (<see cref="Header"/>) and on the socket (<c>?app=</c>), the Linux app in <see cref="LinuxHeader"/> on both; one older than its
/// own minimum is refused. It is not a security control, as any client can leave the name out or lie, so nothing protective may
/// depend on it.
/// </summary>
public sealed partial record AppReleases(string Lowest, string LowestLinux = AppReleases.LowestLinuxServed)
{
    /// <summary>
    /// The lowest Android app release this code serves. It states what the code can still answer, so it is not a setting; raise it
    /// only as docs/releases.md says.
    /// </summary>
    public const string LowestServed = "0.0.0";

    /// <summary>The same for the Linux app, which carries its own pages: raised on its own, since its updates come by another road.</summary>
    public const string LowestLinuxServed = "0.0.0";

    public const string Header = "Gom-App-Version";
    public const string LinuxHeader = "Gom-Linux-Version";

    /// <summary>The code of the refusal, its own so that it is never taken for a page's "update_required".</summary>
    public const string Refusal = "app_update_required";

    [GeneratedRegex(@"^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}$")] private static partial Regex Shape();

    private static bool Older(string? sent, string lowest) => sent is not null && Shape().IsMatch(sent) && Version.Parse(sent) < Version.Parse(lowest);

    /// <summary>True for an Android app that named an older release. Naming none, or nothing readable, is let through.</summary>
    public bool TooOld(string? sent) => Older(sent, Lowest);

    /// <summary>True when the request's headers name an app, Android or Linux, older than its minimum.</summary>
    public bool Refuses(IHeaderDictionary headers) => TooOld(headers[Header]) || Older(headers[LinuxHeader], LowestLinux);

    /// <summary>What even a refused app may still do: ask what is served, and sign out.</summary>
    public static bool AlwaysAnswered(HttpRequest request) =>
        (HttpMethods.IsGet(request.Method) && request.Path.Equals("/api/client", StringComparison.OrdinalIgnoreCase))
        || (HttpMethods.IsDelete(request.Method) && request.Path.Equals("/api/session", StringComparison.OrdinalIgnoreCase));
}
