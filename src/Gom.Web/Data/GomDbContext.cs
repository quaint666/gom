using Gom.Web.Auth;
using Microsoft.EntityFrameworkCore;

namespace Gom.Web.Data;

public class GomDbContext(DbContextOptions<GomDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<AccountNotice> AccountNotices => Set<AccountNotice>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<AccountKey> AccountKeys => Set<AccountKey>();
    public DbSet<Device> Devices => Set<Device>();
    public DbSet<RetiredAccountKey> RetiredAccountKeys => Set<RetiredAccountKey>();
    public DbSet<ContentKey> ContentKeys => Set<ContentKey>();
    public DbSet<KeyHandover> KeyHandovers => Set<KeyHandover>();
    public DbSet<GroupHandover> GroupHandovers => Set<GroupHandover>();
    public DbSet<KeptPin> KeptPins => Set<KeptPin>();
    public DbSet<ChatKeys> ChatKeys => Set<ChatKeys>();
    public DbSet<KeyStep> KeySteps => Set<KeyStep>();
    public DbSet<KeyBackup> KeyBackups => Set<KeyBackup>();
    public DbSet<SiteSettings> Site => Set<SiteSettings>();
    public DbSet<ContactMessage> ContactMessages => Set<ContactMessage>();
    public DbSet<Call> Calls => Set<Call>();
    public DbSet<CallParty> CallParties => Set<CallParty>();
    public DbSet<AudioRoom> Rooms => Set<AudioRoom>();
    public DbSet<RoomParty> RoomParties => Set<RoomParty>();
    public DbSet<OneTimeLink> Links => Set<OneTimeLink>();
    public DbSet<InviteUse> InviteUses => Set<InviteUse>();
    public DbSet<Friendship> Friendships => Set<Friendship>();
    public DbSet<Block> Blocks => Set<Block>();
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationMember> Members => Set<ConversationMember>();
    public DbSet<Message> Messages => Set<Message>();
    public DbSet<MessageEvent> Events => Set<MessageEvent>();
    public DbSet<ModerationAction> ModerationActions => Set<ModerationAction>();
    public DbSet<Report> Reports => Set<Report>();
    public DbSet<MessageHide> Hides => Set<MessageHide>();
    public DbSet<MessagePin> Pins => Set<MessagePin>();
    public DbSet<MessageReaction> Reactions => Set<MessageReaction>();
    public DbSet<SealedReaction> SealedReactions => Set<SealedReaction>();
    public DbSet<JoinRequest> JoinRequests => Set<JoinRequest>();
    public DbSet<GroupBan> Bans => Set<GroupBan>();
    public DbSet<Attachment> Attachments => Set<Attachment>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();
    public DbSet<KnownDevice> KnownDevices => Set<KnownDevice>();
    public DbSet<SignInCount> SignInCounts => Set<SignInCount>();
    public DbSet<FcmDevice> FcmDevices => Set<FcmDevice>();
    public DbSet<StickerPack> StickerPacks => Set<StickerPack>();
    public DbSet<CustomSticker> CustomStickers => Set<CustomSticker>();
    public DbSet<StickerPackSaved> StickerPackSaved => Set<StickerPackSaved>();
    public DbSet<StickerPackHidden> StickerPackHidden => Set<StickerPackHidden>();

    /// <summary>
    /// The text without its accents ("Phở" is "Pho"), in the database: PostgreSQL's unaccent with its dictionary named, declared
    /// immutable so an index can be built on it (migration `Initial`). Only for use inside a query.
    /// </summary>
    public static string Unaccent(string text) => throw new InvalidOperationException("Only inside a database query.");

    protected override void OnModelCreating(ModelBuilder b)
    {
        // Search ignores accents ("pho" finds "Phở"). The extension ships with PostgreSQL's contrib package and is trusted, so the database's own owner can create it.
        b.HasPostgresExtension("unaccent");
        // Search finds words inside messages through a trigram index on gom_unaccent(body) (migration `Initial`); trusted too.
        b.HasPostgresExtension("pg_trgm");
        b.HasDbFunction(typeof(GomDbContext).GetMethod(nameof(Unaccent))!).HasName("gom_unaccent");

        b.Entity<SiteSettings>(e =>
        {
            e.ToTable("site_settings", t => t.HasCheckConstraint("ck_site_settings_one_row", "id = 1"));
            e.Property(x => x.Id).ValueGeneratedNever();
            e.HasData(new SiteSettings { Id = 1, OpenSignUp = false });
        });

        b.Entity<KnownDevice>(e =>
        {
            e.ToTable("known_devices", t => t.HasCheckConstraint("ck_known_devices_token", "length(token_hash) = 32"));
            e.HasKey(x => new { x.UserId, x.TokenHash });
            e.HasIndex(x => x.TokenHash);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<SignInCount>(e =>
        {
            e.ToTable("sign_in_counts", t => t.HasCheckConstraint("ck_sign_in_counts_failures", "failures >= 0"));
            e.HasKey(x => new { x.GomId, x.Device });
        });

        b.Entity<AccountKey>(e =>
        {
            e.ToTable("account_keys", t => t.HasCheckConstraint("ck_account_keys_key", "length(public_key) = 32"));
            e.HasKey(x => x.UserId);
            e.Property(x => x.UserId).ValueGeneratedNever();
            e.Property(x => x.Generation).HasDefaultValue(1);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<RetiredAccountKey>(e =>
        {
            e.ToTable("retired_account_keys", t => t.HasCheckConstraint("ck_retired_account_keys_key", "length(public_key) = 32"));
            e.HasKey(x => new { x.UserId, x.Generation });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ContentKey>(e =>
        {
            e.ToTable("content_keys", t => t.HasCheckConstraint("ck_content_keys_sizes", "length(sealed) = 60 AND number > 0"));
            e.HasKey(x => new { x.UserId, x.Generation, x.ConversationId, x.Number });
            e.HasIndex(x => x.ConversationId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<KeyHandover>(e =>
        {
            e.ToTable("key_handovers", t => t.HasCheckConstraint("ck_key_handovers_sizes", "length(sealed) = 80 AND length(signature) = 64 AND number > 0"));
            e.HasKey(x => new { x.UserId, x.Generation, x.ConversationId, x.Number });
            e.HasIndex(x => x.ConversationId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<GroupHandover>(e =>
        {
            e.ToTable("group_handovers", t => t.HasCheckConstraint("ck_group_handovers_sizes", "length(sealed) = 80 AND length(signature) = 64 AND number > 0"));
            e.HasKey(x => new { x.UserId, x.Generation, x.ConversationId, x.Number, x.DeviceId });
            e.HasIndex(x => x.ConversationId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<KeptPin>(e =>
        {
            e.ToTable("kept_pins", t => t.HasCheckConstraint("ck_kept_pins_sizes", "length(sealed) BETWEEN 29 AND 4096"));
            e.HasKey(x => new { x.UserId, x.Generation, x.AboutId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AboutId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ChatKeys>(e =>
        {
            e.ToTable("chat_keys", t => t.HasCheckConstraint("ck_chat_keys_values", "suite > 0 AND number > 0 AND length(group_info) > 0"));
            e.HasKey(x => x.ConversationId);
            e.Property(x => x.ConversationId).ValueGeneratedNever();
            e.Property(x => x.People).HasDefaultValueSql("'{}'");
            e.Property(x => x.Renew).HasDefaultValue(false);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<KeyStep>(e =>
        {
            e.ToTable("key_steps", t => t.HasCheckConstraint("ck_key_steps_commit", "number > 0 AND (number = 1 OR restart) = (commit IS NULL)"));
            e.HasKey(x => new { x.ConversationId, x.Number });
            e.Property(x => x.Added).HasDefaultValueSql("'{}'");
            e.Property(x => x.Restart).HasDefaultValue(false);
            e.HasOne<ChatKeys>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Device>(e =>
        {
            e.ToTable("devices", t => t.HasCheckConstraint("ck_devices_sizes", "length(public_key) = 32 AND length(certificate) = 64"));
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Generation).HasDefaultValue(1);
            e.HasIndex(x => x.UserId);
            e.HasIndex(x => x.SessionId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Session>().WithMany().HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.SetNull);
        });

        b.Entity<KeyBackup>(e =>
        {
            e.ToTable("key_backups", t => t.HasCheckConstraint("ck_key_backups_sizes", "length(wrapped_key) = 60 AND length(data) BETWEEN 28 AND 1048576"));
            e.HasKey(x => x.UserId);
            e.Property(x => x.UserId).ValueGeneratedNever();
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Call>(e =>
        {
            e.ToTable("calls", t =>
            {
                t.HasCheckConstraint("ck_calls_state", "state IN ('ringing', 'active', 'ended')");
                t.HasCheckConstraint("ck_calls_outcome", "(state = 'ended') = (outcome IS NOT NULL) AND (outcome IS NULL OR outcome IN ('completed', 'missed', 'declined', 'busy', 'failed'))");
                t.HasCheckConstraint("ck_calls_two", "caller_id <> callee_id");
            });
            e.HasIndex(x => new { x.CallerId, x.ClientId }).IsUnique();
            e.Property(x => x.State).HasConversion(Named<CallState>()).HasMaxLength(10);
            e.Property(x => x.Outcome).HasConversion(Named<CallOutcome>()).HasMaxLength(10);
            e.HasIndex(x => x.State).HasFilter("state IN ('ringing', 'active')");   // the calls that are not over: the janitor's and the busy check's
            e.HasIndex(x => x.MessageId);
            e.HasIndex(x => x.CalleeId);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CallerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CalleeId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Message>().WithMany().HasForeignKey(x => x.MessageId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<CallParty>(e =>
        {
            e.ToTable("call_parties");
            e.HasKey(x => x.UserId);
            e.HasIndex(x => x.CallId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Call>().WithMany().HasForeignKey(x => x.CallId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<AudioRoom>(e =>
        {
            e.ToTable("audio_rooms");
            e.Property(x => x.Name).HasMaxLength(Auth.DisplayName.MaxLength);
            e.HasIndex(x => x.GroupId);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.GroupId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<RoomParty>(e =>
        {
            e.ToTable("room_parties");
            e.HasKey(x => x.UserId);
            e.HasIndex(x => x.RoomId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<AudioRoom>().WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ContactMessage>(e =>
        {
            e.ToTable("contact_messages");
            e.Property(x => x.Body).HasMaxLength(Auth.ContactEndpoints.BodyUnits);
            e.Property(x => x.ReplyTo).HasMaxLength(Auth.ContactEndpoints.ReplyMaxChars * 8);
            e.HasIndex(x => x.CreatedAt);
        });

        b.Entity<User>(e =>
        {
            e.Property(x => x.TermsVersion).HasMaxLength(20);
            e.ToTable("users", t =>
            {
                t.HasCheckConstraint("ck_users_gom_id", $"gom_id ~ '{GomId.DatabasePattern}'");
                // A deleted account is a disabled one, and never the owner.
                t.HasCheckConstraint("ck_users_deleted", "deleted_at IS NULL OR (disabled_at IS NOT NULL AND NOT is_owner)");
                // A request to join is never the owner; it is refused only while it is a request.
                t.HasCheckConstraint("ck_users_request", "requested_at IS NULL OR NOT is_owner");
                t.HasCheckConstraint("ck_users_refused", "refused_at IS NULL OR requested_at IS NOT NULL");
                t.HasCheckConstraint("ck_users_language", "language IN ('vi', 'en')");
                t.HasCheckConstraint("ck_users_name", "btrim(display_name) <> ''");
                t.HasCheckConstraint("ck_users_palette", $"palette IN ({Codes(Chat.Appearance.Palettes)})");
                t.HasCheckConstraint("ck_users_pattern", $"pattern IN ({Codes(Chat.Appearance.Patterns)})");
            });
            e.Property(x => x.RequestNote).HasMaxLength(Auth.SignUpEndpoints.NoteMaxUnits);
            e.Property(x => x.TwoStepLastStep).HasDefaultValue(0L);
            e.HasIndex(x => x.RequestedAt).HasFilter("requested_at IS NOT NULL");
            // Everyone who was here before languages existed reads Vietnamese: the database says so, not only the C# default.
            e.Property(x => x.Language).HasMaxLength(2).HasDefaultValue(ServerText.DefaultLanguage);
            e.Property(x => x.Palette).HasMaxLength(Chat.Appearance.CodeMaxLength).HasDefaultValue(Chat.Appearance.DefaultPalette);
            e.Property(x => x.Pattern).HasMaxLength(Chat.Appearance.CodeMaxLength).HasDefaultValue(Chat.Appearance.DefaultPattern);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.DeletedBy).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.GomId).IsUnique();
            // At most one row with is_owner = true.
            e.HasIndex(x => x.IsOwner).IsUnique().HasFilter("is_owner");
            e.Property(x => x.DisplayName).HasMaxLength(Auth.DisplayName.MaxLength);
            // On for everyone who was here before the switch existed, too: the database says so, not only the C# default.
            e.Property(x => x.ShareReadReceipts).HasDefaultValue(true);
            // A picture is fetched by its own id: each belongs to one person.
            e.HasIndex(x => x.AvatarId).IsUnique();
            e.HasIndex(x => x.CoverId).IsUnique();
            e.Property(x => x.About).HasMaxLength(Auth.About.MaxUnits);
        });

        b.Entity<Session>(e =>
        {
            e.ToTable("sessions", t =>
            {
                t.HasCheckConstraint("ck_sessions_expiry", "expires_at >= created_at");
                t.HasCheckConstraint("ck_sessions_token", "length(token_hash) = 32");   // a SHA-256
            });
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.HasIndex(x => x.UserId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.DeviceLabel).HasMaxLength(80);
        });

        b.Entity<AccountNotice>(e =>
        {
            e.ToTable("account_notices", t => t.HasCheckConstraint("ck_account_notices_kind",
                "kind IN ('sign_in', 'password_changed', 'password_reset', 'two_step_on', 'two_step_off', 'reset_link', 'encryption_device', 'keys_replaced', 'recovery_key_changed')"));
            e.Property(x => x.Kind).HasConversion(Named<AccountEvent>()).HasMaxLength(20);
            e.HasIndex(x => x.UserId);
            // Goes with the account: a request to join is deleted outright, also by a version from before this table.
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.DeviceLabel).HasMaxLength(80);
        });

        b.Entity<PushSubscription>(e =>
        {
            e.ToTable("push_subscriptions", t =>
            {
                t.HasCheckConstraint("ck_push_level", "level IN ('name', 'nothing', 'words')");
                t.HasCheckConstraint("ck_push_keys", "length(p256dh) = 65 AND length(auth) = 16");   // an uncompressed P-256 point and the auth secret
            });
            e.HasIndex(x => x.SessionId).IsUnique();
            e.HasIndex(x => x.Endpoint).IsUnique();
            // A session is ended by marking it, not deleting it; were it ever deleted, its notifications go with it.
            e.HasOne<Session>().WithMany().HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Endpoint).HasMaxLength(1024);
            e.Property(x => x.Level).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<PushLevel>(v, true)).HasMaxLength(10);
        });

        b.Entity<FcmDevice>(e =>
        {
            e.ToTable("fcm_devices", t => t.HasCheckConstraint("ck_fcm_level", "level IN ('name', 'nothing', 'words')"));
            e.HasIndex(x => x.SessionId).IsUnique();
            e.HasIndex(x => x.Token).IsUnique();
            e.HasOne<Session>().WithMany().HasForeignKey(x => x.SessionId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Token).HasMaxLength(1024);
            e.Property(x => x.Level).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<PushLevel>(v, true)).HasMaxLength(10);
        });

        b.Entity<OneTimeLink>(e =>
        {
            e.ToTable("one_time_links", t =>
            {
                t.HasCheckConstraint("ck_links_kind", "kind IN ('invite', 'reset')");
                t.HasCheckConstraint("ck_links_target", "(kind = 'reset') = (target_user_id IS NOT NULL)");
                t.HasCheckConstraint("ck_links_uses", "uses >= 0 AND (max_uses IS NULL OR (max_uses >= 1 AND uses <= max_uses))");
                t.HasCheckConstraint("ck_links_group", "group_id IS NULL OR kind = 'invite'");
                t.HasCheckConstraint("ck_links_token", "length(token_hash) = 32");   // a SHA-256
            });
            e.Property(x => x.Kind).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<LinkKind>(v, true)).HasMaxLength(10);
            e.HasIndex(x => x.TokenHash).IsUnique();
            e.Property(x => x.Uses).HasDefaultValue(0);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.TargetUserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.GroupId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<InviteUse>(e =>
        {
            e.ToTable("invite_uses");
            e.HasKey(x => new { x.LinkId, x.UserId });
            e.HasOne<OneTimeLink>().WithMany().HasForeignKey(x => x.LinkId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Friendship>(e =>
        {
            e.ToTable("friendships", t =>
            {
                t.HasCheckConstraint("ck_friendships_order", "user_low < user_high");
                t.HasCheckConstraint("ck_friendships_requester", "requested_by IN (user_low, user_high)");
                t.HasCheckConstraint("ck_friendships_status", "status IN ('pending', 'accepted')");
                t.HasCheckConstraint("ck_friendships_accepted", "(status = 'accepted') = (accepted_at IS NOT NULL)");
            });
            e.HasKey(x => new { x.UserLow, x.UserHigh });
            e.Property(x => x.Status).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<FriendStatus>(v, true)).HasMaxLength(10);
            e.HasIndex(x => x.UserHigh);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserLow).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserHigh).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.RequestedBy).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Block>(e =>
        {
            e.ToTable("blocks", t => t.HasCheckConstraint("ck_blocks_not_self", "blocker_id <> blocked_id"));
            e.HasKey(x => new { x.BlockerId, x.BlockedId });
            e.HasIndex(x => x.BlockedId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.BlockerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.BlockedId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Conversation>(e =>
        {
            e.ToTable("conversations", t =>
            {
                t.HasCheckConstraint("ck_conversations_kind", "kind IN ('direct', 'group', 'announce', 'thread')");
                t.HasCheckConstraint("ck_conversations_parent", "(kind = 'thread') = (parent_id IS NOT NULL)");
                t.HasCheckConstraint("ck_conversations_direct_key", "(kind = 'direct') = (direct_key IS NOT NULL)");
                t.HasCheckConstraint("ck_conversations_last_seq", "last_seq >= 0");
                t.HasCheckConstraint("ck_conversations_title", "title IS NULL OR btrim(title) <> ''");
                t.HasCheckConstraint("ck_conversations_palette", $"palette IS NULL OR palette IN ({Codes(Chat.Appearance.Palettes)})");
                t.HasCheckConstraint("ck_conversations_pattern", $"pattern IS NULL OR pattern IN ({Codes(Chat.Appearance.Patterns)})");
                t.HasCheckConstraint("ck_conversations_disappear", "disappear_seconds IS NULL OR disappear_seconds > 0");
            });
            e.Property(x => x.Kind).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<ConversationKind>(v, true)).HasMaxLength(10);
            e.Property(x => x.DirectKey).HasMaxLength(73);
            e.Property(x => x.Title).HasMaxLength(Auth.DisplayName.MaxLength);
            e.Property(x => x.Palette).HasMaxLength(Chat.Appearance.CodeMaxLength);
            e.Property(x => x.Pattern).HasMaxLength(Chat.Appearance.CodeMaxLength);
            e.HasIndex(x => x.DirectKey).IsUnique();
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ParentId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.Kind).IsUnique().HasFilter("kind = 'announce'");   // one announcement channel
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedBy).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.JoinApproval).HasDefaultValue(false);
        });

        b.Entity<ConversationMember>(e =>
        {
            e.ToTable("conversation_members", t =>
            {
                t.HasCheckConstraint("ck_conversation_members_read", "last_read_seq >= 0");
                t.HasCheckConstraint("ck_conversation_members_joined", "joined_seq >= 0");
                t.HasCheckConstraint("ck_conversation_members_role", "role IN ('member', 'deputy', 'leader')");
                t.HasCheckConstraint("ck_conversation_members_cleared", "cleared_seq >= 0");
                t.HasCheckConstraint("ck_conversation_members_delivered", "delivered_seq >= 0");
                t.HasCheckConstraint("ck_conversation_members_mute", "NOT (muted AND muted_until IS NOT NULL)");   // muted for good, or until a time: not both
                t.HasCheckConstraint("ck_conversation_members_pin", "pinned_at IS NOT NULL OR pin_order = 0");
                t.HasCheckConstraint("ck_conversation_members_palette", $"own_palette IS NULL OR own_palette IN ({Codes(Chat.Appearance.Palettes)})");
                t.HasCheckConstraint("ck_conversation_members_pattern", $"own_pattern IS NULL OR own_pattern IN ({Codes(Chat.Appearance.Patterns)})");
            });
            // Zero for everyone who was here before each column existed: the database says so, not only the C# default.
            e.Property(x => x.JoinedSeq).HasDefaultValue(0L);
            e.Property(x => x.JoinedKey).HasDefaultValue(0);
            e.Property(x => x.Listed).HasDefaultValue(false);
            e.Property(x => x.ClearedSeq).HasDefaultValue(0L);
            e.Property(x => x.DeliveredSeq).HasDefaultValue(0L);
            e.Property(x => x.PinOrder).HasDefaultValue(0);
            e.Property(x => x.MarkedUnread).HasDefaultValue(false);
            e.Property(x => x.WordsHidden).HasDefaultValue(false);
            e.Property(x => x.OwnPalette).HasMaxLength(Chat.Appearance.CodeMaxLength);
            e.Property(x => x.OwnPattern).HasMaxLength(Chat.Appearance.CodeMaxLength);
            e.HasKey(x => new { x.ConversationId, x.UserId });
            e.HasIndex(x => x.UserId);
            e.Property(x => x.Role).HasConversion(Named<GroupRole>()).HasMaxLength(10).HasDefaultValue(GroupRole.Member);
            e.Property(x => x.Muted).HasDefaultValue(false);
            // At most one leader per conversation.
            e.HasIndex(x => x.ConversationId).IsUnique().HasFilter("role = 'leader'");
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<StickerPack>(e =>
        {
            e.ToTable("sticker_packs");
            e.Property(x => x.Name).HasMaxLength(Chat.StickerPacks.NameChars);
            e.Property(x => x.Standard).HasDefaultValue(false);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.MakerId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.MakerId);
        });
        b.Entity<StickerPackSaved>(e =>
        {
            e.ToTable("sticker_pack_saved");
            e.HasKey(x => new { x.UserId, x.PackId });
            e.HasOne<StickerPack>().WithMany().HasForeignKey(x => x.PackId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.PackId);
        });
        b.Entity<StickerPackHidden>(e =>
        {
            e.ToTable("sticker_pack_hidden");
            e.HasKey(x => new { x.UserId, x.PackId });
            e.HasOne<StickerPack>().WithMany().HasForeignKey(x => x.PackId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<CustomSticker>(e =>
        {
            e.ToTable("custom_stickers", t =>
            {
                t.HasCheckConstraint("ck_custom_stickers_position", "position >= 0");
                t.HasCheckConstraint("ck_custom_stickers_type", "content_type IN ('image/webp', 'image/gif')");
            });
            e.Property(x => x.ContentType).HasMaxLength(20);
            // The default is for the version before, which does not write it (OPS-10).
            e.Property(x => x.Size).HasDefaultValue(0L);
            e.HasOne<StickerPack>().WithMany().HasForeignKey(x => x.PackId).OnDelete(DeleteBehavior.Restrict);
            // Taken as the next free place with the pack locked, so no two stickers share one.
            e.HasIndex(x => new { x.PackId, x.Position }).IsUnique();
        });
        b.Entity<Message>(e =>
        {
            e.ToTable("messages", t =>
            {
                t.HasCheckConstraint("ck_messages_seq", "seq > 0");
                t.HasCheckConstraint("ck_messages_notice", "notice IS NULL OR notice IN ('added', 'removed', 'left', 'renamed', 'files_trimmed', 'messages_trimmed', 'restyled', 'call', 'disappearing', 'pictured', 'talk')");
                t.HasCheckConstraint("ck_messages_notice_target", "(notice IS NOT NULL AND notice IN ('added', 'removed')) = (notice_target_id IS NOT NULL)");
                t.HasCheckConstraint("ck_messages_sticker", "sticker IS NULL OR (body = '' AND notice IS NULL)");
                t.HasCheckConstraint("ck_messages_sealed", "(key_number IS NULL) = (device_id IS NULL) AND (ciphertext IS NULL) = (signature IS NULL) AND (ciphertext IS NULL OR (key_number IS NOT NULL AND body = '' AND sticker IS NULL AND notice IS NULL))");
                t.HasCheckConstraint("ck_messages_times", "(edited_at IS NULL OR edited_at >= created_at) AND (deleted_at IS NULL OR deleted_at >= created_at) AND (expires_at IS NULL OR expires_at > created_at)");
            });
            e.Property(x => x.Body).HasMaxLength(Chat.MessageEndpoints.MaxUnits);
            e.Property(x => x.Notice).HasConversion(Named<NoticeKind>()).HasMaxLength(20);
            e.Property(x => x.Sticker).HasMaxLength(Chat.Stickers.MaxCodeLength);
            // Constant defaults, so adding the columns to a table of millions of messages changes no row.
            e.Property(x => x.Mentions).HasDefaultValueSql("'{}'");
            e.Property(x => x.MentionsAll).HasDefaultValue(false);
            e.Property(x => x.Revision).HasDefaultValue(0);
            // Order inside a conversation, and "this device already sent this one".
            e.HasIndex(x => new { x.ConversationId, x.Seq }).IsUnique();
            // Disappearing messages: the job finds those that are due without a scan.
            e.HasIndex(x => x.ExpiresAt).HasFilter("expires_at IS NOT NULL");
            e.HasIndex(x => new { x.SenderId, x.ClientId }).IsUnique();
            // What a pin or an upload must point at: a message of its own conversation (their foreign keys name both).
            e.HasAlternateKey(x => new { x.Id, x.ConversationId });
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.SenderId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.NoticeTargetId).OnDelete(DeleteBehavior.Restrict);
            // ReplyToId is deliberately not a key: trimming old messages keeps newer answers to them (see Message.ReplyToId).
        });

        b.Entity<ModerationAction>(e =>
        {
            e.ToTable("moderation_actions", t => t.HasCheckConstraint("ck_moderation_actions_kind", "kind IN ('removed', 'reported')"));
            e.Property(x => x.Kind).HasConversion(Named<ModerationKind>()).HasMaxLength(20);
            e.HasIndex(x => new { x.ActorId, x.At });
            e.HasIndex(x => x.At);
        });

        b.Entity<Report>(e =>
        {
            e.ToTable("reports", t => t.HasCheckConstraint("ck_reports_kind", "kind IN ('message', 'person', 'group')"));
            e.Property(x => x.Kind).HasConversion(Named<ReportKind>()).HasMaxLength(10);
            e.Property(x => x.Note).HasMaxLength(Social.Reports.NoteMaxChars * 8);
            e.HasIndex(x => new { x.ReporterId, x.MessageId }).IsUnique().HasFilter("message_id IS NOT NULL");
            e.HasIndex(x => x.CreatedAt);
        });

        b.Entity<MessageEvent>(e =>
        {
            e.ToTable("message_events", t =>
            {
                t.HasCheckConstraint("ck_message_events_seq", "seq > 0");
                t.HasCheckConstraint("ck_message_events_kind", "kind IN ('created', 'deleted', 'updated')");
            });
            e.HasKey(x => new { x.ConversationId, x.Seq });
            e.Property(x => x.Kind).HasConversion(v => v.ToString().ToLowerInvariant(), v => Enum.Parse<EventKind>(v, true)).HasMaxLength(10);
            e.HasIndex(x => x.MessageId);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Message>().WithMany().HasForeignKey(x => x.MessageId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MessageHide>(e =>
        {
            e.ToTable("message_hides");
            e.HasKey(x => new { x.UserId, x.MessageId });
            // Ending a group looks hides up by message.
            e.HasIndex(x => x.MessageId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Message>().WithMany().HasForeignKey(x => x.MessageId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Attachment>(e =>
        {
            e.ToTable("attachments");
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(Uploads.FileNames.MaxLength);
            e.Property(x => x.Position).HasDefaultValue(0);
            e.Property(x => x.Animated).HasDefaultValue(false);
            // The default is for the version before, which does not write it (OPS-10).
            e.Property(x => x.Sealed).HasDefaultValue(false);
            e.Property(x => x.Kind).HasConversion(Named<AttachmentKind>()).HasMaxLength(10);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.HasIndex(x => x.ConversationId);
            e.HasIndex(x => new { x.MessageId, x.CreatedAt });   // the cleanup of uploads nobody used
            e.HasIndex(x => new { x.MessageId, x.ConversationId });
            e.HasIndex(x => new { x.UploaderId, x.CreatedAt });  // a person's uploads of the last day, for the daily limit
            e.ToTable(t =>
            {
                t.HasCheckConstraint("ck_attachments_kind", "kind IN ('image', 'file', 'video')");
                t.HasCheckConstraint("ck_attachments_size", "size >= 0");
                t.HasCheckConstraint("ck_attachments_picture", "(width IS NULL OR width > 0) AND (height IS NULL OR height > 0)");
                t.HasCheckConstraint("ck_attachments_duration", "duration_ms IS NULL OR duration_ms >= 0");
            });
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UploaderId).OnDelete(DeleteBehavior.Restrict);
            // An upload not yet in a message has none (MATCH SIMPLE skips a null); one that is in a message is in that message's conversation.
            e.HasOne<Message>().WithMany().HasForeignKey(x => new { x.MessageId, x.ConversationId }).HasPrincipalKey(m => new { m.Id, m.ConversationId }).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MessagePin>(e =>
        {
            e.ToTable("message_pins");
            e.HasKey(x => new { x.ConversationId, x.MessageId });
            e.HasIndex(x => new { x.MessageId, x.ConversationId });
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Message>().WithMany().HasForeignKey(x => new { x.MessageId, x.ConversationId }).HasPrincipalKey(m => new { m.Id, m.ConversationId }).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.PinnedBy).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MessageReaction>(e =>
        {
            e.ToTable("message_reactions");
            e.HasKey(x => new { x.MessageId, x.UserId });
            e.Property(x => x.Emoji).HasMaxLength(16);
            e.HasOne<Message>().WithMany().HasForeignKey(x => x.MessageId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<SealedReaction>(e =>
        {
            e.ToTable("sealed_reactions", t => t.HasCheckConstraint("ck_sealed_reactions_sizes",
                $"length(sealed) = {Chat.Reactions.SealedBytes} AND length(signature) = {Chat.Reactions.SignatureBytes} AND key_number > 0"));
            e.HasKey(x => new { x.MessageId, x.UserId });
            // Cascade, unlike the tables beside it: the version before deletes messages without knowing of this one (OPS-10).
            e.HasOne<Message>().WithMany().HasForeignKey(x => x.MessageId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.UserId);
        });

        b.Entity<JoinRequest>(e =>
        {
            e.ToTable("join_requests");
            e.HasKey(x => new { x.ConversationId, x.UserId });
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.RequestedBy).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<GroupBan>(e =>
        {
            e.ToTable("group_bans");
            e.HasKey(x => new { x.ConversationId, x.UserId });
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.BannedBy).OnDelete(DeleteBehavior.Restrict);
        });

        // Postgres convention: snake_case names, whatever the C# property is called.
        foreach (var entity in b.Model.GetEntityTypes())
        {
            foreach (var p in entity.GetProperties())
                p.SetColumnName(Snake(p.Name));
            foreach (var k in entity.GetKeys()) k.SetName(Snake(k.GetName() ?? ""));
            foreach (var fk in entity.GetForeignKeys())
                fk.SetConstraintName($"fk_{entity.GetTableName()}_{Snake(fk.Properties[0].Name)}");
            foreach (var ix in entity.GetIndexes())
                ix.SetDatabaseName($"ix_{entity.GetTableName()}_{string.Join('_', ix.Properties.Select(p => Snake(p.Name)))}");
        }
    }

    /// <summary>A list of codes as SQL text for a check constraint: 'a', 'b'. The codes are the code's own constants, so a new one is one change.</summary>
    private static string Codes(IEnumerable<string> codes) => string.Join(", ", codes.Select(c => $"'{c}'"));

    /// <summary>An enum stored as its name in snake_case ("files_trimmed"), so a row reads in a plain query; a check constraint names the values.</summary>
    private static Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<T, string> Named<T>() where T : struct, Enum =>
        new(v => Snake(v.ToString()), v => Enum.Parse<T>(v.Replace("_", ""), true));

    private static string Snake(string name) =>
        System.Text.RegularExpressions.Regex.Replace(name, "(?<=[a-z0-9])([A-Z])", "_$1").ToLowerInvariant();
}
