using Gom.Web.Data;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Gom.Web.Chat;
using Microsoft.EntityFrameworkCore;
using SkiaSharp;

namespace Gom.Tests;

/// <summary>Sticker packs anyone makes from their own pictures: in the maker's picker, in the picker of whoever saved one, and (the owner's standard ones) in everyone's after Gom's own.</summary>
public class StickerPackTests(AppFixture app) : IClassFixture<AppFixture>
{
    private static readonly HttpMethod Get = HttpMethod.Get, Post = HttpMethod.Post, Put = HttpMethod.Put, Delete = HttpMethod.Delete;

    [Fact]
    // no requirement: how a custom sticker's code is written
    public void A_code_is_c_and_the_id_and_nothing_else_reads_as_one()
    {
        var id = Guid.Parse("0f8fad5b-d9cb-469f-a165-70867728950e");
        Assert.Equal("c-0f8fad5bd9cb469fa16570867728950e", StickerPacks.CodeOf(id));
        Assert.Equal(id, StickerPacks.IdOf(StickerPacks.CodeOf(id)));
        Assert.Null(StickerPacks.IdOf("1f600"));
        Assert.Null(StickerPacks.IdOf("c-nope"));
        Assert.Null(StickerPacks.IdOf("c-0f8fad5b-d9cb-469f-a165-70867728950e"));   // only the short form
        Assert.Null(StickerPacks.IdOf(null));
        Assert.True(StickerPacks.CodeOf(id).Length <= Stickers.MaxCodeLength);
    }

