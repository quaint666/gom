namespace Gom.Web.Data;

/// <summary>A browser or app that has signed this person in, by the hash of its own cookie (<see cref="Auth.DeviceCookie"/>).</summary>
public class KnownDevice
{
    public Guid UserId { get; set; }
    public byte[] TokenHash { get; set; } = [];
    public DateTimeOffset LastSeenAt { get; set; }
}

/// <summary>
/// Wrong tries in a row at one Gom ID from one device: "" for every device that never signed in to it together, so an ID that does
/// not exist has one too.
/// </summary>
public class SignInCount
{
    public string GomId { get; set; } = "";
    public string Device { get; set; } = "";
    public int Failures { get; set; }
    public DateTimeOffset? WaitUntil { get; set; }
    public DateTimeOffset LastAt { get; set; }
}
