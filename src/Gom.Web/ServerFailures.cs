namespace Gom.Web;

/// <summary>
/// A request the server could not answer (the database is away, or a fault of ours): the page is told with a code and the request's
/// number, and one "fail:" line carries the same number. The line names the route, never the address asked for, which can hold
/// someone's ids or a token.
/// </summary>
public sealed class ServerFailures(RequestDelegate next, ILogger<ServerFailures> log)
{
    public async Task Invoke(HttpContext http)
    {
        try { await next(http); }
        // A request the visitor gave up on, one Kestrel answers itself (too large, badly sent) and one already half answered are left alone.
        catch (Exception e) when (e is not BadHttpRequestException && !http.RequestAborted.IsCancellationRequested && !http.Response.HasStarted)
        {
            var safeMethod = (http.Request.Method ?? string.Empty).Replace("\r", string.Empty).Replace("\n", string.Empty);
            log.LogError(e, "Request {RequestId} failed: {Method} {Route}", http.TraceIdentifier, safeMethod,
                (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "(no route)");
            http.Response.StatusCode = StatusCodes.Status500InternalServerError;
            await http.Response.WriteAsJsonAsync(new { error = "server", requestId = http.TraceIdentifier });
        }
    }
}
