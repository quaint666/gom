namespace Gom.Web.Auth;

/// <summary>
/// Headers on every response. The policy lets the page run only its own script and styles (no inline), talk only to
/// itself (and, for what it opened of an encrypted chat, show and play what it made: blob:), and never be framed. Pages and API answers are never cached (except a picture, which says so itself, privately), and no page leaks its address (it can contain
/// an invite token) through the Referer header.
/// </summary>
public sealed class SecurityHeaders(RequestDelegate next)
{
    private const string Policy =
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; " +
        "form-action 'self'; base-uri 'none'; frame-ancestors 'none'; manifest-src 'self'; worker-src 'self'";

    /// <summary>
    /// A worker runs under the policy of its own script's answer, not the page's. The HEIC decoder's alone may run WebAssembly, and may
    /// do nothing else: no request, no further script.
    /// </summary>
    private const string HeicWorkerPolicy = "default-src 'none'; script-src 'wasm-unsafe-eval'";

    public Task Invoke(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers.ContentSecurityPolicy = IsHeicWorker(context.Request.Path.Value) ? HeicWorkerPolicy : Policy;
            headers.XContentTypeOptions = "nosniff";
            headers["Referrer-Policy"] = "no-referrer";
            headers["Permissions-Policy"] = "camera=(self), microphone=(self), geolocation=()";
            // Never cached, unless an answer says on its own how long it may be (the pictures of a conversation do, privately).
            if ((context.Request.Path.StartsWithSegments("/api") || (context.Response.ContentType?.StartsWith("text/html") ?? false)) && !headers.ContainsKey("Cache-Control"))
                headers.CacheControl = "no-store";
            return Task.CompletedTask;
        });
        return next(context);
    }

    /// <summary>Its plain name or its fingerprinted one.</summary>
    private static bool IsHeicWorker(string? path) =>
        path is not null && System.Text.RegularExpressions.Regex.IsMatch(path, @"^/js/heic-worker(\.[0-9a-f]{10})?\.js$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
}
