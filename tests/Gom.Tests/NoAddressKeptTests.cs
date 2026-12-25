using System.Net;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Gom.Tests;

/// <summary>An address is used to slow tries, in memory, and written nowhere.</summary>
public class NoAddressKeptTests(AppFixture app) : IClassFixture<AppFixture>
{
    [Fact]
    [Trait("Requirement", "SEC-28")]
    public async Task No_row_of_the_database_holds_the_address_a_person_came_from()
    {
        const string address = "203.0.113.77";
        var user = await app.AddUser();
        using var client = app.Client();
        client.DefaultRequestHeaders.Remove("X-Test-Ip");
        client.DefaultRequestHeaders.Add("X-Test-Ip", address);
        using (var wrong = await AppFixture.Send(client, HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = "not the password" }))
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        using (var right = await AppFixture.Send(client, HttpMethod.Post, "/api/session", new { gomId = user.GomId, password = AppFixture.Password }))
            Assert.Equal(HttpStatusCode.OK, right.StatusCode);
        using (var wrote = await AppFixture.Send(client, HttpMethod.Post, "/api/contact", new { body = "xin chào" }))
            Assert.Equal(HttpStatusCode.NoContent, wrote.StatusCode);

        await using var db = app.Db.NewContext();
        var tables = await db.Database.SqlQuery<string>($"SELECT table_name AS \"Value\" FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'").ToListAsync(TestContext.Current.CancellationToken);
        foreach (var table in tables)
        {
            await using var connection = new NpgsqlConnection(app.Db.ConnectionString);
            await connection.OpenAsync(TestContext.Current.CancellationToken);
            await using var command = new NpgsqlCommand($"SELECT count(*) FROM \"{table}\" t WHERE row_to_json(t)::text LIKE '%{address}%'", connection);
            var found = (long)(await command.ExecuteScalarAsync(TestContext.Current.CancellationToken))!;
            Assert.True(found == 0, table);
        }
    }
}
