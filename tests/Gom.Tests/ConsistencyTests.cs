using System.Net;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>The daily data check: quiet after ordinary use, and says which rule when the data drifts.</summary>
public class ConsistencyTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    [Trait("Requirement", "SEC-18")]
    public async Task Ordinary_use_leaves_nothing_to_report_and_each_drift_is_named()
    {
        var (a, ca) = await app.Member();
        var (b, _) = await app.Member();
        var (c, _) = await app.Member();
        await app.Befriend(a, b);
        await app.Befriend(a, c);
        var direct = await app.OpenChat(ca, b.GomId);
        for (var i = 0; i < 3; i++) using (var r = await app.Call(HttpMethod.Post, $"/api/conversations/{direct}/messages", new { clientId = Guid.NewGuid(), body = $"tin {i}" }, ca)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Guid group;
        using (var r = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhóm", members = new[] { b.GomId, c.GomId } }, ca)) group = (await AppFixture.Json(r)).GetProperty("id").GetGuid();
        using (var r = await app.Call(HttpMethod.Post, $"/api/conversations/{group}/messages", new { clientId = Guid.NewGuid(), body = "chào cả nhà" }, ca)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using (var r = await app.Call(HttpMethod.Post, $"/api/conversations/{group}/leader", new { userId = b.Id }, ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);   // the leader changes hands
        using (var r = await app.Call(HttpMethod.Delete, $"/api/conversations/{group}/members/me", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);   // and the first one leaves

        await using (var db = app.Db.NewContext()) Assert.Empty(await Consistency.Problems(db, Ct));

        // Each drift, on purpose: it is named, and put back it is quiet again.
        object[] ids = [direct, group, a.Id, b.Id, c.Id];
        (string Break, string Undo, string Rule)[] drifts =
        [
            ("UPDATE conversations SET last_seq = last_seq - 1 WHERE id = {0}", "UPDATE conversations SET last_seq = last_seq + 1 WHERE id = {0}", "a message is numbered past"),
            ("UPDATE message_events SET seq = seq + 10 WHERE conversation_id = {0} AND seq = 3", "UPDATE message_events SET seq = seq - 10 WHERE conversation_id = {0} AND seq = 13", "an event is numbered past"),
            ("UPDATE conversation_members SET last_read_seq = 99 WHERE conversation_id = {0} AND user_id = {2}", "UPDATE conversation_members SET last_read_seq = 0 WHERE conversation_id = {0} AND user_id = {2}", "a member has read or been sent past"),
            ("INSERT INTO conversation_members (conversation_id, user_id, joined_at, last_read_seq) VALUES ({0}, {4}, now(), 0)", "DELETE FROM conversation_members WHERE conversation_id = {0} AND user_id = {4}", "a direct chat does not have exactly two people"),
            ("UPDATE conversation_members SET delivered_seq = 99 WHERE conversation_id = {0} AND user_id = {2}", "UPDATE conversation_members SET delivered_seq = 0 WHERE conversation_id = {0} AND user_id = {2}", "a member has read or been sent past"),
            ("UPDATE conversation_members SET conversation_id = {1} WHERE conversation_id = {0} AND user_id = {4}; DELETE FROM conversation_members WHERE conversation_id = {0} AND user_id = {3}", "INSERT INTO conversation_members (conversation_id, user_id, joined_at, last_read_seq) VALUES ({0}, {3}, now(), 0)", "a direct chat does not have exactly two people"),
            ("UPDATE conversation_members SET role = 'member' WHERE conversation_id = {1} AND user_id = {3}", "UPDATE conversation_members SET role = 'leader' WHERE conversation_id = {1} AND user_id = {3}", "an open group does not have exactly one leader"),
        ];
        foreach (var (breakIt, undo, rule) in drifts)
        {
            await using var db = app.Db.NewContext();
            await db.Database.ExecuteSqlRawAsync(breakIt, ids, Ct);
            Assert.Contains(await Consistency.Problems(db, Ct), p => p.Rule.StartsWith(rule, StringComparison.Ordinal));
            await db.Database.ExecuteSqlRawAsync(undo, ids, Ct);
            Assert.Empty(await Consistency.Problems(db, Ct));
        }

        // A group being deleted is not warned about: it has no leader by then.
        await using (var db = app.Db.NewContext())
        {
            await db.Database.ExecuteSqlRawAsync("UPDATE conversation_members SET role = 'member' WHERE conversation_id = {1}; UPDATE conversations SET closed_at = now() WHERE id = {1}", ids, Ct);
            Assert.Empty(await Consistency.Problems(db, Ct));
        }
    }
}
