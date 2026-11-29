namespace Gom.Web.Data;

/// <summary>
/// Who counts, said once. Use these in a query instead of writing the columns out, so a person who is locked or only asking to join is
/// treated the same everywhere. EF turns them into plain WHERE terms.
/// </summary>
public static class UserQueries
{
    /// <summary>
    /// Not locked. A deleted account is a locked one (the database insists: <c>ck_users_deleted</c>), and a locked one cannot be switched
    /// on again once deleted, so this also leaves out the deleted. A request to join still counts: it can sign in.
    /// </summary>
    public static IQueryable<User> Unlocked(this IQueryable<User> users) => users.Where(u => u.DisabledAt == null);

    /// <summary>
    /// A member of Gom who is not locked: someone who can be found, befriended, messaged and added to a group. A request to join is
    /// nobody yet (it can sign in and nothing else), so it is left out.
    /// </summary>
    public static IQueryable<User> Usable(this IQueryable<User> users) => users.Where(u => u.DisabledAt == null && u.RequestedAt == null);
}
