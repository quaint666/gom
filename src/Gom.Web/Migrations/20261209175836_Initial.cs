using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Gom.Web.Migrations
{
    /// <inheritdoc />
    public partial class Initial : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterDatabase()
                .Annotation("Npgsql:PostgresExtension:pg_trgm", ",,")
                .Annotation("Npgsql:PostgresExtension:unaccent", ",,");

            migrationBuilder.CreateTable(
                name: "contact_messages",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    body = table.Column<string>(type: "character varying(16000)", maxLength: 16000, nullable: false),
                    reply_to = table.Column<string>(type: "character varying(1600)", maxLength: 1600, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_contact_messages", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "site_settings",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false),
                    open_sign_up = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_site_settings", x => x.id);
                    table.CheckConstraint("ck_site_settings_one_row", "id = 1");
                });

            migrationBuilder.CreateTable(
                name: "users",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    gom_id = table.Column<string>(type: "text", nullable: false),
                    display_name = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: false),
                    password_hash = table.Column<string>(type: "text", nullable: false),
                    is_owner = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    disabled_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    deleted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    share_read_receipts = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    avatar_id = table.Column<Guid>(type: "uuid", nullable: true),
                    cover_id = table.Column<Guid>(type: "uuid", nullable: true),
                    about = table.Column<string>(type: "character varying(800)", maxLength: 800, nullable: true),
                    language = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: false, defaultValue: "vi"),
                    palette = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "ngoc"),
                    pattern = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false, defaultValue: "plain"),
                    requested_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    refused_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    request_note = table.Column<string>(type: "character varying(800)", maxLength: 800, nullable: true),
                    two_step_key = table.Column<byte[]>(type: "bytea", nullable: true),
                    two_step_last_step = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_users", x => x.id);
                    table.CheckConstraint("ck_users_deleted", "deleted_at IS NULL OR (disabled_at IS NOT NULL AND NOT is_owner)");
                    table.CheckConstraint("ck_users_gom_id", "gom_id ~ '^[a-z0-9_]{3,20}$'");
                    table.CheckConstraint("ck_users_language", "language IN ('vi', 'en')");
                    table.CheckConstraint("ck_users_name", "btrim(display_name) <> ''");
                    table.CheckConstraint("ck_users_palette", "palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");
                    table.CheckConstraint("ck_users_pattern", "pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");
                    table.CheckConstraint("ck_users_refused", "refused_at IS NULL OR requested_at IS NOT NULL");
                    table.CheckConstraint("ck_users_request", "requested_at IS NULL OR NOT is_owner");
                    table.ForeignKey(
                        name: "fk_users_deleted_by",
                        column: x => x.deleted_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "blocks",
                columns: table => new
                {
                    blocker_id = table.Column<Guid>(type: "uuid", nullable: false),
                    blocked_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_blocks", x => new { x.blocker_id, x.blocked_id });
                    table.CheckConstraint("ck_blocks_not_self", "blocker_id <> blocked_id");
                    table.ForeignKey(
                        name: "fk_blocks_blocked_id",
                        column: x => x.blocked_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_blocks_blocker_id",
                        column: x => x.blocker_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "conversations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    direct_key = table.Column<string>(type: "character varying(73)", maxLength: 73, nullable: true),
                    title = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_seq = table.Column<long>(type: "bigint", nullable: false),
                    last_message_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    join_approval = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    palette = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    pattern = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    disappear_seconds = table.Column<int>(type: "integer", nullable: true),
                    avatar_id = table.Column<Guid>(type: "uuid", nullable: true),
                    closed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_conversations", x => x.id);
                    table.CheckConstraint("ck_conversations_direct_key", "(kind = 'direct') = (direct_key IS NOT NULL)");
                    table.CheckConstraint("ck_conversations_disappear", "disappear_seconds IS NULL OR disappear_seconds > 0");
                    table.CheckConstraint("ck_conversations_kind", "kind IN ('direct', 'group', 'announce')");
                    table.CheckConstraint("ck_conversations_last_seq", "last_seq >= 0");
                    table.CheckConstraint("ck_conversations_palette", "palette IS NULL OR palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");
                    table.CheckConstraint("ck_conversations_pattern", "pattern IS NULL OR pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");
                    table.CheckConstraint("ck_conversations_title", "title IS NULL OR btrim(title) <> ''");
                    table.ForeignKey(
                        name: "fk_conversations_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "friendships",
                columns: table => new
                {
                    user_low = table.Column<Guid>(type: "uuid", nullable: false),
                    user_high = table.Column<Guid>(type: "uuid", nullable: false),
                    requested_by = table.Column<Guid>(type: "uuid", nullable: false),
                    status = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    accepted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_friendships", x => new { x.user_low, x.user_high });
                    table.CheckConstraint("ck_friendships_accepted", "(status = 'accepted') = (accepted_at IS NOT NULL)");
                    table.CheckConstraint("ck_friendships_order", "user_low < user_high");
                    table.CheckConstraint("ck_friendships_requester", "requested_by IN (user_low, user_high)");
                    table.CheckConstraint("ck_friendships_status", "status IN ('pending', 'accepted')");
                    table.ForeignKey(
                        name: "fk_friendships_requested_by",
                        column: x => x.requested_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_friendships_user_high",
                        column: x => x.user_high,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_friendships_user_low",
                        column: x => x.user_low,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sessions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    token_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    device_label = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sessions", x => x.id);
                    table.CheckConstraint("ck_sessions_expiry", "expires_at >= created_at");
                    table.CheckConstraint("ck_sessions_token", "length(token_hash) = 32");
                    table.ForeignKey(
                        name: "fk_sessions_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sticker_packs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    maker_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    removed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    standard = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_packs", x => x.id);
                    table.ForeignKey(
                        name: "fk_sticker_packs_maker_id",
                        column: x => x.maker_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "conversation_members",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    joined_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    last_read_seq = table.Column<long>(type: "bigint", nullable: false),
                    joined_seq = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L),
                    role = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false, defaultValue: "member"),
                    muted = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    muted_until = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    pinned_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    pin_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    delivered_seq = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L),
                    own_palette = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    own_pattern = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: true),
                    words_hidden = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    marked_unread = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    hidden_seq = table.Column<long>(type: "bigint", nullable: true),
                    cleared_seq = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_conversation_members", x => new { x.conversation_id, x.user_id });
                    table.CheckConstraint("ck_conversation_members_cleared", "cleared_seq >= 0");
                    table.CheckConstraint("ck_conversation_members_delivered", "delivered_seq >= 0");
                    table.CheckConstraint("ck_conversation_members_joined", "joined_seq >= 0");
                    table.CheckConstraint("ck_conversation_members_mute", "NOT (muted AND muted_until IS NOT NULL)");
                    table.CheckConstraint("ck_conversation_members_palette", "own_palette IS NULL OR own_palette IN ('ngoc', 'la', 'troi', 'man', 'nghe')");
                    table.CheckConstraint("ck_conversation_members_pattern", "own_pattern IS NULL OR own_pattern IN ('plain', 'men', 'tiles', 'terrazzo', 'chanh', 'nonla', 'banhchung', 'drum', 'lotus', 'blossom', 'dao', 'rice')");
                    table.CheckConstraint("ck_conversation_members_pin", "pinned_at IS NOT NULL OR pin_order = 0");
                    table.CheckConstraint("ck_conversation_members_read", "last_read_seq >= 0");
                    table.CheckConstraint("ck_conversation_members_role", "role IN ('member', 'deputy', 'leader')");
                    table.ForeignKey(
                        name: "fk_conversation_members_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_conversation_members_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "group_bans",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    banned_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_group_bans", x => new { x.conversation_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_group_bans_banned_by",
                        column: x => x.banned_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_group_bans_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_group_bans_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "join_requests",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    requested_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_join_requests", x => new { x.conversation_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_join_requests_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_join_requests_requested_by",
                        column: x => x.requested_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_join_requests_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "messages",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false),
                    sender_id = table.Column<Guid>(type: "uuid", nullable: false),
                    client_id = table.Column<Guid>(type: "uuid", nullable: false),
                    reply_to_id = table.Column<Guid>(type: "uuid", nullable: true),
                    body = table.Column<string>(type: "character varying(16000)", maxLength: 16000, nullable: false),
                    sticker = table.Column<string>(type: "character varying(48)", maxLength: 48, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    edited_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    notice = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    notice_target_id = table.Column<Guid>(type: "uuid", nullable: true),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    mentions = table.Column<Guid[]>(type: "uuid[]", nullable: false, defaultValueSql: "'{}'"),
                    mentions_all = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_messages", x => x.id);
                    table.UniqueConstraint("ak_messages_id_conversation_id", x => new { x.id, x.conversation_id });
                    table.CheckConstraint("ck_messages_notice", "notice IS NULL OR notice IN ('added', 'removed', 'left', 'renamed', 'files_trimmed', 'messages_trimmed', 'restyled', 'call', 'disappearing', 'pictured')");
                    table.CheckConstraint("ck_messages_notice_target", "(notice IS NOT NULL AND notice IN ('added', 'removed')) = (notice_target_id IS NOT NULL)");
                    table.CheckConstraint("ck_messages_seq", "seq > 0");
                    table.CheckConstraint("ck_messages_sticker", "sticker IS NULL OR (body = '' AND notice IS NULL)");
                    table.CheckConstraint("ck_messages_times", "(edited_at IS NULL OR edited_at >= created_at) AND (deleted_at IS NULL OR deleted_at >= created_at) AND (expires_at IS NULL OR expires_at > created_at)");
                    table.ForeignKey(
                        name: "fk_messages_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_messages_notice_target_id",
                        column: x => x.notice_target_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_messages_sender_id",
                        column: x => x.sender_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "one_time_links",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    token_hash = table.Column<byte[]>(type: "bytea", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    target_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    consumed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    max_uses = table.Column<int>(type: "integer", nullable: true),
                    uses = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    group_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_one_time_links", x => x.id);
                    table.CheckConstraint("ck_links_group", "group_id IS NULL OR kind = 'invite'");
                    table.CheckConstraint("ck_links_kind", "kind IN ('invite', 'reset')");
                    table.CheckConstraint("ck_links_target", "(kind = 'reset') = (target_user_id IS NOT NULL)");
                    table.CheckConstraint("ck_links_token", "length(token_hash) = 32");
                    table.CheckConstraint("ck_links_uses", "uses >= 0 AND (max_uses IS NULL OR (max_uses >= 1 AND uses <= max_uses))");
                    table.ForeignKey(
                        name: "fk_one_time_links_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_one_time_links_group_id",
                        column: x => x.group_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_one_time_links_target_user_id",
                        column: x => x.target_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "fcm_devices",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    token = table.Column<string>(type: "character varying(1024)", maxLength: 1024, nullable: false),
                    level = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_fcm_devices", x => x.id);
                    table.CheckConstraint("ck_fcm_level", "level IN ('name', 'nothing', 'words')");
                    table.ForeignKey(
                        name: "fk_fcm_devices_session_id",
                        column: x => x.session_id,
                        principalTable: "sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "push_subscriptions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    endpoint = table.Column<string>(type: "character varying(1024)", maxLength: 1024, nullable: false),
                    p256dh = table.Column<byte[]>(type: "bytea", nullable: false),
                    auth = table.Column<byte[]>(type: "bytea", nullable: false),
                    level = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_push_subscriptions", x => x.id);
                    table.CheckConstraint("ck_push_keys", "length(p256dh) = 65 AND length(auth) = 16");
                    table.CheckConstraint("ck_push_level", "level IN ('name', 'nothing', 'words')");
                    table.ForeignKey(
                        name: "fk_push_subscriptions_session_id",
                        column: x => x.session_id,
                        principalTable: "sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "custom_stickers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false),
                    content_type = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    deleted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_custom_stickers", x => x.id);
                    table.CheckConstraint("ck_custom_stickers_position", "position >= 0");
                    table.CheckConstraint("ck_custom_stickers_type", "content_type IN ('image/webp', 'image/gif')");
                    table.ForeignKey(
                        name: "fk_custom_stickers_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sticker_pack_hidden",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_hidden", x => new { x.user_id, x.pack_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_hidden_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_hidden_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "sticker_pack_saved",
                columns: table => new
                {
                    pack_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    saved_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sticker_pack_saved", x => new { x.user_id, x.pack_id });
                    table.ForeignKey(
                        name: "fk_sticker_pack_saved_pack_id",
                        column: x => x.pack_id,
                        principalTable: "sticker_packs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_sticker_pack_saved_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "attachments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    uploader_id = table.Column<Guid>(type: "uuid", nullable: false),
                    message_id = table.Column<Guid>(type: "uuid", nullable: true),
                    position = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    content_type = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    animated = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    size = table.Column<long>(type: "bigint", nullable: false),
                    width = table.Column<int>(type: "integer", nullable: true),
                    height = table.Column<int>(type: "integer", nullable: true),
                    duration_ms = table.Column<int>(type: "integer", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    removed_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_attachments", x => x.id);
                    table.CheckConstraint("ck_attachments_duration", "duration_ms IS NULL OR duration_ms >= 0");
                    table.CheckConstraint("ck_attachments_kind", "kind IN ('image', 'file', 'video')");
                    table.CheckConstraint("ck_attachments_picture", "(width IS NULL OR width > 0) AND (height IS NULL OR height > 0)");
                    table.CheckConstraint("ck_attachments_size", "size >= 0");
                    table.ForeignKey(
                        name: "fk_attachments_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_attachments_message_id",
                        columns: x => new { x.message_id, x.conversation_id },
                        principalTable: "messages",
                        principalColumns: new[] { "id", "conversation_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_attachments_uploader_id",
                        column: x => x.uploader_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "calls",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    caller_id = table.Column<Guid>(type: "uuid", nullable: false),
                    callee_id = table.Column<Guid>(type: "uuid", nullable: false),
                    caller_session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    client_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version = table.Column<int>(type: "integer", nullable: false),
                    state = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    outcome = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    answer_session_id = table.Column<Guid>(type: "uuid", nullable: true),
                    answered_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    ended_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    caller_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    callee_seen_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    message_id = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_calls", x => x.id);
                    table.CheckConstraint("ck_calls_outcome", "(state = 'ended') = (outcome IS NOT NULL) AND (outcome IS NULL OR outcome IN ('completed', 'missed', 'declined', 'busy', 'failed'))");
                    table.CheckConstraint("ck_calls_state", "state IN ('ringing', 'active', 'ended')");
                    table.CheckConstraint("ck_calls_two", "caller_id <> callee_id");
                    table.ForeignKey(
                        name: "fk_calls_callee_id",
                        column: x => x.callee_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_calls_caller_id",
                        column: x => x.caller_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_calls_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_calls_message_id",
                        column: x => x.message_id,
                        principalTable: "messages",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "message_events",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    seq = table.Column<long>(type: "bigint", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_message_events", x => new { x.conversation_id, x.seq });
                    table.CheckConstraint("ck_message_events_kind", "kind IN ('created', 'deleted', 'updated')");
                    table.CheckConstraint("ck_message_events_seq", "seq > 0");
                    table.ForeignKey(
                        name: "fk_message_events_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_message_events_message_id",
                        column: x => x.message_id,
                        principalTable: "messages",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "message_hides",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_message_hides", x => new { x.user_id, x.message_id });
                    table.ForeignKey(
                        name: "fk_message_hides_message_id",
                        column: x => x.message_id,
                        principalTable: "messages",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_message_hides_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "message_pins",
                columns: table => new
                {
                    conversation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    pinned_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_message_pins", x => new { x.conversation_id, x.message_id });
                    table.ForeignKey(
                        name: "fk_message_pins_conversation_id",
                        column: x => x.conversation_id,
                        principalTable: "conversations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_message_pins_message_id",
                        columns: x => new { x.message_id, x.conversation_id },
                        principalTable: "messages",
                        principalColumns: new[] { "id", "conversation_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_message_pins_pinned_by",
                        column: x => x.pinned_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "message_reactions",
                columns: table => new
                {
                    message_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    emoji = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_message_reactions", x => new { x.message_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_message_reactions_message_id",
                        column: x => x.message_id,
                        principalTable: "messages",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_message_reactions_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "invite_uses",
                columns: table => new
                {
                    link_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    used_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invite_uses", x => new { x.link_id, x.user_id });
                    table.ForeignKey(
                        name: "fk_invite_uses_link_id",
                        column: x => x.link_id,
                        principalTable: "one_time_links",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_invite_uses_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "call_parties",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    call_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_call_parties", x => x.user_id);
                    table.ForeignKey(
                        name: "fk_call_parties_call_id",
                        column: x => x.call_id,
                        principalTable: "calls",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_call_parties_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                table: "site_settings",
                columns: new[] { "id", "open_sign_up" },
                values: new object[] { 1, false });

            migrationBuilder.CreateIndex(
                name: "ix_attachments_conversation_id",
                table: "attachments",
                column: "conversation_id");

            migrationBuilder.CreateIndex(
                name: "ix_attachments_message_id_conversation_id",
                table: "attachments",
                columns: new[] { "message_id", "conversation_id" });

            migrationBuilder.CreateIndex(
                name: "ix_attachments_message_id_created_at",
                table: "attachments",
                columns: new[] { "message_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_attachments_uploader_id_created_at",
                table: "attachments",
                columns: new[] { "uploader_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_blocks_blocked_id",
                table: "blocks",
                column: "blocked_id");

            migrationBuilder.CreateIndex(
                name: "ix_call_parties_call_id",
                table: "call_parties",
                column: "call_id");

            migrationBuilder.CreateIndex(
                name: "ix_calls_callee_id",
                table: "calls",
                column: "callee_id");

            migrationBuilder.CreateIndex(
                name: "ix_calls_caller_id_client_id",
                table: "calls",
                columns: new[] { "caller_id", "client_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_calls_conversation_id",
                table: "calls",
                column: "conversation_id");

            migrationBuilder.CreateIndex(
                name: "ix_calls_message_id",
                table: "calls",
                column: "message_id");

            migrationBuilder.CreateIndex(
                name: "ix_calls_state",
                table: "calls",
                column: "state",
                filter: "state IN ('ringing', 'active')");

            migrationBuilder.CreateIndex(
                name: "ix_contact_messages_created_at",
                table: "contact_messages",
                column: "created_at");

            migrationBuilder.CreateIndex(
                name: "ix_conversation_members_conversation_id",
                table: "conversation_members",
                column: "conversation_id",
                unique: true,
                filter: "role = 'leader'");

            migrationBuilder.CreateIndex(
                name: "ix_conversation_members_user_id",
                table: "conversation_members",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_conversations_created_by",
                table: "conversations",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_conversations_direct_key",
                table: "conversations",
                column: "direct_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_conversations_kind",
                table: "conversations",
                column: "kind",
                unique: true,
                filter: "kind = 'announce'");

            migrationBuilder.CreateIndex(
                name: "ix_custom_stickers_pack_id_position",
                table: "custom_stickers",
                columns: new[] { "pack_id", "position" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_fcm_devices_session_id",
                table: "fcm_devices",
                column: "session_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_fcm_devices_token",
                table: "fcm_devices",
                column: "token",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_friendships_requested_by",
                table: "friendships",
                column: "requested_by");

            migrationBuilder.CreateIndex(
                name: "ix_friendships_user_high",
                table: "friendships",
                column: "user_high");

            migrationBuilder.CreateIndex(
                name: "ix_group_bans_banned_by",
                table: "group_bans",
                column: "banned_by");

            migrationBuilder.CreateIndex(
                name: "ix_group_bans_user_id",
                table: "group_bans",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_invite_uses_user_id",
                table: "invite_uses",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_join_requests_requested_by",
                table: "join_requests",
                column: "requested_by");

            migrationBuilder.CreateIndex(
                name: "ix_join_requests_user_id",
                table: "join_requests",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_message_events_message_id",
                table: "message_events",
                column: "message_id");

            migrationBuilder.CreateIndex(
                name: "ix_message_hides_message_id",
                table: "message_hides",
                column: "message_id");

            migrationBuilder.CreateIndex(
                name: "ix_message_pins_message_id_conversation_id",
                table: "message_pins",
                columns: new[] { "message_id", "conversation_id" });

            migrationBuilder.CreateIndex(
                name: "ix_message_pins_pinned_by",
                table: "message_pins",
                column: "pinned_by");

            migrationBuilder.CreateIndex(
                name: "ix_message_reactions_user_id",
                table: "message_reactions",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_messages_conversation_id_seq",
                table: "messages",
                columns: new[] { "conversation_id", "seq" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_messages_expires_at",
                table: "messages",
                column: "expires_at",
                filter: "expires_at IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_messages_notice_target_id",
                table: "messages",
                column: "notice_target_id");

            migrationBuilder.CreateIndex(
                name: "ix_messages_sender_id_client_id",
                table: "messages",
                columns: new[] { "sender_id", "client_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_one_time_links_created_by",
                table: "one_time_links",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_one_time_links_group_id",
                table: "one_time_links",
                column: "group_id");

            migrationBuilder.CreateIndex(
                name: "ix_one_time_links_target_user_id",
                table: "one_time_links",
                column: "target_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_one_time_links_token_hash",
                table: "one_time_links",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_push_subscriptions_endpoint",
                table: "push_subscriptions",
                column: "endpoint",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_push_subscriptions_session_id",
                table: "push_subscriptions",
                column: "session_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_sessions_token_hash",
                table: "sessions",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_sessions_user_id",
                table: "sessions",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_hidden_pack_id",
                table: "sticker_pack_hidden",
                column: "pack_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_pack_saved_pack_id",
                table: "sticker_pack_saved",
                column: "pack_id");

            migrationBuilder.CreateIndex(
                name: "ix_sticker_packs_maker_id",
                table: "sticker_packs",
                column: "maker_id");

            migrationBuilder.CreateIndex(
                name: "ix_users_avatar_id",
                table: "users",
                column: "avatar_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_cover_id",
                table: "users",
                column: "cover_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_deleted_by",
                table: "users",
                column: "deleted_by");

            migrationBuilder.CreateIndex(
                name: "ix_users_gom_id",
                table: "users",
                column: "gom_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_is_owner",
                table: "users",
                column: "is_owner",
                unique: true,
                filter: "is_owner");

            migrationBuilder.CreateIndex(
                name: "ix_users_requested_at",
                table: "users",
                column: "requested_at",
                filter: "requested_at IS NOT NULL");

            // What the model cannot say. unaccent() cannot be indexed (it is only stable: its dictionary is looked up by name each time), so this one
            // names its dictionary with the schema the extension is in, is declared immutable, and has a SQL-standard body, which is bound when it
            // is made. A search that finds little then uses the index instead of reading the whole conversation.
            migrationBuilder.Sql("""
                DO $$
                DECLARE s text;
                BEGIN
                  SELECT n.nspname INTO STRICT s FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'unaccent';
                  EXECUTE format('CREATE FUNCTION gom_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT RETURN %I.unaccent(%L::regdictionary, $1)', s, s || '.unaccent');
                END $$;
                """);
            // Words inside messages, found through a trigram index on the unaccented text.
            migrationBuilder.Sql("CREATE INDEX ix_messages_body_trgm ON messages USING gin (gom_unaccent(body) gin_trgm_ops);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "attachments");

            migrationBuilder.DropTable(
                name: "blocks");

            migrationBuilder.DropTable(
                name: "call_parties");

            migrationBuilder.DropTable(
                name: "contact_messages");

            migrationBuilder.DropTable(
                name: "conversation_members");

            migrationBuilder.DropTable(
                name: "custom_stickers");

            migrationBuilder.DropTable(
                name: "fcm_devices");

            migrationBuilder.DropTable(
                name: "friendships");

            migrationBuilder.DropTable(
                name: "group_bans");

            migrationBuilder.DropTable(
                name: "invite_uses");

            migrationBuilder.DropTable(
                name: "join_requests");

            migrationBuilder.DropTable(
                name: "message_events");

            migrationBuilder.DropTable(
                name: "message_hides");

            migrationBuilder.DropTable(
                name: "message_pins");

            migrationBuilder.DropTable(
                name: "message_reactions");

            migrationBuilder.DropTable(
                name: "push_subscriptions");

            migrationBuilder.DropTable(
                name: "site_settings");

            migrationBuilder.DropTable(
                name: "sticker_pack_hidden");

            migrationBuilder.DropTable(
                name: "sticker_pack_saved");

            migrationBuilder.DropTable(
                name: "calls");

            migrationBuilder.DropTable(
                name: "one_time_links");

            migrationBuilder.DropTable(
                name: "sessions");

            migrationBuilder.DropTable(
                name: "sticker_packs");

            migrationBuilder.DropTable(
                name: "messages");

            migrationBuilder.DropTable(
                name: "conversations");

            migrationBuilder.DropTable(
                name: "users");

            migrationBuilder.Sql("DROP FUNCTION gom_unaccent(text);");
        }
    }
}
