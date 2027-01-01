using System.Net;
using System.Text.Json;

namespace Gom.Tests;

/// <summary>One person cannot flood others with friend requests.</summary>
public class FriendLimitTests(AppFixture app) : IClassFixture<AppFixture>
{
    private Task<HttpResponseMessage> Ask(string cookie, string gomId) => app.Call(HttpMethod.Post, "/api/friends/requests", new { gomId }, cookie);

    private async Task<string> Asked(string cookie)
    {
        var (other, _) = await app.Member();
        using var r = await Ask(cookie, other.GomId);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return other.GomId;
    }

    private static async Task Refused(HttpResponseMessage r)
    {
        Assert.Equal(HttpStatusCode.TooManyRequests, r.StatusCode);
        Assert.Equal("too_many_friend_requests", (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    private async Task<int> Waiting(string cookie, string list)
    {
        using var r = await app.Call(HttpMethod.Get, "/api/friends", cookie: cookie);
        return (await AppFixture.Json(r)).GetProperty(list).GetArrayLength();
    }

    [Fact]
    [Trait("Requirement", "FRD-19")]
    public async Task Ten_requests_go_at_once_and_the_next_is_refused_until_a_minute_has_passed()
    {
        var (_, cookie) = await app.Member();
        for (var i = 0; i < 10; i++) await Asked(cookie);
        var (late, lateCookie) = await app.Member();

        using (var r = await Ask(cookie, late.GomId)) await Refused(r);
        Assert.Equal(0, await Waiting(lateCookie, "incoming"));
        Assert.Equal(10, await Waiting(cookie, "outgoing"));

        app.Clock.Advance(TimeSpan.FromSeconds(59));
        using (var r = await Ask(cookie, late.GomId)) await Refused(r);
        app.Clock.Advance(TimeSpan.FromSeconds(2));
        using (var r = await Ask(cookie, late.GomId)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(1, await Waiting(lateCookie, "incoming"));
    }

    [Fact]
    [Trait("Requirement", "FRD-19")]
    public async Task A_request_from_a_group_counts_the_same()
    {
        var (me, cookie) = await app.Member();
        var (friend, _) = await app.Member();
        var (stranger, _) = await app.Member();
        var (_, friendCookie) = (friend, await app.SignIn(friend.GomId));
        await app.Befriend(me, friend);
        await app.Befriend(friend, stranger);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "nhóm", members = new[] { me.GomId, stranger.GomId } }, friendCookie);
        var group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        for (var i = 0; i < 10; i++) await Asked(cookie);

        using var r = await app.Call(HttpMethod.Post, $"/api/conversations/{group}/members/{stranger.Id}/friend-request", cookie: cookie);

        await Refused(r);
    }

    [Fact]
    [Trait("Requirement", "FRD-19")]
    public async Task One_persons_limit_leaves_another_free_and_accepting_is_never_limited()
    {
        var (me, cookie) = await app.Member();
        var (other, otherCookie) = await app.Member();
        using (var r = await Ask(otherCookie, me.GomId)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        for (var i = 0; i < 10; i++) await Asked(cookie);

        // Asking someone who already asked you answers them (FRD-11): it sends no request, so it is not one.
        using (var r = await Ask(cookie, other.GomId)) Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        await Asked(otherCookie);
    }
}
