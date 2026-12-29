using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Npgsql;

namespace Gom.Web.Auth;

/// <summary>Invites, sign-up through an invite, password-reset links, and the owner's lists.</summary>
public static class LinkEndpoints
{
    public sealed record JoinRequest(string? GomId, string? Password, string? DisplayName, bool AcceptTerms = false, bool AcceptTransfer = false, string? TermsVersion = null);
    public sealed record ResetRequest(string? Password, string? Code = null);
    public sealed record ResetLinkRequest(bool TurnOffTwoStep = false);

    /// <summary>
    /// Where a page sends a link's secret. The link carries it after "#", which a browser never sends; the page reads it there
    /// and puts it in this header, so it is in no address a server or a proxy writes down (INV-14).
    /// </summary>
    public const string LinkHeader = "Gom-Link";

    public static void MapLinks(this IEndpointRouteBuilder app)
    {
        var owner = app.MapGroup("/api").RequireAuthorization("Owner");
        owner.MapPost("/invites", CreateInvite);
        owner.MapGet("/invites", ListInvites);
        owner.MapDelete("/invites/{id:guid}", RevokeInvite);
        owner.MapGet("/users", ListUsers);
        owner.MapPost("/users/{gomId}/reset-link", CreateReset);

        app.MapGet("/api/join", PeekInvite);
        app.MapPost("/api/join", Join);
        app.MapGet("/api/reset", PeekReset);
        app.MapPost("/api/reset", Reset);
    }

    // The same answer for a link that never existed, ran out, was used or was revoked: no hints.
    private static IResult InvalidLink() => Results.Json(new { error = "invalid_link" }, statusCode: StatusCodes.Status404NotFound);

    internal static IResult Rejected(PasswordProblem problem) => Results.BadRequest(new
    {
        error = problem switch
        {
            PasswordProblem.TooShort => "password_too_short",
            PasswordProblem.TooLong => "password_too_long",
            PasswordProblem.HasName => "password_has_name",
            _ => "password_too_common",
        },
    });

    private static IQueryable<OneTimeLink> Live(GomDbContext db, string? token, LinkKind kind, DateTimeOffset now)
    {
        var hash = Tokens.Hash(token ?? "");
        return kind == LinkKind.Invite
            // An invite works for several people: until it expires, is revoked, or has let in as many as it may.
            ? db.Links.Where(l => l.TokenHash == hash && l.Kind == kind && l.RevokedAt == null && l.ExpiresAt > now && (l.MaxUses == null || l.Uses < l.MaxUses))
            : db.Links.Where(l => l.TokenHash == hash && l.Kind == kind && l.ConsumedAt == null && l.RevokedAt == null && l.ExpiresAt > now);
    }

