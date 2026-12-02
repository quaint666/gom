using System.Runtime.CompilerServices;

namespace Gom.Tests;

/// <summary>
/// The app does not start without <c>TwoStep__EncryptionKey</c>, so every test host gets this one: 32 bytes, 0 to 31, not a secret.
/// It is the environment variable the real settings use, so no test host has to remember it; a test that wants another sets the setting.
/// </summary>
internal static class TestKeys
{
    public const string TwoStep = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

    [ModuleInitializer]
    internal static void Set() => Environment.SetEnvironmentVariable("TwoStep__EncryptionKey", TwoStep);
}
