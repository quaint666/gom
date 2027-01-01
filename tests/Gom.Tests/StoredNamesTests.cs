using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace Gom.Tests;

/// <summary>
/// Every enum the database stores is text with a CHECK list of its names. CI compares those lists with the ones of the
/// version production runs (.github/stored-names-test.sh), so a column without one would slip past it.
/// </summary>
public class StoredNamesTests(TestDatabase database) : IClassFixture<TestDatabase>
{
    // no requirement: a guard for the CI check that compares these lists (.github/stored-names-test.sh)
    [Fact]
    public async Task Every_stored_enum_has_a_list_of_its_names_in_the_database()
    {
        await using var db = database.NewContext();
        var lists = await db.Database.SqlQueryRaw<CheckList>("""
            SELECT c.conrelid::regclass::text AS "Table",
                   ARRAY(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)) AS "Columns",
                   pg_get_constraintdef(c.oid) AS "Definition"
              FROM pg_constraint c
             WHERE c.contype = 'c' AND c.connamespace = 'public'::regnamespace
            """).ToListAsync(TestContext.Current.CancellationToken);
        var wrong = new List<string>();
        var seen = 0;

        foreach (var entity in db.Model.GetEntityTypes())
        {
            foreach (var property in entity.GetProperties())
            {
                var type = Nullable.GetUnderlyingType(property.ClrType) ?? property.ClrType;
                if (!type.IsEnum) { continue; }
                seen++;
                var (table, column) = (entity.GetTableName()!, property.GetColumnName());
                var converter = property.GetTypeMapping().Converter;
                if (converter?.ProviderClrType != typeof(string)) { wrong.Add($"{table}.{column} is not stored as text"); continue; }

                var names = Enum.GetValues(type).Cast<object>().Select(v => (string)converter.ConvertToProvider(v)!).ToHashSet();
                var here = lists.Where(l => l.Table == table && l.Columns.Contains(column))
                    .Select(l => (l.Columns, Values: Regex.Matches(l.Definition, "'([^']*)'").Select(m => m.Groups[1].Value).ToHashSet()))
                    .ToList();
                if (!here.Any(l => names.IsSubsetOf(l.Values))) { wrong.Add($"{table}.{column} has no CHECK list with all its names"); }
                // A list of this column alone must not allow a name the code cannot read.
                if (here.Any(l => l.Columns.Length == 1 && !l.Values.SetEquals(names))) { wrong.Add($"{table}.{column}: its CHECK list and {type.Name} differ"); }
            }
        }

        Assert.True(seen > 0, "no enum column found: the test itself is broken");
        Assert.Empty(wrong);
    }

    private sealed record CheckList(string Table, string[] Columns, string Definition);
}
