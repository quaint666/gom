namespace Gom.Web;

/// <summary>
/// Bound to the "Server" configuration section: how many connections the server takes at once. Each one is an open file for the process,
/// so these go together with the open-files limit of whatever runs it (<c>ulimit -n</c>, a container's <c>nofile</c>): past that limit the
/// process cannot accept anything, so the limits here must stay under it and refuse early, with a 503. Kestrel's own configuration
/// section does not set the limit on upgraded (WebSocket) connections, so these are applied in code.
/// </summary>
public sealed class ServerLimits
{
    /// <summary>Connections of every kind open at once (a WebSocket stops counting here once it is upgraded). Past it, a new connection waits to be accepted.</summary>
    public long MaxConnections { get; set; } = 4000;
    /// <summary>WebSockets open at once, all people together. Past it, a new one is answered 503 and the page tries again later. Each person holds at most <c>Chat:MaxSocketsPerUser</c>.</summary>
    public long MaxSockets { get; set; } = 2000;

    /// <summary>Files the process may need beyond its connections: the database's pool (30), uploads in flight, logs, the runtime.</summary>
    public const int FilesApartFromConnections = 256;

    /// <summary>The open-files limit the process runs under, or null where it cannot be read (not Linux).</summary>
    public static long? OpenFilesLimit(string limitsFile = "/proc/self/limits")
    {
        try
        {
            foreach (var line in File.ReadLines(limitsFile))
            {
                if (!line.StartsWith("Max open files", StringComparison.Ordinal)) continue;
                var soft = line["Max open files".Length..].Split(' ', StringSplitOptions.RemoveEmptyEntries)[0];
                return soft == "unlimited" ? long.MaxValue : long.Parse(soft, System.Globalization.CultureInfo.InvariantCulture);
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or FormatException or IndexOutOfRangeException) { }
        return null;
    }

    /// <summary>A sentence for the log when the open-files limit is lower than what these limits allow, else null.</summary>
    public string? Warning(long? openFiles)
    {
        var needed = MaxConnections + MaxSockets + FilesApartFromConnections;
        return openFiles is { } have && have < needed
            ? $"The open-files limit is {have}, below the {needed} the connection limits allow (Server:MaxConnections {MaxConnections} + Server:MaxSockets {MaxSockets} + {FilesApartFromConnections}). Raise it (ulimit -n, or nofile for a container) or lower them: past the limit the process cannot accept connections."
            : null;
    }
}
