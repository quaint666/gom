namespace Gom.Tests;

/// <summary>The checked out repository the tests were built from, for tests that read its files.</summary>
internal static class Repo
{
    public static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Gom.slnx"))) dir = dir.Parent;
        return dir!.FullName;
    }

    public static string Read(params string[] parts) => File.ReadAllText(Path.Combine([Root(), .. parts]));
}
