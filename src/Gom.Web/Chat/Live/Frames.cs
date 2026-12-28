using System.Text.Json;

namespace Gom.Web.Chat.Live;

public sealed record EventDto(long Seq, string Kind, MessageDto? Message);

/// <summary>The JSON the socket speaks. Every frame has a "t" (type); a conversation's frames also have "c".</summary>
public static class Frames
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        // These bytes go straight to a socket and are read by JSON.parse, never pasted into HTML, so accented letters need no escaping.
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };
    private static byte[] Json(object value) => JsonSerializer.SerializeToUtf8Bytes(value, Options);

    /// <summary>"Your list of conversations changed" (you were added to a group, someone joined or left): reload it.</summary>
    public static byte[] ConversationsChanged() => Json(new { t = "conversations" });
    /// <summary>"Your friend requests or friends changed" (someone asked, accepted, withdrew): ask for them again.</summary>
    public static byte[] AccountNoticesChanged() => Json(new { t = "notices" });
    public static byte[] FriendsChanged() => Json(new { t = "friends" });
    /// <summary>To the owner: someone asked to join or wrote to them.</summary>
    public static byte[] OwnerNews() => Json(new { t = "owner" });
    /// <summary>"This person has now read up to here": for the thread's "seen" line.</summary>
    public static byte[] Read(Guid conversation, Guid reader, long seq) => Json(new { t = "read", c = conversation, u = reader, seq });
    /// <summary>A member's device has the conversation up to here.</summary>
    public static byte[] Delivered(Guid conversation, Guid person, long seq) => Json(new { t = "delivered", c = conversation, u = person, seq });
    /// <summary>To the reader's own devices, whatever their receipts switch says: it is their own unread count.</summary>
    public static byte[] ReadMine(Guid conversation, long seq) => Json(new { t = "readMine", c = conversation, seq });
    /// <summary>"This person deleted this message for themself": their other devices drop it.</summary>
    public static byte[] Hidden(Guid conversation, Guid message) => Json(new { t = "hidden", c = conversation, m = message });
    /// <summary>"This person deleted the conversation for themself up to here": their other devices drop what they hold of it.</summary>
    public static byte[] Cleared(Guid conversation, long seq) => Json(new { t = "cleared", c = conversation, seq });
    /// <summary>"This person is typing here": shown for a few seconds by the page, never kept. <paramref name="name"/> is their display name.</summary>
    public static byte[] Typing(Guid conversation, Guid person, string name) => Json(new { t = "typing", c = conversation, u = person, n = name });
    /// <summary>"Still here", sent every few seconds. The page closes and reconnects if nothing at all arrives for a minute.</summary>
    public static byte[] Heartbeat() => Json(new { t = "hb" });
    /// <summary>"The pinned messages of this conversation changed": ask for them again.</summary>
    /// <summary>A chat's keys moved a step: fetch them.</summary>
    public static byte[] ChatKeys(Guid conversation) => Json(new { t = "keys", c = conversation });

    public static byte[] Pins(Guid conversation) => Json(new { t = "pins", c = conversation });
    /// <summary>"A group's audio rooms, or who is in them, changed": ask for them again.</summary>
    public static byte[] Rooms(Guid group) => Json(new { t = "rooms", c = group });
    /// <summary>An offer or answer from someone in the same room. <paramref name="relayOnly"/>: connect to them through the relay alone.</summary>
    public static byte[] RoomSignal(Guid room, Guid from, string type, string sdp, bool relayOnly) => Json(new { t = "room", r = room, from, type, sdp, relayOnly });
    /// <summary>This device is out of the room: <paramref name="why"/> is "elsewhere" (the same person joined on another) or "out".</summary>
    public static byte[] RoomOver(Guid room, string why) => Json(new { t = "roomOver", r = room, why });
    /// <summary>"Connected", with the version of the pages this server hands out (null without one): an older page knows to reload.</summary>
    public static byte[] Ready(string? version) => Json(new { t = "ready", v = version });
    public static byte[] Live(Guid conversation, EventDto e) => Json(new { t = "event", c = conversation, @event = e });
    public static byte[] Events(Guid conversation, IReadOnlyList<EventDto> events, bool hasMore) => Json(new { t = "events", c = conversation, events, hasMore });
    public static byte[] Error(string code, Guid? conversation = null) => Json(new { t = "error", c = conversation, error = code });

    // ---- calls (docs/voice-calls.md): every call frame is {"t": "call", "id", "c", "kind", ...}. A page that does not take calls ignores them.
    /// <summary>"Someone is calling you": to every device of the person called.</summary>
    public static byte[] CallIncoming(Guid call, Guid conversation, PersonDto from, bool video) => Json(new { t = "call", id = call, c = conversation, kind = "incoming", from, video });
    /// <summary>"They answered", with their answer: to the caller's device only.</summary>
    public static byte[] CallAccepted(Guid call, Guid conversation, string sdp) => Json(new { t = "call", id = call, c = conversation, kind = "accepted", sdp });
    /// <summary>"You answered on another device": to the person's other devices, which stop ringing.</summary>
    public static byte[] CallAnsweredElsewhere(Guid call, Guid conversation) => Json(new { t = "call", id = call, c = conversation, kind = "answered_elsewhere" });
    /// <summary>"Their camera went on or off": to the other side's device only.</summary>
    public static byte[] CallCamera(Guid call, Guid conversation, bool on) => Json(new { t = "call", id = call, c = conversation, kind = "camera", on });
    /// <summary>"They started or stopped sharing their screen": to the other side's device only.</summary>
    public static byte[] CallScreen(Guid call, Guid conversation, bool on) => Json(new { t = "call", id = call, c = conversation, kind = "screen", on });
    /// <summary>"The call is over", and how: to every device of both.</summary>
    public static byte[] CallEnded(Guid call, Guid conversation, string outcome) => Json(new { t = "call", id = call, c = conversation, kind = "ended", outcome });
    /// <summary>A new offer or answer mid-call (a network change): to the other side's device only.</summary>
    public static byte[] CallSdp(Guid call, Guid conversation, string type, string sdp, int rev) => Json(new { t = "call", id = call, c = conversation, kind = "sdp", type, sdp, rev });
}
