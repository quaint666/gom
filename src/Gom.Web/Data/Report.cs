namespace Gom.Web.Data;

public enum ReportKind { Message = 1, Person = 2, Group = 3 }

/// <summary>
/// A report waiting for the owner: deleted when closed, or after a while. No database keys: what it is about may go, and the copy stays.
/// </summary>
public class Report
{
    public Guid Id { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public Guid ReporterId { get; set; }
    public ReportKind Kind { get; set; }
    public Guid? AboutUserId { get; set; }
    public Guid? ConversationId { get; set; }
    public Guid? MessageId { get; set; }
    public string? GroupName { get; set; }
    public string? Note { get; set; }
    /// <summary>The copied messages, as JSON (<see cref="Social.ReportLine"/>); "[]" for a person or a group.</summary>
    public string Copy { get; set; } = "[]";
}
