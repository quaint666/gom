using System.Text.Json;
using Gom.Web.Uploads;

namespace Gom.Tests;

/// <summary>The server and the clients take the same parts out of a moving picture (tests/vectors/moving-pictures.json).</summary>
public sealed class MovingVectorTests
{
    private sealed record Case(string Says, string Given, string? Kept);
    private sealed record Vectors(Case[] Cases);

    [Fact]
    [Trait("Requirement", "SEC-5")]
    public void Keeps_the_bytes_the_shared_vectors_say()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "vectors", "moving-pictures.json");
        var vectors = JsonSerializer.Deserialize<Vectors>(File.ReadAllText(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.NotEmpty(vectors.Cases);
        foreach (var one in vectors.Cases)
        {
            var kept = MovingMetadata.Strip(Convert.FromBase64String(one.Given));
            Assert.True(one.Kept == (kept is null ? null : Convert.ToBase64String(kept)), one.Says);
        }
    }
}