    /// <summary>Marks a reset link used, but only if it is still live: of two people racing, exactly one gets 1 here.</summary>
    private static Task<int> Consume(GomDbContext db, Guid linkId, Guid userId, DateTimeOffset now, CancellationToken ct) =>
        db.Links.Where(l => l.Id == linkId && l.ConsumedAt == null && l.RevokedAt == null && l.ExpiresAt > now)
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.ConsumedAt, now), ct);

    /// <summary>
    /// Takes one use of an invite, only if it is still live and has one left: of ten people racing for the last use of a link, exactly one
    /// gets 1 here, in a single statement, so a counter read and then written could never let an eleventh in.
    /// </summary>
    private static Task<int> TakeUse(GomDbContext db, Guid linkId, DateTimeOffset now, CancellationToken ct) =>
        db.Links.Where(l => l.Id == linkId && l.RevokedAt == null && l.ExpiresAt > now && (l.MaxUses == null || l.Uses < l.MaxUses))
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.Uses, l => l.Uses + 1), ct);

    // ---- the owner

    public sealed record InviteRequest(int? Days = null, int? Uses = null, Guid? Group = null);

    /// <summary>Most days and most people an invite may be made for.</summary>
    public const int MaxInviteDays = 30, MaxInviteUses = 100;

    /// <summary>
    /// A link the owner can hand to several people. It works until it expires (1 to 30 days), is revoked, or has let in as many as chosen
    /// (1 to 100, or 0 for any number). Without a choice: the configured days and number of people. With a group the owner leads or is a
    /// deputy of, whoever joins is added to it too (the testers' link, or "join and land in the family group").
    /// </summary>
    private static async Task<IResult> CreateInvite(InviteRequest? request, HttpContext http, GomDbContext db, TimeProvider clock, IOptions<AuthOptions> options, CancellationToken ct)
    {
        var days = request?.Days ?? options.Value.InviteDays;
        var uses = request?.Uses ?? options.Value.InviteMaxUses;
        if (days is < 1 or > MaxInviteDays || uses is < 0 or > MaxInviteUses) return Results.BadRequest(new { error = "invalid_invite" });
        if (request?.Group is { } group && !await Social.GroupAdmission.OwnerMayAddTo(db, group, GomClaims.User(http.User), ct))
            return Results.BadRequest(new { error = "invalid_invite" });

        var now = clock.GetUtcNow();
        var issued = Tokens.New();
        var link = new OneTimeLink
        {
            Id = Guid.NewGuid(), Kind = LinkKind.Invite, TokenHash = issued.Hash, CreatedBy = GomClaims.User(http.User),
            CreatedAt = now, ExpiresAt = now.AddDays(days), MaxUses = uses == 0 ? null : uses, GroupId = request?.Group,
        };
        db.Links.Add(link);
        await db.SaveChangesAsync(ct);
        return Results.Ok(new { id = link.Id, token = issued.Token, path = "/join/#" + issued.Token, expiresAt = link.ExpiresAt, maxUses = link.MaxUses });
    }

    private static async Task<IResult> ListInvites(GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var rows = await db.Links.Where(l => l.Kind == LinkKind.Invite).OrderByDescending(l => l.CreatedAt)
            .Select(l => new { l.Id, l.CreatedAt, l.ExpiresAt, l.RevokedAt, l.MaxUses, l.Uses,
                Group = db.Conversations.Where(c => c.Id == l.GroupId).Select(c => new { id = c.Id, title = c.Title }).FirstOrDefault() }).ToListAsync(ct);
        var ids = rows.Select(r => r.Id).ToList();
        var joined = await (from u in db.InviteUses where ids.Contains(u.LinkId)
                            join p in db.Users on u.UserId equals p.Id
                            orderby u.UsedAt
                            select new { u.LinkId, p.GomId, p.DisplayName, u.UsedAt }).ToListAsync(ct);
        return Results.Ok(rows.Select(r => new
        {
            id = r.Id, createdAt = r.CreatedAt, expiresAt = r.ExpiresAt, uses = r.Uses, maxUses = r.MaxUses, group = r.Group,
            // revoked beats the rest: the owner's choice is what they want to see
            status = r.RevokedAt is not null ? "revoked" : r.ExpiresAt <= now ? "expired" : r.MaxUses is { } max && r.Uses >= max ? "full" : "active",
            members = joined.Where(j => j.LinkId == r.Id).Select(j => new { gomId = j.GomId, displayName = j.DisplayName, usedAt = j.UsedAt }),
        }));
    }

    private static async Task<IResult> RevokeInvite(Guid id, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        // Only a link that still works can be revoked; one that is used up or has expired has nothing left to take away.
        var revoked = await db.Links.Where(l => l.Id == id && l.Kind == LinkKind.Invite && l.RevokedAt == null && l.ExpiresAt > now && (l.MaxUses == null || l.Uses < l.MaxUses))
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.RevokedAt, now), ct);
        return revoked == 0 ? Results.NotFound() : Results.NoContent();
    }

    private static async Task<IResult> ListUsers(GomDbContext db, CancellationToken ct) =>
        Results.Ok(await db.Users.Where(u => u.RequestedAt == null).OrderBy(u => u.CreatedAt)   // requests to join have their own list
            .Select(u => new { gomId = u.GomId, displayName = u.DisplayName, isOwner = u.IsOwner, disabled = u.DisabledAt != null, deleted = u.DeletedAt != null, createdAt = u.CreatedAt })
            .ToListAsync(ct));

    private static async Task<IResult> CreateReset(string gomId, ResetLinkRequest? request, HttpContext http, GomDbContext db, TimeProvider clock, IOptions<AuthOptions> options, AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        var id = gomId.Trim().ToLowerInvariant();
        var target = await db.Users.Usable().Where(u => u.GomId == id).Select(u => new { u.Id, u.IsOwner }).SingleOrDefaultAsync(ct);
        if (target is null) return Results.NotFound();
        // A session of the owner's left open must not become the account: the server command turns the owner's two-step off.
        if (target.IsOwner && request?.TurnOffTwoStep == true) return Results.BadRequest(new { error = "owner_two_step" });

        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var (token, link) = await IssueReset(db, target.Id, GomClaims.User(http.User), now, TimeSpan.FromHours(options.Value.ResetHours), request?.TurnOffTwoStep == true, ct);
        await tx.CommitAsync(ct);
        log.Write("reset_link_made", "ok", target.Id);
        var maker = GomClaims.Session(http.User);
        var devices = await notices.Devices(target.Id, maker, now, ct);
        notices.Tell(await notices.Add(target.Id, AccountEvent.ResetLink, maker, now, ct), devices);
        return Results.Ok(new { token, path = ResetPath(token), expiresAt = link.ExpiresAt });
    }

    private static string ResetPath(string token) => "/reset/#" + token;

    /// <summary>
    /// Makes a reset link for one person. One live link per person: a new one cancels the old. Call it in a transaction: the person
    /// is locked, or of two made at once neither would see the other's to cancel it.
    /// </summary>
    private static async Task<(string Token, OneTimeLink Link)> IssueReset(GomDbContext db, Guid target, Guid maker, DateTimeOffset now,
        TimeSpan lasts, bool turnOffTwoStep, CancellationToken ct)
    {
        await Locks.Person(db, target, ct);
        await db.Links.Where(l => l.Kind == LinkKind.Reset && l.TargetUserId == target && l.ConsumedAt == null && l.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(l => l.RevokedAt, now), ct);
        var issued = Tokens.New();
        var link = new OneTimeLink
        {
            Id = Guid.NewGuid(), Kind = LinkKind.Reset, TokenHash = issued.Hash, CreatedBy = maker,
            TargetUserId = target, CreatedAt = now, ExpiresAt = now.Add(lasts), TurnsOffTwoStep = turnOffTwoStep,
        };
        db.Links.Add(link);
        await db.SaveChangesAsync(ct);
        return (issued.Token, link);
    }

    /// <summary>
    /// The server command for an owner who cannot sign in (ACC-32): a reset link for the owner alone, short-lived, with two-step left
    /// on. What it returns is for the command's own output; nothing of the link goes to the log.
    /// </summary>
    public static async Task<string> OwnerResetFromCommand(GomDbContext db, AccountNotices notices, AuthOptions options, DateTimeOffset now, AuthLog log, CancellationToken ct)
    {
        var owner = await db.Users.Usable().Where(u => u.IsOwner).Select(u => (Guid?)u.Id).SingleOrDefaultAsync(ct);
        if (owner is not { } id) return "There is no owner account yet.";
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var (token, _) = await IssueReset(db, id, id, now, TimeSpan.FromMinutes(options.OwnerResetMinutes), turnOffTwoStep: false, ct);
        // Shown in Gom to whoever is signed in; no server is running here to send a notification.
        await notices.Add(id, AccountEvent.ResetLink, null, now, ct);
        await tx.CommitAsync(ct);
        log.Write("reset_link_made", "ok", id);
        return $"Open this after your Gom's address within {options.OwnerResetMinutes} minutes. It works once:\n{ResetPath(token)}";
    }

    // ---- sign-up through an invite

    private static async Task<IResult> PeekInvite([FromHeader(Name = LinkHeader)] string? token, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var invitedBy = await Live(db, token, LinkKind.Invite, clock.GetUtcNow())
            .Select(l => db.Users.Where(u => u.Id == l.CreatedBy).Select(u => u.DisplayName).First()).SingleOrDefaultAsync(ct);
        return invitedBy is null ? InvalidLink() : Results.Ok(new { invitedBy });
    }

    private static async Task<IResult> Join([FromHeader(Name = LinkHeader)] string? token, JoinRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, TimeProvider clock, IOptions<AuthOptions> options, IOptions<ChatOptions> chat, LiveDelivery live,
        ConnectionRegistry sockets, AuthLog log, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var link = await Live(db, token, LinkKind.Invite, now).SingleOrDefaultAsync(ct);
        if (link is null) return InvalidLink();

        if (request.GomId is null || request.Password is null) return Results.BadRequest(new { error = "missing_fields" });
        var gomId = request.GomId.Trim().ToLowerInvariant();
        if (!GomId.IsValid(gomId)) return Results.BadRequest(new { error = "invalid_gom_id" });
        var problem = PasswordPolicy.Check(request.Password, gomId, twoStep: false);
        if (problem != PasswordProblem.None) return Rejected(problem);
        var displayName = DisplayName.Normalize(request.DisplayName, gomId);
        if (displayName is null) return Results.BadRequest(new { error = "invalid_display_name" });

        if (Terms.Refused(request.AcceptTerms, request.AcceptTransfer, request.TermsVersion) is { } unticked) return unticked;

        var password = request.Password;
        var hash = await limiter.RunAsync(() => (Hash: passwords.Hash(password), Ok: true));
        if (hash is null) return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var user = new User { Id = Guid.NewGuid(), GomId = gomId, DisplayName = displayName, PasswordHash = hash.Value.Hash, CreatedAt = now };
        Terms.Accepted(user, now);
        db.Users.Add(user);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Results.Json(new { error = "id_taken" }, statusCode: StatusCodes.Status409Conflict);
        }

        // Someone else may have taken the last use since we looked: then nothing of ours is kept.
        if (await TakeUse(db, link.Id, now, ct) == 0) return InvalidLink();
        db.InviteUses.Add(new InviteUse { LinkId = link.Id, UserId = user.Id, UsedAt = now });

        // Tries made at this ID before anyone had it are not this person's.
        await db.SignInCounts.Where(c => c.GomId == gomId).ExecuteDeleteAsync(ct);

        // Whoever invited you is your first friend.
        var (low, high) = Friendship.Order(link.CreatedBy, user.Id);
        db.Friendships.Add(new Friendship
        {
            UserLow = low, UserHigh = high, RequestedBy = link.CreatedBy, Status = FriendStatus.Accepted, CreatedAt = now, AcceptedAt = now,
        });

        var started = NewSession.Start(http, db, user.Id, now, options.Value);
        await db.SaveChangesAsync(ct);
        await Chat.Announcements.JoinAsync(db, user.Id, clock, ct);
        // The invite's group, if it still can take them; the account is made either way.
        var added = link.GroupId is { } group ? await Social.GroupAdmission.AdmitFromOwnerAsync(db, group, link.CreatedBy, user.Id, now, chat.Value.MaxGroupMembers, ct) : null;
        await tx.CommitAsync(ct);
        log.Write("sign_in", "ok", user.Id, "invite");
        await NewSession.EndHeld(http, db, sockets, log, now, ct);
        await DeviceCookie.Remember(http, db, user.Id, now, ct);

        SessionCookie.Set(http.Response, started.Token, started.Expires);
        // Whoever invited sees the new friend without opening Gom again (CON-12).
        live.FriendsChanged([link.CreatedBy]);
        if (added is not null)
        {
            live.ConversationsChanged(await db.Members.Where(m => m.ConversationId == added.ConversationId).Select(m => m.UserId).ToListAsync(ct));
            await Notices.Publish(db, live, added, ct);
        }
        return Results.Ok(new { id = user.Id, gomId = user.GomId, displayName = user.DisplayName, isOwner = false, group = added?.ConversationId });
    }

    // ---- password reset

    private static IQueryable<ResetTarget> FindReset(GomDbContext db, string? token, DateTimeOffset now) =>
        Live(db, token, LinkKind.Reset, now)
            .Join(db.Users.Unlocked(), l => l.TargetUserId, u => u.Id, (l, u) => new ResetTarget(l.Id, u.Id, u.GomId, u.DisplayName, u.TwoStepKey != null && !l.TurnsOffTwoStep));

    /// <param name="KeepsTwoStep">Two-step is on and this link leaves it on: saving the password then takes a code too.</param>
    private sealed record ResetTarget(Guid LinkId, Guid UserId, string GomId, string DisplayName, bool KeepsTwoStep);

    private static async Task<IResult> PeekReset([FromHeader(Name = LinkHeader)] string? token, GomDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var found = await FindReset(db, token, clock.GetUtcNow()).SingleOrDefaultAsync(ct);
        return found is null ? InvalidLink() : Results.Ok(new { gomId = found.GomId, displayName = found.DisplayName, twoStep = found.KeepsTwoStep });
    }

    private static async Task<IResult> Reset([FromHeader(Name = LinkHeader)] string? token, ResetRequest request, HttpContext http, GomDbContext db, PasswordService passwords,
        HashLimiter limiter, SignInThrottle throttle, ConnectionRegistry sockets, TwoStepKeys keys, TimeProvider clock, IOptions<AuthOptions> options,
        AuthLog log, AccountNotices notices, CancellationToken ct)
    {
        var now = clock.GetUtcNow();
        var found = await FindReset(db, token, now).SingleOrDefaultAsync(ct);
        if (found is null) return InvalidLink();

        if (request.Password is null) return Results.BadRequest(new { error = "missing_fields" });
        var problem = PasswordPolicy.Check(request.Password, found.GomId, twoStep: found.KeepsTwoStep);
        if (problem != PasswordProblem.None) return Rejected(problem);

        var password = request.Password;
        var hash = await limiter.RunAsync(() => (Hash: passwords.Hash(password), Ok: true));
        if (hash is null) return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);

        // Two-step stays on, so a code is asked, counted per link: wrong ones at sign-in must not close this way back in (ACC-6).
        SignInAttempts.Attempt? attempt = null;
        if (found.KeepsTwoStep)
        {
            if (string.IsNullOrWhiteSpace(request.Code)) return Results.BadRequest(new { error = "code_required" });
            var (refused, begun) = await SignInAttempts.Begin(http, db, throttle, clock, found.GomId, "reset:" + found.LinkId, ct);
            if (refused is not null) { log.Write("password_reset", "held", found.UserId, "reset_link"); return refused; }
            attempt = begun;
        }

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (await Consume(db, found.LinkId, found.UserId, now, ct) == 0) return InvalidLink();

        string? backup = null;
        if (attempt is not null)
        {
            var taken = await TwoStepEndpoints.Take(db, keys, found.UserId, request.Code, now, ct);
            if (!taken.Ok)
            {
                log.Write("password_reset", "wrong_code", found.UserId, "reset_link");
                return Results.BadRequest(new { error = "invalid_code" });   // nothing is committed: the link stays unused
            }
            backup = taken.NextBackup;
        }
        // Read before they are signed out, so they can still be told; this browser's own session is the one being replaced.
        var devices = await notices.Devices(found.UserId, await NewSession.Held(http, db, ct), now, ct);
        await db.Users.Where(u => u.Id == found.UserId).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, hash.Value.Hash), ct);
        var turnedOff = false;
        if (!found.KeepsTwoStep)   // the owner chose so, for someone who lost the phone and the backup code; or it was never on
            turnedOff = 0 < await db.Users.Where(u => u.Id == found.UserId && u.TwoStepKey != null).ExecuteUpdateAsync(s => s.SetProperty(u => u.TwoStepKey, (byte[]?)null)
                .SetProperty(u => u.TwoStepLastStep, 0L).SetProperty(u => u.TwoStepBackupHash, (byte[]?)null), ct);
        // Whoever held the old password, on whatever device, is signed out.
        await db.Sessions.Where(s => s.UserId == found.UserId && s.RevokedAt == null).ExecuteUpdateAsync(s => s.SetProperty(x => x.RevokedAt, now), ct);
        await DeviceCookie.ForgetOthers(http, db, found.UserId, ct);
        var started = NewSession.Start(http, db, found.UserId, now, options.Value);
        await db.SaveChangesAsync(ct);
        // The owner's link is the way back in: every count for the account starts again, in this transaction, so a lost
        // connection cannot spend the link and leave sign-in closed.
        await db.SignInCounts.Where(c => c.GomId == found.GomId).ExecuteDeleteAsync(ct);
        var told = new List<AccountNotice> { await notices.Add(found.UserId, AccountEvent.PasswordReset, started.Id, now, ct) };
        if (turnedOff) told.Add(await notices.Add(found.UserId, AccountEvent.TwoStepOff, started.Id, now, ct));
        await tx.CommitAsync(ct);
        foreach (var notice in told) notices.Tell(notice, devices);

        sockets.CloseUser(found.UserId);
        log.Write("password_reset", "ok", found.UserId, "reset_link");
        if (turnedOff) log.Write("two_step_off", "ok", found.UserId, "reset_link");
        log.Write("session_ended", "password_reset", found.UserId);
        await NewSession.EndHeld(http, db, sockets, log, now, ct);   // the browser may have held someone else's
        throttle.Succeeded(found.GomId);
        await DeviceCookie.Remember(http, db, found.UserId, now, ct);
        SessionCookie.Set(http.Response, started.Token, started.Expires);
        var isOwner = await db.Users.Where(u => u.Id == found.UserId).Select(u => u.IsOwner).SingleAsync(ct);
        return Results.Ok(new { id = found.UserId, gomId = found.GomId, displayName = found.DisplayName, isOwner, backupCode = backup });
    }
}