    private async Task<Guid> NewPack(string cookie, string name = "Nhà mình")
    {
        using var r = await app.Call(Post, "/api/sticker-packs", new { name }, cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private async Task<HttpResponseMessage> Add(string cookie, Guid pack, byte[] picture) => await app.CallBytes(Post, $"/api/sticker-packs/{pack}/stickers", picture, cookie);

    private async Task<(Guid Id, string Code)> Added(string cookie, Guid pack, byte[] picture)
    {
        using var r = await Add(cookie, pack, picture);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var json = await AppFixture.Json(r);
        return (json.GetProperty("id").GetGuid(), json.GetProperty("code").GetString()!);
    }

    private async Task<List<JsonElement>> Listed(string cookie)
    {
        using var r = await app.Call(Get, "/api/sticker-packs", cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return [.. (await AppFixture.Json(r)).EnumerateArray().Select(p => p.Clone())];
    }

    private async Task<HttpResponseMessage> SendSticker(string cookie, Guid chat, string code) =>
        await app.Call(Post, $"/api/conversations/{chat}/messages", new { clientId = Guid.NewGuid(), body = "", sticker = code }, cookie);

    private async Task<Guid> Sent(string cookie, Guid chat, string code)
    {
        using var r = await SendSticker(cookie, chat, code);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await AppFixture.Json(r)).GetProperty("id").GetGuid();
    }

    private static string Error(JsonElement json) => json.GetProperty("error").GetString()!;

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task Anyone_makes_a_pack_a_still_picture_becomes_a_small_WebP_with_its_transparency_and_only_the_maker_has_it_at_first()
    {
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var pack = await NewPack(ca, "Mèo nhà");
        var (id, code) = await Added(ca, pack, TestImages.Png(800, 400, transparentCorner: true));

        var listed = (await Listed(ca)).Single(p => p.GetProperty("id").GetGuid() == pack);
        Assert.Equal("Mèo nhà", listed.GetProperty("name").GetString());
        Assert.True(listed.GetProperty("mine").GetBoolean());
        Assert.Equal(code, Assert.Single(listed.GetProperty("stickers").EnumerateArray()).GetProperty("code").GetString());
        Assert.DoesNotContain(await Listed(cb), p => p.GetProperty("id").GetGuid() == pack);   // not the friend's, until it is saved

        using var picture = await app.Call(Get, $"/api/stickers/{id}", cookie: cb);
        Assert.Equal(HttpStatusCode.OK, picture.StatusCode);
        Assert.Equal("image/webp", picture.Content.Headers.ContentType?.MediaType);
        using var bitmap = SKBitmap.Decode(await picture.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal((240, 120), (bitmap.Width, bitmap.Height));   // the longer side at 240, the shape kept
        Assert.Equal(0, bitmap.GetPixel(0, 0).Alpha);                // the see-through corner stays see-through

        var chat = await app.OpenChat(ca, b.GomId);
        using var sent = await SendSticker(ca, chat, code);
        Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        Assert.Equal(code, (await AppFixture.Json(sent)).GetProperty("sticker").GetString());
        Assert.DoesNotContain(await Listed(cb), p => p.GetProperty("id").GetGuid() == pack);   // the friend has not saved it
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task A_moving_GIF_is_kept_as_sent_and_a_broken_one_or_something_else_is_turned_away()
    {
        var (_, ca) = await app.Member();
        var pack = await NewPack(ca);
        var gif = AnimatedPictureTests.Gif(64, 64, 3);
        var (id, _) = await Added(ca, pack, gif);
        using var picture = await app.Call(Get, $"/api/stickers/{id}", cookie: ca);
        Assert.Equal("image/gif", picture.Content.Headers.ContentType?.MediaType);
        Assert.Equal(gif, await picture.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));

        using (var broken = await Add(ca, pack, AnimatedPictureTests.Gif(4, 3, 3, cut: 4)))
            Assert.Equal("invalid_image", Error(await AppFixture.Json(broken)));
        using (var text = await Add(ca, pack, "xin chào"u8.ToArray()))
            Assert.Equal(HttpStatusCode.UnprocessableEntity, text.StatusCode);
        Assert.Equal(5_242_880, StickerPacks.MaxBytes);
        using (var big = await Add(ca, pack, new byte[StickerPacks.MaxBytes + 1]))
        {
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, big.StatusCode);
            Assert.Contains("sticker_too_large", await big.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        }
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    [Trait("Requirement", "MED-26")]
    public async Task Taken_out_of_the_pack_it_leaves_the_picker_but_still_draws_and_can_be_passed_on()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var pack = await NewPack(ca);
        var (keptId, keptCode) = await Added(ca, pack, TestImages.Png(100, 100));
        var (goneId, goneCode) = await Added(ca, pack, TestImages.Png(100, 100));
        var chat = await app.OpenChat(ca, b.GomId);
        await Sent(ca, chat, goneCode);

        using (var r = await app.Call(Delete, $"/api/stickers/{goneId}", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        var stickers = (await Listed(ca)).Single(p => p.GetProperty("id").GetGuid() == pack).GetProperty("stickers").EnumerateArray().Select(s => s.GetProperty("id").GetGuid());
        Assert.Equal([keptId], stickers);
        using (var after = await SendSticker(ca, chat, goneCode)) Assert.Equal(HttpStatusCode.OK, after.StatusCode);
        using (var still = await app.Call(Get, $"/api/stickers/{goneId}", cookie: ca)) Assert.Equal(HttpStatusCode.OK, still.StatusCode);

        using (var r = await app.Call(Delete, $"/api/sticker-packs/{pack}", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.DoesNotContain(await Listed(ca), p => p.GetProperty("id").GetGuid() == pack);
        using (var packGone = await SendSticker(ca, chat, keptCode)) Assert.Equal(HttpStatusCode.OK, packGone.StatusCode);
        using (var notThere = await SendSticker(ca, chat, StickerPacks.CodeOf(Guid.NewGuid()))) Assert.Equal("invalid_sticker", Error(await AppFixture.Json(notThere)));
        using (var goes = await app.Call(Get, $"/api/stickers/{keptId}", cookie: ca)) Assert.Equal(HttpStatusCode.OK, goes.StatusCode);   // sent ones still draw
    }

    [Fact]
    [Trait("Requirement", "MED-53")]
    public async Task A_packs_name_follows_the_rules_of_a_groups_name_up_to_40_characters()
    {
        var (_, cookie) = await app.Member();
        var pack = await NewPack(cookie, string.Concat(Enumerable.Repeat("😀", 40)));
        foreach (var name in new[] { "Nhà\u202Emình", "Nhà\u200Bmình", "Nhà\u2028mình", string.Concat(Enumerable.Repeat("😀", 41)) })
        {
            using var made = await app.Call(HttpMethod.Post, "/api/sticker-packs", new { name }, cookie);
            using var renamed = await app.Call(HttpMethod.Put, $"/api/sticker-packs/{pack}", new { name }, cookie);
            Assert.Equal(HttpStatusCode.BadRequest, made.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, renamed.StatusCode);
        }
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task A_pack_needs_a_name_holds_at_most_100_and_a_person_makes_at_most_10()
    {
        var (_, ca) = await app.Member();
        foreach (var name in new[] { "", "   ", new string('a', StickerPacks.NameChars + 1) })
        {
            using var r = await app.Call(Post, "/api/sticker-packs", new { name }, ca);
            Assert.Equal("invalid_title", Error(await AppFixture.Json(r)));
        }
        var pack = await NewPack(ca);
        var small = TestImages.PlainPng(8, 8);
        await using (var db = app.Db.NewContext())
        {
            // All but the last place taken already: nobody may add a hundred at once (MED-5).
            db.CustomStickers.AddRange(Enumerable.Range(0, StickerPacks.PerPack - 1).Select(i => new Gom.Web.Data.CustomSticker { Id = Guid.NewGuid(), PackId = pack, ContentType = "image/webp", Position = i, CreatedAt = app.Clock.Now }));
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }
        using (var last = await Add(ca, pack, small)) Assert.Equal(HttpStatusCode.OK, last.StatusCode);
        using var full = await Add(ca, pack, small);
        Assert.Equal("pack_full", Error(await AppFixture.Json(full)));
        for (var i = 1; i < StickerPacks.PerPerson; i++) await NewPack(ca);
        using var eleventh = await app.Call(Post, "/api/sticker-packs", new { name = "Thứ 11" }, ca);
        Assert.Equal("too_many_packs", Error(await AppFixture.Json(eleventh)));
        using (var r = await app.Call(Delete, $"/api/sticker-packs/{pack}", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        await NewPack(ca);   // a deleted one makes room
        Assert.Equal((100, 10), (StickerPacks.PerPack, StickerPacks.PerPerson));
        Assert.Contains("\"stickerPackChars\":40", Gom.Web.Pages.Limits(new(), new(), new(), new()), StringComparison.Ordinal);
        Assert.Contains("\"stickerPacksPerPerson\":10", Gom.Web.Pages.Limits(new(), new(), new(), new()), StringComparison.Ordinal);
        Assert.Contains("\"stickersPerPack\":100", Gom.Web.Pages.Limits(new(), new(), new(), new()), StringComparison.Ordinal);
        Assert.Contains("\"stickerBytes\":5242880", Gom.Web.Pages.Limits(new(), new(), new(), new()), StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Requirement", "SEC-15")]
    public async Task Uploads_and_new_packs_arriving_together_cannot_pass_the_limits()
    {
        var (person, ca) = await app.Member();
        var pack = await NewPack(ca);
        var now = DateTimeOffset.UtcNow;
        await using (var db = app.Db.NewContext())
        {
            // Two places left in the pack, and one more pack that fits (the first is made already).
            db.CustomStickers.AddRange(Enumerable.Range(0, StickerPacks.PerPack - 2).Select(i => new Gom.Web.Data.CustomSticker { Id = Guid.NewGuid(), PackId = pack, ContentType = "image/webp", Position = i, CreatedAt = now }));
            db.StickerPacks.AddRange(Enumerable.Range(0, StickerPacks.PerPerson - 2).Select(i => new Gom.Web.Data.StickerPack { Id = Guid.NewGuid(), Name = "p", MakerId = person.Id, CreatedAt = now }));
            await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        }
        var small = TestImages.PlainPng(8, 8);
        var added = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ => { using var r = await Add(ca, pack, small); return r.StatusCode; }));
        Assert.Equal(2, added.Count(c => c == HttpStatusCode.OK));
        Assert.Equal(6, added.Count(c => c == HttpStatusCode.BadRequest));
        var made = await Task.WhenAll(Enumerable.Range(0, 8).Select(async _ => { using var r = await app.Call(Post, "/api/sticker-packs", new { name = "đồng thời" }, ca); return r.StatusCode; }));
        Assert.Equal(1, made.Count(c => c == HttpStatusCode.OK));
        await using var check = app.Db.NewContext();
        Assert.Equal(StickerPacks.PerPack, await check.CustomStickers.CountAsync(s => s.PackId == pack, TestContext.Current.CancellationToken));
        Assert.Equal(StickerPacks.PerPerson, await check.StickerPacks.CountAsync(p => p.MakerId == person.Id, TestContext.Current.CancellationToken));
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task Only_the_maker_changes_a_pack_and_only_a_person_signed_in_sees_any()
    {
        var (_, ca) = await app.Member(); var (_, cb) = await app.Member();
        var pack = await NewPack(ca);
        var (sticker, _) = await Added(ca, pack, TestImages.Png(10, 10));
        using (var r = await app.CallBytes(Post, $"/api/sticker-packs/{pack}/stickers", TestImages.Png(10, 10), cb)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await app.Call(Put, $"/api/sticker-packs/{pack}", new { name = "của tôi" }, cb)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await app.Call(Delete, $"/api/sticker-packs/{pack}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await app.Call(Delete, $"/api/stickers/{sticker}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        using (var r = await app.Call(Put, $"/api/sticker-packs/{pack}", new { name = "Tên mới" }, ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        Assert.Equal("Tên mới", (await Listed(ca)).Single(p => p.GetProperty("id").GetGuid() == pack).GetProperty("name").GetString());
        using (var r = await app.Call(Get, "/api/sticker-packs")) Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }

    /// <summary>In an encrypted chat the server cannot see which sticker was sent, so the id is all it asks for.</summary>
    [Fact]
    [Trait("Requirement", "MED-26")]
    public async Task Whoever_knows_a_stickers_id_may_see_its_pack_and_save_it_and_then_it_is_in_their_picker()
    {
        var (a, ca) = await app.Member(); var (_, cb) = await app.Member();
        var pack = await NewPack(ca, "Mèo nhà");
        var (s1, code1) = await Added(ca, pack, TestImages.Png(50, 50));
        await Added(ca, pack, TestImages.Png(60, 60));
        var (otherSticker, _) = await Added(ca, await NewPack(ca, "Chó nhà"), TestImages.Png(50, 50));

        using (var shown = await app.Call(Get, $"/api/stickers/{s1}/pack", cookie: cb))
        {
            Assert.Equal(HttpStatusCode.OK, shown.StatusCode);
            var json = await AppFixture.Json(shown);
            Assert.Equal("Mèo nhà", json.GetProperty("name").GetString());
            Assert.Equal(a.DisplayName, json.GetProperty("maker").GetString());
            Assert.False(json.GetProperty("saved").GetBoolean());
            Assert.False(json.GetProperty("mine").GetBoolean());
            Assert.Equal(2, json.GetProperty("stickers").GetArrayLength());
        }
        using (var other = await app.Call(Put, $"/api/sticker-packs/{pack}/saved?sticker={otherSticker}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, other.StatusCode);   // not a sticker of that pack
        using (var signedOut = await app.Call(Get, $"/api/stickers/{s1}/pack")) Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);

        using (var save = await app.Call(Put, $"/api/sticker-packs/{pack}/saved?sticker={s1}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, save.StatusCode);
        using (var again = await app.Call(Put, $"/api/sticker-packs/{pack}/saved?sticker={s1}", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        var saved = (await Listed(cb)).Single(p => p.GetProperty("id").GetGuid() == pack);
        Assert.True(saved.GetProperty("saved").GetBoolean());
        Assert.False(saved.GetProperty("mine").GetBoolean());

        using (var un = await app.Call(Delete, $"/api/sticker-packs/{pack}/saved", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, un.StatusCode);
        Assert.DoesNotContain(await Listed(cb), p => p.GetProperty("id").GetGuid() == pack);
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task A_pack_is_not_shown_or_saved_after_its_maker_deletes_it()
    {
        var (_, ca) = await app.Member(); var (_, cb) = await app.Member();
        var pack = await NewPack(ca);
        var (s1, _) = await Added(ca, pack, TestImages.Png(50, 50));
        using (var r = await app.Call(Delete, $"/api/sticker-packs/{pack}", cookie: ca)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);
        using (var after = await app.Call(Get, $"/api/stickers/{s1}/pack", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, after.StatusCode);
        using (var save = await app.Call(Put, $"/api/sticker-packs/{pack}/saved?sticker={s1}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, save.StatusCode);
    }

    [Theory]
    [Trait("Requirement", "SEC-14")]
    [InlineData("saved")]
    [InlineData("hidden")]
    public async Task Two_taps_at_once_on_a_pack_are_one(string what)
    {
        var (_, ca) = await app.Member();
        var (b, cb) = await app.Member();
        var pack = await NewPack(ca);
        var (sticker, _) = await Added(ca, pack, TestImages.Png(50, 50));
        await using (var db = app.Db.NewContext()) await db.StickerPacks.Where(p => p.Id == pack).ExecuteUpdateAsync(s => s.SetProperty(p => p.Standard, true), TestContext.Current.CancellationToken);

        // The first tap has written its row and not committed yet; the second arrives.
        using var second = await app.Meanwhile(async db =>
        {
            if (what == "saved") db.StickerPackSaved.Add(new StickerPackSaved { PackId = pack, UserId = b.Id, SavedAt = app.Clock.Now });
            else db.StickerPackHidden.Add(new StickerPackHidden { PackId = pack, UserId = b.Id });
            await db.SaveChangesAsync();
        }, () => what == "saved" ? app.Call(Put, $"/api/sticker-packs/{pack}/saved?sticker={sticker}", cookie: cb)
                                 : app.Call(Put, $"/api/sticker-packs/{pack}/hidden", cookie: cb));

        Assert.Equal(HttpStatusCode.NoContent, second.StatusCode);
    }

    [Fact]
    [Trait("Requirement", "MED-16")]
    public async Task The_owner_sees_every_pack_and_its_maker_makes_one_standard_for_everyone_and_removes_one_entirely()
    {
        var (_, owner) = await app.Owner();
        var (a, ca) = await app.Member(); var (b, cb) = await app.Member();
        await app.Befriend(a, b);
        var pack = await NewPack(ca, "Mèo nhà");
        var (sticker, code) = await Added(ca, pack, TestImages.Png(50, 50));
        var chat = await app.OpenChat(ca, b.GomId);
        var message = await Sent(ca, chat, code);

        using (var all = await app.Call(Get, "/api/owner/sticker-packs", cookie: owner))
        {
            var mine = (await AppFixture.Json(all)).EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == pack);
            Assert.Equal(a.GomId, mine.GetProperty("makerGomId").GetString());
            Assert.Equal(1, mine.GetProperty("count").GetInt32());
            Assert.False(mine.GetProperty("standard").GetBoolean());
            Assert.False(mine.TryGetProperty("savedBy", out _) || mine.TryGetProperty("sentBy", out _));   // not who saved or sent it
        }

        using (var theirs = await app.Call(Put, $"/api/owner/sticker-packs/{pack}/standard", new { standard = true }, owner)) Assert.Equal(HttpStatusCode.NotFound, theirs.StatusCode);   // only the owner's own

        // The owner's own pack, made standard, is in everyone's picker (and can be sent) without saving it.
        var ownPack = await NewPack(owner, "Nhà mình");
        var (_, ownCode) = await Added(owner, ownPack, TestImages.Png(50, 50));
        Assert.DoesNotContain(await Listed(cb), p => p.GetProperty("id").GetGuid() == ownPack);
        using (var std = await app.Call(Put, $"/api/owner/sticker-packs/{ownPack}/standard", new { standard = true }, owner)) Assert.Equal(HttpStatusCode.NoContent, std.StatusCode);
        var inB = (await Listed(cb)).Single(p => p.GetProperty("id").GetGuid() == ownPack);
        Assert.True(inB.GetProperty("standard").GetBoolean());
        Assert.False(inB.GetProperty("mine").GetBoolean());
        using (var send = await SendSticker(cb, chat, ownCode)) Assert.Equal(HttpStatusCode.OK, send.StatusCode);
        // Hiding a standard pack is a person's own choice, and can be undone.
        using (var hide = await app.Call(Put, $"/api/sticker-packs/{ownPack}/hidden", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, hide.StatusCode);
        Assert.True((await Listed(cb)).Single(p => p.GetProperty("id").GetGuid() == ownPack).GetProperty("hidden").GetBoolean());
        using (var show = await app.Call(Delete, $"/api/sticker-packs/{ownPack}/hidden", cookie: cb)) Assert.Equal(HttpStatusCode.NoContent, show.StatusCode);
        Assert.False((await Listed(cb)).Single(p => p.GetProperty("id").GetGuid() == ownPack).GetProperty("hidden").GetBoolean());
        using (var notStd = await app.Call(Put, $"/api/sticker-packs/{pack}/hidden", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, notStd.StatusCode);   // only a standard one can be hidden

        // Removing one entirely: out of every picker, its pictures no longer served, and no pack to show from the message.
        using (var remove = await app.Call(Delete, $"/api/owner/sticker-packs/{pack}", cookie: owner)) Assert.Equal(HttpStatusCode.NoContent, remove.StatusCode);
        Assert.DoesNotContain(await Listed(ca), p => p.GetProperty("id").GetGuid() == pack);
        using (var picture = await app.Call(Get, $"/api/stickers/{sticker}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, picture.StatusCode);   // sent ones say they were removed
        using (var shown = await app.Call(Get, $"/api/stickers/{sticker}/pack?message={message}", cookie: cb)) Assert.Equal(HttpStatusCode.NotFound, shown.StatusCode);
    }

    /// <summary>The same server and database with one setting changed, asked as this person.</summary>
    private async Task<(HttpStatusCode Status, string? Error)> UploadTo(HttpClient client, string cookie, string path, byte[] body)
    {
        using var request = AppFixture.Request(HttpMethod.Post, path);
        request.Content = new ByteArrayContent(body);
        request.Headers.Add("Cookie", $"{Gom.Web.Auth.SessionCookie.Name}={cookie}");
        request.Headers.Add("Origin", AppFixture.Origin);
        using var r = await client.SendAsync(request, TestContext.Current.CancellationToken);
        return (r.StatusCode, r.IsSuccessStatusCode ? null : Error(await AppFixture.Json(r)));
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task Sticker_uploads_are_slowed_like_any_upload()
    {
        var (_, ca) = await app.Member();
        var pack = await NewPack(ca);
        using var slow = app.Factory.WithWebHostBuilder(b => b.UseSetting("Uploads:UploadBurst", "2"));
        using var client = slow.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var path = $"/api/sticker-packs/{pack}/stickers";
        var small = TestImages.PlainPng(8, 8);

        Assert.Equal(HttpStatusCode.OK, (await UploadTo(client, ca, path, small)).Status);
        Assert.Equal(HttpStatusCode.OK, (await UploadTo(client, ca, path, small)).Status);
        Assert.Equal((HttpStatusCode.TooManyRequests, "too_many_uploads"), await UploadTo(client, ca, path, small));
    }

    [Fact]
    [Trait("Requirement", "MED-5")]
    public async Task Stickers_count_toward_the_day_even_after_they_are_taken_out()
    {
        var (a, ca) = await app.Member(); var (b, _) = await app.Member();
        await app.Befriend(a, b);
        var chat = await app.OpenChat(ca, b.GomId);
        var pack = await NewPack(ca);
        var moving = AnimatedPictureTests.Gif(4, 3, 3);   // kept as sent, so its size is known here
        using var capped = app.Factory.WithWebHostBuilder(x => x.UseSetting("Uploads:DailyBytes", (moving.Length * 2).ToString()));
        using var client = capped.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        var path = $"/api/sticker-packs/{pack}/stickers";

        Assert.Equal(HttpStatusCode.OK, (await UploadTo(client, ca, path, moving)).Status);
        Assert.Equal(HttpStatusCode.OK, (await UploadTo(client, ca, path, moving)).Status);
        foreach (var sticker in (await Listed(ca)).Single(p => p.GetProperty("id").GetGuid() == pack).GetProperty("stickers").EnumerateArray())
        {
            using var out_ = await app.Call(Delete, $"/api/stickers/{sticker.GetProperty("id").GetGuid()}", cookie: ca);
            Assert.Equal(HttpStatusCode.NoContent, out_.StatusCode);
        }

        Assert.Equal((HttpStatusCode.TooManyRequests, "daily_upload_limit"), await UploadTo(client, ca, path, moving));
        Assert.Equal((HttpStatusCode.TooManyRequests, "daily_upload_limit"), await UploadTo(client, ca, $"/api/conversations/{chat}/attachments?name=a.txt", "x"u8.ToArray()));
    }

    [Fact]
    [Trait("Requirement", "MED-26")]
    public async Task A_sticker_is_sent_by_anyone_who_knows_its_id_without_having_saved_its_pack()
    {
        var (_, cm) = await app.Member(); var (other, co) = await app.Member(); var (next, _) = await app.Member();
        await app.Befriend(other, next);
        var pack = await NewPack(cm);
        var (_, code) = await Added(cm, pack, TestImages.Png(50, 50));
        var chat = await app.OpenChat(co, next.GomId);

        using (var sent = await SendSticker(co, chat, code)) Assert.Equal(HttpStatusCode.OK, sent.StatusCode);
        using (var unknown = await SendSticker(co, chat, StickerPacks.CodeOf(Guid.NewGuid()))) Assert.Equal("invalid_sticker", Error(await AppFixture.Json(unknown)));
        Assert.DoesNotContain(await Listed(co), p => p.GetProperty("id").GetGuid() == pack);
    }

    [Fact]
    [Trait("Requirement", "MED-26")]
    public async Task A_sticker_of_a_pack_the_owner_removed_cannot_be_passed_on()
    {
        var (maker, cm) = await app.Member(); var (got, cg) = await app.Member();
        await app.Befriend(maker, got);
        var pack = await NewPack(cm);
        var (_, code) = await Added(cm, pack, TestImages.Png(50, 50));
        var chat = await app.OpenChat(cm, got.GomId);
        await Sent(cm, chat, code);
        var (_, owner) = await app.Owner();
        using (var r = await app.Call(Delete, $"/api/owner/sticker-packs/{pack}", cookie: owner)) Assert.Equal(HttpStatusCode.NoContent, r.StatusCode);

        using var again = await SendSticker(cg, chat, code);
        Assert.Equal("invalid_sticker", Error(await AppFixture.Json(again)));
    }

    // no requirement: the limit itself is not too large
    [Fact]
    public async Task A_sticker_of_exactly_the_most_bytes_is_judged_by_what_it_is_not_by_its_size()
    {
        var (_, ca) = await app.Member();
        var pack = await NewPack(ca);
        using var r = await Add(ca, pack, new byte[StickerPacks.MaxBytes]);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, r.StatusCode);
    }
}
