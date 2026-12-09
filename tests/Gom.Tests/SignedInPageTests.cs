using System.Net;

namespace Gom.Tests;

public class SignedInPageTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Theory]
    [InlineData("/", "home")]
    [InlineData("/friends", "friends")]
    [InlineData("/settings", "settings")]
    [InlineData("/settings/privacy", "settings")]
    public async Task Someone_signed_in_gets_the_page_itself_and_not_the_sign_in(string path, string page)
    {
        var (_, cookie) = await app.Member();
        using var response = await app.Call(HttpMethod.Get, path, cookie: cookie);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains($"data-page=\"{page}\"", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
