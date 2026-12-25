using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Gom.Web;
using Gom.Web.Auth;

namespace Gom.Tests;

/// <summary>
/// What an Android app of a release still served reads and sends (tests/contract/&lt;release&gt;/): <c>requests.json</c> is what it
/// sends, and the server must still take it; <c>answers.json</c> is what it was answered, and every field there must still come,
/// with the same type. Adding a field is free. The files of a release stay until the lowest served release is above it
/// (docs/releases.md). The app's own tests decode the same files.
/// </summary>
[Trait("Requirement", "OPS-11")]
public class ContractTests(CallFixture app) : IClassFixture<CallFixture>
{
    /// <summary>Set to 1 to write this release's answers.json from what the server answers now, when making a release.</summary>
    private const string Record = "GOM_CONTRACT_RECORD";

    private static string Folder => Path.Combine(Repo.Root(), "tests", "contract");

    public static TheoryData<string> Served() =>
        new(Directory.GetDirectories(Folder).Select(d => Path.GetFileName(d)!).Where(r => !new AppReleases(AppReleases.LowestServed).TooOld(r)).Order());

    [Theory]
    [MemberData(nameof(Served))]
    public async Task The_server_still_takes_what_that_release_sends_and_answers_what_it_reads(string release)
    {
        var requests = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(Folder, release, "requests.json"), TestContext.Current.CancellationToken))!.AsObject();
        var now = await Converse(requests);
        var file = Path.Combine(Folder, release, "answers.json");
        if (Environment.GetEnvironmentVariable(Record) == "1" && release == Repo.Read("VERSION").Trim())
            await File.WriteAllTextAsync(file, now.ToJsonString(new JsonSerializerOptions { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }) + "\n", TestContext.Current.CancellationToken);

        var recorded = JsonNode.Parse(await File.ReadAllTextAsync(file, TestContext.Current.CancellationToken))!;

        Assert.Empty(Lost(recorded, now, release));
    }

    /// <summary>Each place where <paramref name="now"/> no longer has what <paramref name="recorded"/> has, with the same type.</summary>
    private static List<string> Lost(JsonNode? recorded, JsonNode? now, string at)
    {
        if (recorded is null) return [];
        if (now is null) return [$"{at}: gone, or null now"];
        static JsonValueKind Kind(JsonNode n) => n.GetValueKind() == JsonValueKind.False ? JsonValueKind.True : n.GetValueKind();
        if (Kind(recorded) != Kind(now)) return [$"{at}: was {Kind(recorded)}, is {Kind(now)}"];
        if (recorded is JsonObject fields) return fields.SelectMany(f => Lost(f.Value, now[f.Key], $"{at}.{f.Key}")).ToList();
        if (recorded is not JsonArray items) return [];
        // Every item recorded is still matched by one of those that come now.
        var here = now.AsArray();
        return items.SelectMany((item, i) =>
            here.Count == 0 ? [$"{at}[{i}]: the list is empty now"]
            : here.Select(n => Lost(item, n, $"{at}[{i}]")).MinBy(l => l.Count)!).ToList();
    }

    /// <summary>One conversation between the app and the server, sending what <paramref name="requests"/> holds, keeping every answer.</summary>
    private async Task<JsonObject> Converse(JsonObject requests)
    {
        var ct = TestContext.Current.CancellationToken;
        var answers = new JsonObject();
        var values = new Dictionary<string, JsonNode> { ["$password"] = AppFixture.Password, ["$terms"] = Terms.Version, ["$gomId"] = "m_" + Guid.NewGuid().ToString("N")[..10] };

        JsonNode Body(string name)
        {
            JsonNode Fill(JsonNode node) => node switch
            {
                JsonObject o => new JsonObject(o.Select(p => KeyValuePair.Create(p.Key, p.Value is null ? null : (JsonNode?)Fill(p.Value)))),
                JsonValue v when v.TryGetValue<string>(out var s) && s.StartsWith('$') => s == "$clientId" ? Guid.NewGuid().ToString() : values[s].DeepClone(),
                _ => node.DeepClone(),
            };
            return Fill(requests[name]!);
        }

        async Task<JsonNode?> Ask(HttpMethod method, string path, string? cookie, object? body = null, string? keep = null)
        {
            using var r = await app.Call(method, path, body, cookie);
            var text = await r.Content.ReadAsStringAsync(ct);
            Assert.True(r.IsSuccessStatusCode, $"{method} {path}: {(int)r.StatusCode} {text}");
            var said = text.Length == 0 ? null : JsonNode.Parse(text);
            if (keep is not null) answers[keep] = said?.DeepClone();
            return said;
        }

        // Signing in, and the app registering for its wake-ups.
        var invite = await app.NewInviteToken();
        string mine;
        using (var r = await app.Call(HttpMethod.Post, $"/api/join#{invite}", Body("join")))
        {
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            answers["join"] = JsonNode.Parse(await r.Content.ReadAsStringAsync(ct));
        }
        using (var r = await app.Call(HttpMethod.Post, "/api/session", Body("signIn")))
        {
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            answers["signIn"] = JsonNode.Parse(await r.Content.ReadAsStringAsync(ct));
            mine = AppFixture.CookieValue(r)!;
        }
        var token = "fcm-" + Guid.NewGuid().ToString("N");
        values["$token"] = token;
        await Ask(HttpMethod.Put, "/api/push/fcm", mine, Body("registerApp"));

        var (friend, theirs) = await app.Member();
        await using (var db = app.Db.NewContext())
        {
            var me = db.Users.Single(u => u.GomId == values["$gomId"].GetValue<string>());
            if (!db.Friendships.Any(f => (f.UserLow == me.Id && f.UserHigh == friend.Id) || (f.UserLow == friend.Id && f.UserHigh == me.Id))) await app.Befriend(me, friend);
        }
        // Both show what they have read.
        await Ask(HttpMethod.Patch, "/api/me/receipts", mine, new { enabled = true });
        await Ask(HttpMethod.Patch, "/api/me/receipts", theirs, new { enabled = true });
        var chat = await app.OpenChat(theirs, values["$gomId"].GetValue<string>());
        values["$chat"] = chat.ToString();
        var messages = $"/api/conversations/{chat}/messages";

        // The live connection.
        var socket = app.Factory.Server.CreateWebSocketClient();
        socket.ConfigureRequest = r => { r.Headers["Cookie"] = $"{SessionCookie.Name}={mine}"; r.Headers["Origin"] = AppFixture.Origin; };
        using var ws = await socket.ConnectAsync(new Uri("ws://localhost/ws?app=" + Repo.Read("VERSION").Trim() + "&calls=3"), ct);
        using var other = await app.Page(theirs, "3");
        async Task Frame(WebSocket from, string type, string keep, string? kind = null)
        {
            for (var i = 0; i < 20; i++)
            {
                JsonElement frame;
                try { frame = await CallFixture.Next(from); }
                catch (OperationCanceledException) { break; }
                if (frame.GetProperty("t").GetString() != type || (kind is not null && frame.GetProperty("kind").GetString() != kind)) continue;
                answers["frame." + keep] = JsonNode.Parse(frame.GetRawText());
                return;
            }
            Assert.Fail($"no {type} frame for {keep}");
        }
        Task Say(string name) => ws.SendAsync(Encoding.UTF8.GetBytes(Body(name).ToJsonString()), WebSocketMessageType.Text, true, ct);
        async Task Pushed(string type, string keep)
        {
            for (var i = 0; i < 150; i++)
            {
                var sent = app.Fcm.To(token).FirstOrDefault(s => s.Data["t"] == type);
                if (sent is not null) { answers["push." + keep] = JsonSerializer.SerializeToNode(sent.Data); return; }
                await Task.Delay(20, ct);
            }
            Assert.Fail($"no {type} wake-up");
        }
        await Frame(ws, "ready", "ready");

        var first = (await Ask(HttpMethod.Post, messages, theirs, new { clientId = Guid.NewGuid(), body = "Chào Minh" }))!;
        values["$message"] = first["id"]!.DeepClone();
        await Frame(ws, "event", "event");
        await Pushed("message", "message");
        values["$seq"] = first["seq"]!.DeepClone();
        await Ask(HttpMethod.Post, $"/api/conversations/{chat}/delivered", mine, Body("delivered"));
        await Frame(other, "delivered", "delivered");
        await Ask(HttpMethod.Post, $"/api/conversations/{chat}/read", mine, Body("read"));
        await Frame(other, "read", "read");

        await Say("typing");
        await Frame(other, "typing", "typing");
        await Ask(HttpMethod.Post, messages, mine, Body("send"), "send");
        await Ask(HttpMethod.Put, $"{messages}/{first["id"]}/reaction", theirs, new { emoji = "👍" });
        await Say("sync");
        await Frame(ws, "events", "events");
        // A friend request each way, so that neither list of them is empty.
        var (_, asking) = await app.Member();
        var (asked, _) = await app.Member();
        await Ask(HttpMethod.Post, "/api/friends/requests", asking, new { gomId = values["$gomId"].GetValue<string>() });
        await Ask(HttpMethod.Post, "/api/friends/requests", mine, new { gomId = asked.GomId });
        // A later sign-in on a second device, so that the first has a notice to show.
        app.Clock.Advance(TimeSpan.FromSeconds(1));
        await app.SignIn(values["$gomId"].GetValue<string>());

        await Ask(HttpMethod.Get, "/api/client", null, keep: "client");
        await Ask(HttpMethod.Get, "/api/me", mine, keep: "me");
        await Ask(HttpMethod.Get, "/api/conversations", mine, keep: "conversations");
        await Ask(HttpMethod.Get, messages, mine, keep: "messages");
        await Ask(HttpMethod.Get, "/api/friends", mine, keep: "friends");
        await Ask(HttpMethod.Get, "/api/sessions", mine, keep: "sessions");
        await Ask(HttpMethod.Get, "/api/me/notices", mine, keep: "notices");
        await Ask(HttpMethod.Get, "/api/push", mine, keep: "pushState");
        await Ask(HttpMethod.Get, $"/api/push/notice?c={chat}&m={first["id"]}", mine, keep: "pushNotice");

        // A call to the app: it rings, is answered, renegotiated and hung up.
        var ringing = (await Ask(HttpMethod.Post, "/api/calls", theirs, new { conversationId = chat, clientId = Guid.NewGuid(), sdp = Body("accept")["sdp"]!.GetValue<string>(), v = 1 }))!;
        var call = ringing["id"]!.GetValue<string>();
        values["$call"] = call;
        await Frame(ws, "call", "callIncoming", "incoming");
        await Pushed("call", "call");
        await Ask(HttpMethod.Get, $"/api/push/notice?call={call}", mine, keep: "callNotice");
        await Ask(HttpMethod.Post, "/api/calls/relay", mine, Body("relay"), "relay");
        await Ask(HttpMethod.Get, $"/api/calls/{call}", mine, keep: "call");
        await Ask(HttpMethod.Post, $"/api/calls/{call}/accept", mine, Body("accept"), "accept");
        await Frame(other, "call", "callAccepted", "accepted");
        await Ask(HttpMethod.Post, $"/api/calls/{call}/sdp", mine, Body("sdp"), "sdp");
        await Frame(other, "call", "callSdp", "sdp");
        await Ask(HttpMethod.Post, $"/api/calls/{call}/alive", mine);
        await Ask(HttpMethod.Post, $"/api/calls/{call}/hangup", mine);
        await Frame(other, "call", "callEnded", "ended");

        // And a call from the app.
        await Ask(HttpMethod.Post, "/api/calls/relay", mine, Body("relayBeforeCalling"), "relayBeforeCalling");
        var started = (await Ask(HttpMethod.Post, "/api/calls", mine, Body("startCall"), "startCall"))!;
        await Ask(HttpMethod.Post, $"/api/calls/{started["id"]}/hangup", mine);
        return answers;
    }
}
