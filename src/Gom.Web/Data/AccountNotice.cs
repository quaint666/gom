namespace Gom.Web.Data;

/// <summary>What happened to an account. Stored as its number: only ever add at the end.</summary>
public enum AccountEvent { SignIn, PasswordChanged, PasswordReset, TwoStepOn, TwoStepOff, ResetLink }

/// <summary>Something a person is shown about their own account until they answer or dismiss it (ACC-25, ACC-26, ACC-28).</summary>
public class AccountNotice
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public AccountEvent Kind { get; set; }
    /// <summary>
    /// For a sign-in, the new session it is about; else the session that did it, which is not told. No key to sessions: the notice
    /// outlives them.
    /// </summary>
    public Guid? SessionId { get; set; }
    /// <summary>The new device's label, for a sign-in; else empty.</summary>
    public string DeviceLabel { get; set; } = "";
    public DateTimeOffset At { get; set; }
}
