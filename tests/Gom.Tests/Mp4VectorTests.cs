using System.Text.Json;
using Gom.Web.Uploads;

namespace Gom.Tests;

/// <summary>
/// The server and the clients take the same parts out of an MP4 (tests/vectors/mp4-location.json). A device zeroes the times it was
/// made and changed besides, which the server does not.
/// </summary>
public sealed class Mp4VectorTests
{
    private sealed record Case(string Says, string Given, string? Server);
    private sealed record Vectors(Case[] Cases);

    [Fact]
    [Trait("Requirement", "SEC-26")]
    public void Keeps_the_bytes_the_shared_vectors_say()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "vectors", "mp4-location.json");
        var vectors = JsonSerializer.Deserialize<Vectors>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.NotEmpty(vectors.Cases);
        foreach (var one in vectors.Cases)
        {
            using var file = new MemoryStream();
            file.Write(Convert.FromBase64String(one.Given));
            var kept = Mp4Location.Strip(file) ? Convert.ToBase64String(file.ToArray()) : null;
            Assert.True(one.Server == kept, one.Says);
        }
    }
}
