using Gom.Web.Auth;
using System.Net;

namespace Gom.Tests;

/// <summary>The owner's open pages hear that there is news for the owner; the desktop app announces it from that.</summary>
public class OwnerNewsTests(CallFixture app) : IClassFixture<CallFixture>
{
    [Fact]
    [Trait("Requirement", "PLT-35")]
    public async Task A_contact_message_and_a_request_to_join_reach_the_owners_open_pages_without_a_word_of_them()
    {
        var (_, owner) = await app.Owner();
        var (_, member) = await app.Member();
        using var mine = await app.Page(owner);
        using var theirs = await app.Page(member);

        using (var sent = await app.Call(HttpMethod.Post, "/api/contact", new { body = "chữ riêng" }))
            Assert.Equal(HttpStatusCode.NoContent, sent.StatusCode);
        Assert.Equal("""{"t":"owner"}""", (await CallFixture.Next(mine)).GetRawText());

        using (var open = await app.Call(HttpMethod.Put, "/api/sign-up-open", new { open = true }, owner))
            Assert.Equal(HttpStatusCode.NoContent, open.StatusCode);
        using (var asked = await app.Call(HttpMethod.Post, "/api/sign-up", new { gomId = "xin_vao", password = AppFixture.Password, note = "cô Lan", acceptTerms = true, acceptTransfer = true, termsVersion = Terms.Version }))
            Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        Assert.Equal("""{"t":"owner"}""", (await CallFixture.Next(mine)).GetRawText());

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => CallFixture.Next(theirs, TimeSpan.FromSeconds(1)));
    }
}
