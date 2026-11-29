using System.Net;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>
/// A request to join is nobody yet, and a locked account is out of reach: three places look a person up by Gom ID and must find
/// neither (a reset link, a friend request, a sticker pack's people).
/// </summary>
public class UsablePeopleTests(AppFixture app) : IClassFixture<AppFixture>
{
    /// <summary>A person who asked to join and has not been approved, and a locked one.</summary>
    private async Task<User[]> Unreachable()
    {
        var waiting = await app.AddUser();
        var locked = await app.AddUser(disabled: true);
        await using var db = app.Db.NewContext();
        await db.Users.Where(u => u.Id == waiting.Id).ExecuteUpdateAsync(s => s.SetProperty(u => u.RequestedAt, app.Clock.Now));
        return [waiting, locked];
    }

    [Fact]
    public async Task The_owner_cannot_make_a_reset_link_for_a_waiting_or_locked_person()
    {
        var (_, owner) = await app.Owner();
        foreach (var person in await Unreachable())
        {
            using var r = await app.Call(Post, $"/api/users/{person.GomId}/reset-link", cookie: owner);
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        }
    }

    [Fact]
    public async Task A_friend_request_to_a_waiting_or_locked_person_finds_nobody()
    {
        var (_, cookie) = await app.Member();
        foreach (var person in await Unreachable())
        {
            using var r = await app.Call(Post, "/api/friends/requests", new { gomId = person.GomId }, cookie);
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        }
    }

    [Fact]
    public async Task A_sticker_pack_cannot_be_given_to_a_waiting_or_locked_person()
    {
        var (_, owner) = await app.Owner();
        using var made = await app.Call(Post, "/api/owner/sticker-packs", new { name = "Gói" }, owner);
        var pack = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        foreach (var person in await Unreachable())
        {
            using var r = await app.Call(Put, $"/api/owner/sticker-packs/{pack}/where", new { everywhere = false, chats = Array.Empty<Guid>(), people = new[] { person.GomId } }, owner);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        }
    }
}
