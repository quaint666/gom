using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Gom.Web.Push;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Gom.Tests;

/// <summary>Blocking someone met in a group (FRD-14 to FRD-16): b and c share a's group and are not friends.</summary>
public class BlockMemberTests(PushFixture app) : IClassFixture<PushFixture>
{
    private sealed record Crowd(User A, string CA, User B, string CB, User C, string CC, Guid Group);

    private async Task<Crowd> Make()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        await app.Befriend(a, b); await app.Befriend(a, c);
        using var r = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId, c.GomId } }, ca);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return new Crowd(a, ca, b, cb, c, cc, (await AppFixture.Json(r)).GetProperty("id").GetGuid());
    }

    private async Task<HttpStatusCode> Status(HttpMethod method, string path, string cookie)
    {
        using var r = await app.Call(method, path, cookie: cookie);
        return r.StatusCode;
    }

    private Task<HttpStatusCode> Block(string cookie, Guid user) => Status(HttpMethod.Post, $"/api/blocks/by-id/{user}", cookie);
    private Task<HttpStatusCode> Unblock(string cookie, Guid user) => Status(HttpMethod.Delete, $"/api/blocks/by-id/{user}", cookie);

    private async Task<JsonElement> Get(string path, string cookie)
    {
        using var r = await app.Call(HttpMethod.Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await AppFixture.Json(r);
    }

    private async Task<int> Blocks(User blocker)
    {
        await using var db = app.Db.NewContext();
        return await db.Blocks.CountAsync(x => x.BlockerId == blocker.Id, TestContext.Current.CancellationToken);
    }

    [Fact]
    [Trait("Requirement", "FRD-14")]
    public async Task Someone_you_share_a_group_with_can_be_blocked_by_their_id_and_twice_is_once()
    {
        var k = await Make();

        Assert.Equal(HttpStatusCode.NoContent, await Block(k.CB, k.C.Id));
        Assert.Equal(HttpStatusCode.NoContent, await Block(k.CB, k.C.Id));

        Assert.Equal(1, await Blocks(k.B));
        var card = await Get($"/api/people/{k.C.Id}", k.CB);
        Assert.True(card.GetProperty("blocked").GetBoolean());
        // The one blocked is told nothing.
        Assert.False((await Get($"/api/people/{k.B.Id}", k.CC)).GetProperty("blocked").GetBoolean());
    }

    [Fact]
    [Trait("Requirement", "FRD-14")]
    public async Task Nobody_is_blocked_by_id_without_a_conversation_in_common_nor_oneself()
    {
        var k = await Make();
        var stranger = await app.AddUser();

        Assert.Equal(HttpStatusCode.NotFound, await Block(k.CB, stranger.Id));
        Assert.Equal(HttpStatusCode.NotFound, await Block(k.CB, Guid.NewGuid()));
        Assert.Equal(HttpStatusCode.BadRequest, await Block(k.CB, k.B.Id));
        Assert.Equal(0, await Blocks(k.B));
    }

    [Fact]
    [Trait("Requirement", "FRD-15")]
    public async Task The_blocked_list_has_names_and_no_Gom_ID_and_unblocks_by_id()
    {
        var k = await Make();
        await Block(k.CB, k.C.Id);

        using var r = await app.Call(HttpMethod.Get, "/api/blocks", cookie: k.CB);
        var text = await r.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        var row = Assert.Single(JsonDocument.Parse(text).RootElement.EnumerateArray());
        Assert.Equal(k.C.Id, row.GetProperty("id").GetGuid());
        Assert.Equal(k.C.DisplayName, row.GetProperty("displayName").GetString());
        Assert.False(row.TryGetProperty("gomId", out _));

        // Another's list is their own, and unblocking there lifts nothing of b's.
        Assert.Equal(HttpStatusCode.NoContent, await Unblock(k.CA, k.C.Id));
        Assert.Equal(1, await Blocks(k.B));
        Assert.Equal(HttpStatusCode.NoContent, await Unblock(k.CB, k.C.Id));
        Assert.Equal(HttpStatusCode.NoContent, await Unblock(k.CB, k.C.Id));
        Assert.Equal(0, await Blocks(k.B));
    }

    [Fact]
    [Trait("Requirement", "FRD-16")]
    public async Task Nothing_of_theirs_notifies_not_a_mention_and_their_messages_stay()
    {
        var k = await Make();
        using var mine = new FakeBrowser();
        using var other = new FakeBrowser();
        foreach (var (cookie, browser) in new[] { (k.CB, mine), (k.CA, other) })
        {
            using var sub = await app.Call(HttpMethod.Put, "/api/push", browser.Subscription(), cookie);
            Assert.Equal(HttpStatusCode.NoContent, sub.StatusCode);
        }
        await Block(k.CB, k.C.Id);
        using var sent = await app.Call(HttpMethod.Post, $"/api/conversations/{k.Group}/messages", new { clientId = Guid.NewGuid(), body = "vẫn thấy" }, k.CC);
        var seq = (await AppFixture.Json(sent)).GetProperty("seq").GetInt64();

        var sender = app.Factory.Services.GetRequiredService<PushSender>();
        await sender.DeliverAsync(new PushJob(k.Group, seq, k.C.Id, "C", 0, 0, Mentioned: [k.B.Id]), CancellationToken.None);

        Assert.Empty(app.Push.To(mine.Endpoint));
        Assert.NotEmpty(app.Push.To(other.Endpoint));
        var messages = await Get($"/api/conversations/{k.Group}/messages", k.CB);
        Assert.Contains("vẫn thấy", messages.GetRawText(), StringComparison.Ordinal);
    }
}
