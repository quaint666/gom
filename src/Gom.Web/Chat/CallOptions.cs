namespace Gom.Web.Chat;

/// <summary>Voice calls (configuration section "Calls"; docs/voice-calls.md). Off until they work end to end.</summary>
public sealed class CallOptions
{
    /// <summary>The switch for the whole feature: off, every call address answers 404 and /api/me says calls are off.</summary>
    public bool Enabled { get; set; }
    /// <summary>How long a call rings before it is missed.</summary>
    public int RingSeconds { get; set; } = 45;
    /// <summary>How often a phone in a call says it is still there (the app reads it from the server).</summary>
    public int AliveSeconds { get; set; } = 30;
    /// <summary>A side silent this long has gone (the app crashed, the phone died): the call ends.</summary>
    public int SilentSeconds { get; set; } = 90;
    /// <summary>Calls one person may start in a row, then one every <see cref="SecondsBetweenCalls"/>.</summary>
    public int CallBurst { get; set; } = 3;
    public int SecondsBetweenCalls { get; set; } = 20;
    /// <summary>
    /// Whether the Android app takes calls: off, its registration does not make its person callable and calls never wake it
    /// (a high-priority push it would not show lowers FCM's priority for the app). Pages that take calls say so themselves
    /// (docs/voice-calls.md, section 2b).
    /// </summary>
    public bool AppsTakeCalls { get; set; }
}
