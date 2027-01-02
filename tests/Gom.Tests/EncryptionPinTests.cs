using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static Gom.Tests.Keyed;

namespace Gom.Tests;

/// <summary>What a person's devices keep about others' keys (docs/requirements.md, E2E-60). The bytes are stand-ins.</summary>
public class EncryptionPinTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private Task<HttpResponseMessage> Keep(Keyed who, Guid about, byte fill = 3, byte account = 1, int size = 100) =>
        app.Call(HttpMethod.Put, $"/api/keys/pins/{about}", new { accountKey = B64(32, account), @sealed = B64(size, fill) }, who.Cookie);

    private async Task<JsonElement[]> Kept(Keyed who)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/keys/pins", cookie: who.Cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return [.. (await AppFixture.Json(r)).GetProperty("pins").EnumerateArray()];
    }

    [Fact]
    [Trait("Requirement", "E2E-60")]
    public async Task What_one_device_keeps_the_persons_other_device_is_given_the_newest_and_nobody_else()
    {
        var (a, b, _) = await Pair(app);
        await Is(Keep(a, b.User.Id), HttpStatusCode.NoContent);
        await Is(Keep(a, b.User.Id, fill: 4), HttpStatusCode.NoContent);
        var other = await a.Another(app);
        var row = Assert.Single(await Kept(other));
        Assert.Equal(b.User.Id, row.GetProperty("about").GetGuid());
        Assert.Equal(B64(100, 4), row.GetProperty("sealed").GetString());
        Assert.Empty(await Kept(b));
    }

    [Fact]
    [Trait("Requirement", "E2E-60")]
    public async Task A_row_is_refused_about_a_stranger_under_old_keys_or_out_of_size()
    {
        var (a, b, _) = await Pair(app);
        var stranger = await Make(app);
        await Is(Keep(a, stranger.User.Id), HttpStatusCode.NotFound);
        await Is(Keep(a, b.User.Id, account: 2), HttpStatusCode.Conflict, "keys_changed");
        await Is(Keep(a, b.User.Id, size: 28), HttpStatusCode.BadRequest, "invalid_key_data");
        await Is(Keep(a, b.User.Id, size: 4097), HttpStatusCode.BadRequest, "invalid_key_data");
        Assert.Empty(await Kept(a));
    }

    /// <summary>The person's own earlier account keys travel to their other devices in a row about themselves.</summary>
    [Fact]
    [Trait("Requirement", "E2E-68")]
    public async Task A_row_about_oneself_is_kept_for_the_persons_other_devices()
    {
        var (a, _, _) = await Pair(app);
        await Is(Keep(a, a.User.Id), HttpStatusCode.NoContent);
        Assert.Equal(a.User.Id, Assert.Single(await Kept(await a.Another(app))).GetProperty("about").GetGuid());
    }

    [Fact]
    [Trait("Requirement", "E2E-19")]
    public async Task Deleting_an_account_removes_what_its_devices_kept()
    {
        var (a, b, _) = await Pair(app);
        await Is(Keep(a, b.User.Id), HttpStatusCode.NoContent);
        await Is(app.Call(HttpMethod.Delete, "/api/me", new { gomId = a.User.GomId, password = AppFixture.Password }, a.Cookie), HttpStatusCode.NoContent);
        await using var db = app.Db.NewContext();
        Assert.False(await db.KeptPins.AnyAsync(k => k.UserId == a.User.Id, TestContext.Current.CancellationToken));
    }

    // no requirement: only a device with keys adds a row, and everyone being in the announcement channel makes nobody known
    [Fact]
    public async Task A_row_is_refused_from_a_session_with_no_device_and_about_someone_met_only_in_the_announcements()
    {
        var (a, b, _) = await Pair(app);
        var stranger = await Make(app);
        await using (var db = app.Db.NewContext())
        {
            var channel = new Conversation { Id = Guid.NewGuid(), Kind = ConversationKind.Announce, CreatedBy = a.User.Id, CreatedAt = app.Clock.Now };
            db.Conversations.Add(channel);
            db.Members.AddRange(new ConversationMember { ConversationId = channel.Id, UserId = a.User.Id, JoinedAt = app.Clock.Now },
                new ConversationMember { ConversationId = channel.Id, UserId = stranger.User.Id, JoinedAt = app.Clock.Now });
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }
        await Is(Keep(a, stranger.User.Id), HttpStatusCode.NotFound);
        var bare = a with { Cookie = await app.SignIn(a.User.GomId) };
        await Is(Keep(bare, b.User.Id), HttpStatusCode.Conflict, "no_keys");
    }
}
