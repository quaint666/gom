using System.Net;
using System.Text.Json;
using Gom.Web.Data;
using static System.Net.Http.HttpMethod;

namespace Gom.Tests;

/// <summary>
/// "Delete for me" hides a message from one person in every place they can reach one, not only the history: search, pins, the media
/// list, its file, and a reaction to it. Each is checked for the person who hid it and for another member who still has it.
/// </summary>
public class HideEverywhereTests(AppFixture app) : IClassFixture<AppFixture>
{
    private sealed record Setup(Guid Chat, string Hider, string Other, Guid Message, Guid File);

    /// <summary>A group of three; one member says a line with a file, another member pins it, and then the first of the others hides it.</summary>
    private async Task<Setup> Hidden()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member(); var (c, cc) = await app.Member();
        await app.Befriend(a, b); await app.Befriend(a, c);
        using var made = await app.Call(Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.GomId, c.GomId } }, ca);
        var chat = (await AppFixture.Json(made)).GetProperty("id").GetGuid();

        using var up = await app.CallBytes(Post, $"/api/conversations/{chat}/attachments?name=ghi-chu.txt", "một ghi chú"u8.ToArray(), ca);
        Assert.Equal(HttpStatusCode.Created, up.StatusCode);
        var file = (await AppFixture.Json(up)).GetProperty("id").GetGuid();
        using var said = await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "quả ananas ngọt", attachments = new[] { file } }, ca);
        Assert.Equal(HttpStatusCode.OK, said.StatusCode);
        var message = (await AppFixture.Json(said)).GetProperty("id").GetGuid();
        using (var pin = await app.Call(Put, $"/api/conversations/{chat}/messages/{message}/pin", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, pin.StatusCode);
        using (var hide = await app.Call(Put, $"/api/conversations/{chat}/messages/{message}/hidden", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, hide.StatusCode);
        return new Setup(chat, cb, cc, message, file);
    }

    private async Task<int> Count(string path, string cookie, string array)
    {
        using var r = await app.Call(Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty(array).GetArrayLength();
    }

    [Fact]
    [Trait("Requirement", "MSG-15")]
    public async Task A_hidden_message_is_not_found_by_search_for_the_one_who_hid_it_and_still_is_for_others()
    {
        var s = await Hidden();
        var path = $"/api/conversations/{s.Chat}/search?q=ananas";
        Assert.Equal(0, await Count(path, s.Hider, "results"));
        Assert.Equal(1, await Count(path, s.Other, "results"));
    }

    [Fact]
    [Trait("Requirement", "MSG-15")]
    public async Task A_hidden_message_leaves_the_pins_of_the_one_who_hid_it_and_cannot_be_pinned_again_by_them()
    {
        var s = await Hidden();
        var path = $"/api/conversations/{s.Chat}/pins";
        Assert.Equal(0, await Count(path, s.Hider, "pins"));
        Assert.Equal(1, await Count(path, s.Other, "pins"));
        using var again = await app.Call(Put, $"/api/conversations/{s.Chat}/messages/{s.Message}/pin", cookie: s.Hider);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MSG-15")]
    public async Task A_hidden_message_and_its_file_are_out_of_the_media_list_and_cannot_be_fetched_by_the_one_who_hid_it()
    {
        var s = await Hidden();
        var path = $"/api/conversations/{s.Chat}/media?kind=file";
        Assert.Equal(0, await Count(path, s.Hider, "items"));
        Assert.Equal(1, await Count(path, s.Other, "items"));
        using var mine = await app.Call(Get, $"/api/attachments/{s.File}", cookie: s.Hider);
        Assert.Equal(HttpStatusCode.NotFound, mine.StatusCode);
        using var theirs = await app.Call(Get, $"/api/attachments/{s.File}", cookie: s.Other);
        Assert.Equal(HttpStatusCode.OK, theirs.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MSG-15")]
    public async Task A_hidden_message_cannot_be_reacted_to_by_the_one_who_hid_it()
    {
        var s = await Hidden();
        using var mine = await app.Call(Put, $"/api/conversations/{s.Chat}/messages/{s.Message}/reaction", new { emoji = "👍" }, s.Hider);
        Assert.Equal(HttpStatusCode.NotFound, mine.StatusCode);
        using var theirs = await app.Call(Put, $"/api/conversations/{s.Chat}/messages/{s.Message}/reaction", new { emoji = "👍" }, s.Other);
        Assert.True(theirs.IsSuccessStatusCode);
    }
}
