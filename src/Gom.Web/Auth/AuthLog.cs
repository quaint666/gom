namespace Gom.Web.Auth;

/// <summary>
/// One line for every sign-in, failed try, change to how a person signs in, and ended session (SEC-25; OWASP ASVS 16.3.1). The
/// account is its internal id, or "-" for nobody: no Gom ID, no address, and never a password, code or token (SEC-19).
/// </summary>
public sealed class AuthLog(ILoggerFactory loggers, TimeProvider clock)
{
    public const string Category = "Gom.Auth";
    private readonly ILogger _log = loggers.CreateLogger(Category);

    /// <summary>The password together with the code typed: the phone's, or the backup code.</summary>
    public static string With(string? code) => BackupCode.Read(code) is null ? "password+code" : "password+backup";

    public void Write(string what, string outcome, Guid? account, string factor = "-")
    {
        if (!_log.IsEnabled(LogLevel.Information)) return;
        var who = account?.ToString() ?? "-";
        var at = clock.GetUtcNow().ToString("O");
        _log.LogInformation("{What} {Outcome} account={Account} factor={Factor} at={At}", what, outcome, who, factor, at);
    }
}
