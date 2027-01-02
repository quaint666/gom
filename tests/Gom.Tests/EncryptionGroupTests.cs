using System.Net;
using Gom.Web.Data;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>A group once it has keys (docs/requirements.md, E2E): nothing readable goes into it. The bytes are stand-ins: the server reads none.</summary>
public class EncryptionGroupTests(EncryptionAppFixture app) : IClassFixture<EncryptionAppFixture>
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task Is(Task<HttpResponseMessage> call, HttpStatusCode status, string? error = null)
    {
        using var r = await call;
        Assert.Equal(status, r.StatusCode);
        if (error is not null) Assert.Equal(error, (await AppFixture.Json(r)).GetProperty("error").GetString());
    }

    /// <summary>Three people with keys in a group, and one readable message of the first from before groups took none, put in the database as it was.</summary>
    private async Task<(Keyed A, Keyed B, Guid Group, Guid Message)> Group()
    {
        var a = await Keyed.Make(app);
        var b = await Keyed.Make(app);
        var c = await Keyed.Make(app);
        await app.Befriend(a.User, b.User);
        await app.Befriend(a.User, c.User);
        using var made = await app.Call(HttpMethod.Post, "/api/conversations/group", new { title = "Nhà", members = new[] { b.User.GomId, c.User.GomId } }, a.Cookie);
        var group = (await AppFixture.Json(made)).GetProperty("id").GetGuid();
        var older = Guid.NewGuid();
        await using var db = app.Db.NewContext();
        var seq = await db.Conversations.Where(x => x.Id == group).Select(x => x.LastSeq).SingleAsync(Ct) + 1;
        await db.Conversations.Where(x => x.Id == group).ExecuteUpdateAsync(x => x.SetProperty(g => g.LastSeq, seq), Ct);
        db.Messages.Add(new Message { Id = older, ConversationId = group, Seq = seq, SenderId = a.User.Id, ClientId = Guid.NewGuid(), Body = "trước", CreatedAt = app.Clock.Now });
        await db.SaveChangesAsync(Ct);
        return (a, b, group, older);
    }

    private Task GiveKeys(Guid group, Keyed maker) => Is(maker.Step(app, group, 1, [maker.Device], people: [maker.User.Id]), HttpStatusCode.NoContent);

    private async Task<long> Numbered(Guid chat)
    {
        await using var db = app.Db.NewContext();
        return await db.Conversations.Where(c => c.Id == chat).Select(c => c.LastSeq).SingleAsync(Ct);
    }

    private Task<HttpResponseMessage> Say(Keyed who, Guid chat, string? body, string? sticker = null) =>
        app.Call(HttpMethod.Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid().ToString(), body, sticker }, who.Cookie);

    private Task<HttpResponseMessage> React(Keyed who, Guid chat, Guid message) =>
        app.Call(HttpMethod.Put, $"/api/conversations/{chat}/messages/{message}/reaction", new { emoji = "👍" }, who.Cookie);

    private Task<HttpResponseMessage> Edit(Keyed who, Guid chat, Guid message) =>
        app.Call(HttpMethod.Patch, $"/api/conversations/{chat}/messages/{message}", new { body = "sau" }, who.Cookie);

    private Task<HttpResponseMessage> Upload(Keyed who, Guid chat) =>
        app.CallBytes(HttpMethod.Post, $"/api/conversations/{chat}/attachments?name=a.txt", [1], who.Cookie);

    [Fact]
    [Trait("Requirement", "E2E-38")]
    public async Task Readable_words_stickers_and_reactions_are_refused_in_a_group_that_has_keys()
    {
        var (a, b, group, older) = await Group();
        await using (var db = app.Db.NewContext())
        {
            db.Reactions.Add(new MessageReaction { MessageId = older, UserId = b.User.Id, Emoji = "👍", CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }
        await GiveKeys(group, a);
        var before = await Numbered(group);

        await Is(Say(a, group, "chào"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(Say(a, group, null, "1f600"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(React(a, group, older), HttpStatusCode.Conflict, "chat_encrypted");
        Assert.Equal(before, await Numbered(group));
        // Taking one away tells the server nothing.
        await Is(app.Call(HttpMethod.Delete, $"/api/conversations/{group}/messages/{older}/reaction", cookie: b.Cookie), HttpStatusCode.NoContent);
    }

    [Fact]
    [Trait("Requirement", "E2E-41")]
    public async Task An_edit_is_refused_in_a_group_that_has_keys()
    {
        var (a, _, group, older) = await Group();
        await GiveKeys(group, a);
        await Is(Edit(a, group, older), HttpStatusCode.BadRequest, "not_editable");
        await using var db = app.Db.NewContext();
        Assert.Equal("trước", await db.Messages.Where(m => m.Id == older).Select(m => m.Body).SingleAsync(Ct));
    }

    [Fact]
    [Trait("Requirement", "E2E-40")]
    public async Task A_readable_file_and_a_copy_are_refused_into_a_group_that_has_keys()
    {
        var (a, _, group, older) = await Group();
        var file = Guid.NewGuid();
        await using (var db = app.Db.NewContext())
        {
            db.Attachments.Add(new Attachment { Id = file, ConversationId = group, UploaderId = a.User.Id, MessageId = older, Kind = AttachmentKind.File, Name = "a.txt",
                ContentType = "application/octet-stream", Size = 1, CreatedAt = app.Clock.Now });
            await db.SaveChangesAsync(Ct);
        }
        await GiveKeys(group, a);

        await Is(Upload(a, group), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(app.Call(HttpMethod.Post, $"/api/conversations/{group}/attachments/copy", new { from = file }, a.Cookie), HttpStatusCode.Conflict, "chat_encrypted");
    }

    [Fact]
    [Trait("Requirement", "E2E-38")]
    public async Task A_group_takes_nothing_readable_even_before_it_has_keys()
    {
        var (a, b, group, older) = await Group();
        await Is(Say(a, group, "chào"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(Say(a, group, null, "1f600"), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(React(b, group, older), HttpStatusCode.Conflict, "chat_encrypted");
        await Is(Edit(a, group, older), HttpStatusCode.BadRequest, "not_editable");
        await Is(Upload(a, group), HttpStatusCode.Conflict, "chat_encrypted");
    }
}
