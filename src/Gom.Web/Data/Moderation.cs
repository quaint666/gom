namespace Gom.Web.Data;

/// <summary>
/// What was done to other people's things, and by whom, without any words: the record a question later (from a person or an authority)
/// is answered from. No database keys: it outlives the message and the chat.
/// </summary>
public class ModerationAction
{
    public Guid Id { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid ActorId { get; set; }
    public ModerationKind Kind { get; set; }
    /// <summary>Whose message or account it was about.</summary>
    public Guid? AboutUserId { get; set; }
    public Guid? ConversationId { get; set; }
    public Guid? MessageId { get; set; }
}

public enum ModerationKind { Removed = 1, Reported = 2 }
