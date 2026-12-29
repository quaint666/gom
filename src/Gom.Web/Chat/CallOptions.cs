namespace Gom.Web.Chat;

/// <summary>Voice calls (configuration section "Calls"; docs/voice-calls.md).</summary>
public sealed class CallOptions
{
    /// <summary>How long a call rings before it is missed.</summary>
    public int RingSeconds { get; set; } = 45;
    /// <summary>How often a phone in a call says it is still there (the app reads it from the server).</summary>
    public int AliveSeconds { get; set; } = 30;
    /// <summary>A side silent this long has gone (the app crashed, the phone died): the call ends.</summary>
    public int SilentSeconds { get; set; } = 90;
    /// <summary>Calls one person may start in a row, then one every <see cref="SecondsBetweenCalls"/>.</summary>
    public int CallBurst { get; set; } = 3;
    public int SecondsBetweenCalls { get; set; } = 20;
    /// <summary>The most people in one audio room (THR-3).</summary>
    public int RoomPeople { get; set; } = 6;
    /// <summary>How long a person alone in a room stays in it (THR-8).</summary>
    public int RoomAloneSeconds { get; set; } = 600;
    /// <summary>After a room's notification, how long until that room sends another (THR-20).</summary>
    public int RoomToldSeconds { get; set; } = 600;
}
