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

    [Theory]
    [InlineData("/sign-in", "/")]
    [InlineData("/sign-in?next=%2Fc%2Fabc", "/c/abc")]
    [InlineData("/sign-in?next=%2F%2Fevil.example", "/")]   // not another site
    [InlineData("/sign-in?next=https%3A%2F%2Fevil.example", "/")]
    public async Task Someone_signed_in_is_taken_on_from_the_sign_in_page_to_a_place_on_this_site(string path, string to)
    {
        var (_, cookie) = await app.Member();
        using var response = await app.Call(HttpMethod.Get, path, cookie: cookie);
        // The client follows the redirect: the address it ended at is the place, never the sign-in page.
        Assert.Equal(to, response.RequestMessage!.RequestUri!.PathAndQuery);
    }

    [Fact]
    public async Task Someone_not_signed_in_still_gets_the_sign_in_page()
    {
        using var response = await app.Call(HttpMethod.Get, "/sign-in");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("data-page=\"signin\"", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
