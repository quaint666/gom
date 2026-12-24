using System.Net;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Gom.Tests;

public class SignedInPageTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Theory]
    [Trait("Requirement", "ACC-17")]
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
    [Trait("Requirement", "ACC-16")]
    [Trait("Requirement", "ACC-17")]
    [InlineData("/sign-in", "/")]
    [InlineData("/sign-in?next=%2Fc%2Fabc", "/c/abc")]
    [InlineData("/sign-in?next=%2F%2Fevil.example", "/")]   // not another site
    [InlineData("/sign-in?next=https%3A%2F%2Fevil.example", "/")]
    [InlineData("/sign-in?next=%2F%5Cevil.example", "/")]   // a browser reads /\ as //
    [InlineData("/sign-in?next=%2Fa%5Cb", "/")]
    public async Task Someone_signed_in_is_taken_on_from_the_sign_in_page_to_a_place_on_this_site(string path, string to)
    {
        var (_, cookie) = await app.Member();
        using var client = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false, BaseAddress = new Uri(AppFixture.Origin) });
        using var response = await AppFixture.Send(client, HttpMethod.Get, path, cookie: cookie);
        // Where the server sends them, as written: a path, never an address of another site and never the sign-in page.
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal(to, response.Headers.Location?.OriginalString);
    }

    [Fact]
    [Trait("Requirement", "ACC-17")]
    public async Task Someone_not_signed_in_still_gets_the_sign_in_page()
    {
        using var response = await app.Call(HttpMethod.Get, "/sign-in");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("data-page=\"signin\"", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
    }
}
