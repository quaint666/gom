using Gom.Web;
using Gom.Web.Auth;
using Gom.Web.Chat;
using Gom.Web.Chat.Live;
using Gom.Web.Data;
using Gom.Web.Push;
using Gom.Web.Social;
using Gom.Web.Uploads;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Options;
using Npgsql;

// "--vapid-keys" prints a new key pair for notifications (Push:PublicKey and Push:PrivateKey) and stops; nothing else starts.
if (args.Contains("--vapid-keys"))
{
    var (publicKey, privateKey) = WebPushCrypto.NewVapidKeys();
    Console.WriteLine($"Push__PublicKey={publicKey}");
    Console.WriteLine($"Push__PrivateKey={privateKey}");
    return;
}

var builder = WebApplication.CreateBuilder(args);
// A service wired up wrongly stops the start, everywhere, rather than failing the first request that needs it.
builder.Host.UseDefaultServiceProvider(o => { o.ValidateScopes = true; o.ValidateOnBuild = true; });
var serverLimits = builder.Configuration.GetSection("Server").Get<ServerLimits>() ?? new ServerLimits();
builder.WebHost.ConfigureKestrel(o =>
{
    o.AddServerHeader = false;
    o.Limits.MaxConcurrentConnections = serverLimits.MaxConnections;
    o.Limits.MaxConcurrentUpgradedConnections = serverLimits.MaxSockets;
});

// Numbers about the server for Prometheus, on a port of their own; off unless Metrics__Port is set (Telemetry.cs).
var metricsPort = Telemetry.Port(builder.Configuration["Metrics:Port"]);
if (metricsPort is { } listenOn) builder.AddTelemetry(listenOn);

// Behind a proxy chain the visitor's address and "https" arrive in X-Forwarded-*. ForwardedHeaders:Hops is how many
// proxies sit in front of the app (staging and production: two, so 2). It is 0 by default, so a copy on a laptop
// never believes a header a visitor sends. When it is on, the app must be reachable only through the proxy: callers are
// not checked, the number of hops is what picks the visitor's address out of the header.
var proxyHops = builder.Configuration.GetValue<int?>("ForwardedHeaders:Hops") ?? 0;
if (proxyHops < 0) throw new InvalidOperationException("ForwardedHeaders:Hops must be 0 (no proxy) or a whole number above 0.");
if (proxyHops > 0)
    builder.Services.Configure<ForwardedHeadersOptions>(o =>
    {
        o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        o.ForwardLimit = proxyHops;
        o.KnownProxies.Clear();
        o.KnownIPNetworks.Clear();
    });

// Everything environment-specific comes from configuration, never from code. ConnectionSettings turns GSS encryption off and
// caps the pool unless the setting names a size.
var connectionString = ConnectionSettings.For(builder.Configuration.GetConnectionString("Default")
    ?? throw new InvalidOperationException("ConnectionStrings:Default is not set."));

// EF writes a "fail:" line for every command and save the database refuses, also when the app expects it (two of the same sent
// together) and catches it; a "fail:" line raises an alert. They are kept for debugging: what nothing catches is logged as a failure
// where it ends up (ServerFailures, the socket, the host).
builder.Services.AddDbContext<GomDbContext>(options => options.UseNpgsql(connectionString)
    .ConfigureWarnings(w => w.Log((RelationalEventId.CommandError, LogLevel.Debug), (CoreEventId.SaveChangesFailed, LogLevel.Debug))));

builder.Services.Configure<AuthOptions>(builder.Configuration.GetSection("Auth"));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(new AppReleases(AppReleases.LowestServed));
builder.Services.Configure<ChatOptions>(builder.Configuration.GetSection("Chat"));
builder.Services.AddSingleton<ConnectionRegistry>();
builder.Services.AddSingleton<LiveDelivery>();
builder.Services.AddSingleton<FriendNotices>();
builder.Services.AddSingleton(sp =>
{
    var o = sp.GetRequiredService<IOptions<ChatOptions>>().Value;
    return new Gom.Web.Social.FriendLimiter(new SendLimiter(sp.GetRequiredService<TimeProvider>(), o.FriendRequestBurst, 1.0 / Math.Max(1, o.SecondsBetweenFriendRequests)));
});
builder.Services.AddSingleton<SendLimiter>(sp =>
{
    var o = sp.GetRequiredService<IOptions<ChatOptions>>().Value;
    return new SendLimiter(sp.GetRequiredService<TimeProvider>(), o.SendBurst, o.SendPerSecond);
});
// Checked as the app starts, not as it is built: the migration bundle is made from a host with no settings but a placeholder.
builder.Services.AddOptions<UploadOptions>().Bind(builder.Configuration.GetSection("Uploads"))
    .Validate(o => !string.IsNullOrWhiteSpace(o.Path), "Uploads:Path is required: the folder where pictures and files are kept (Uploads__Path).")
    .ValidateOnStart();
builder.Services.AddSingleton<IBlobStore>(sp => new DiskBlobStore(sp.GetRequiredService<IOptions<UploadOptions>>().Value.Path));
builder.Services.AddSingleton<UploadLimiter>(sp =>
{
    var o = sp.GetRequiredService<IOptions<UploadOptions>>().Value;
    return new UploadLimiter(new SendLimiter(sp.GetRequiredService<TimeProvider>(), o.UploadBurst, o.UploadPerSecond));
});
builder.Services.AddSingleton<UploadMemory>(sp =>
{
    var o = sp.GetRequiredService<IOptions<UploadOptions>>().Value;
    // The container's own limit when it has one (the runtime reads it): pictures may use 35% of it, uploads being received 25%.
    var available = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
    var most = Math.Max(o.MaxFileBytes, o.MaxImageBytes);
    var images = o.MemoryMegabytes > 0 ? o.MemoryMegabytes * 1024L * 1024 : Math.Max(48L * 1024 * 1024, available * 35 / 100);
    var bodies = o.MemoryMegabytes > 0 ? Math.Max(o.MemoryMegabytes * 1024L * 1024, most) : Math.Max(most, available * 25 / 100);
    return new UploadMemory(new MemoryGate(bodies), new MemoryGate(images));
});
builder.Services.AddSingleton<ImageLimiter>(sp =>
{
    var o = sp.GetRequiredService<IOptions<UploadOptions>>().Value;
    return new ImageLimiter(Math.Max(1, o.ImageSlots), TimeSpan.FromSeconds(o.ImageWaitSeconds));
});
builder.Services.AddHostedService<AttachmentJanitor>();
builder.Services.AddHostedService<OrphanJanitor>();
builder.Services.AddHostedService<DisappearingJanitor>();
builder.Services.AddSingleton<Gom.Web.Social.GroupPurgeSignal>();
builder.Services.AddHostedService<Gom.Web.Social.GroupPurger>();
builder.Services.Configure<PushOptions>(builder.Configuration.GetSection("Push"));
builder.Services.AddOptions<AppLinksOptions>().Bind(builder.Configuration.GetSection("AppLinks"))
    .Validate(o => AppLinks.Problem(o) is null, "AppLinks: the settings are not usable (see docs/configuration.md).")
    .ValidateOnStart();
builder.Services.Configure<ContactOptions>(builder.Configuration.GetSection("Contact"));
builder.Services.Configure<Gom.Web.Keys.EncryptionOptions>(builder.Configuration.GetSection("Encryption"));
builder.Services.Configure<ReportOptions>(builder.Configuration.GetSection("Reports"));
builder.Services.AddHostedService<ReportJanitor>();
builder.Services.Configure<CallOptions>(builder.Configuration.GetSection("Calls"));
builder.Services.AddSingleton<CallRelay>();
builder.Services.AddSingleton(sp =>
{
    var o = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<CallOptions>>().Value;
    return new CallLimiter(new SendLimiter(sp.GetRequiredService<TimeProvider>(), o.CallBurst, 1.0 / Math.Max(1, o.SecondsBetweenCalls)));
});
builder.Services.AddHostedService<CallJanitor>();
builder.Services.Configure<TurnOptions>(builder.Configuration.GetSection("Turn"));
(builder.Configuration.GetSection("Turn").Get<TurnOptions>() ?? new TurnOptions()).Check();
builder.Services.AddHttpClient(CloudflareTurnClient.Client, (sp, c) => c.Timeout = TimeSpan.FromSeconds(sp.GetRequiredService<IOptions<TurnOptions>>().Value.TimeoutSeconds))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
builder.Services.AddSingleton<ITurnClient, CloudflareTurnClient>();
builder.Services.AddSingleton<TurnLogins>();
builder.Services.AddSingleton<TurnRevoker>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<TurnRevoker>());
builder.Services.AddSingleton(sp =>
{
    var o = sp.GetRequiredService<Microsoft.Extensions.Options.IOptions<CallOptions>>().Value;
    return new TurnLimiter(new SendLimiter(sp.GetRequiredService<TimeProvider>(), o.CallBurst, 1.0 / Math.Max(1, o.SecondsBetweenCalls)));
});
builder.Services.AddHostedService<ContactJanitor>();
builder.Services.AddHostedService<Gom.Web.Keys.WelcomeJanitor>();
builder.Services.AddHostedService<EndedJanitor>();
builder.Services.AddHostedService<Gom.Web.Data.ConsistencyJanitor>();
builder.Services.AddSingleton<PushQueue>();
builder.Services.AddSingleton(FcmAccount.Parse(builder.Configuration["Fcm:ServiceAccount"]));
builder.Services.AddHttpClient(GoogleFcmTransport.Client, (sp, c) => c.Timeout = TimeSpan.FromSeconds(sp.GetRequiredService<IOptions<PushOptions>>().Value.TimeoutSeconds))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
builder.Services.AddSingleton<IFcmTransport, GoogleFcmTransport>();
builder.Services.AddSingleton<CallPushQueue>();
builder.Services.AddSingleton<CallPusher>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<CallPusher>());
builder.Services.AddHttpClient(HttpPushTransport.Client)
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
builder.Services.AddSingleton<IPushTransport, HttpPushTransport>();
builder.Services.AddSingleton<IPushHold, TimedPushHold>();
builder.Services.AddSingleton<NotifiedApps>();
builder.Services.AddSingleton<PushSender>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PushSender>());
builder.Services.AddSingleton<PasswordService>();
builder.Services.AddSingleton<SignInThrottle>(sp => new SignInThrottle(sp.GetRequiredService<TimeProvider>()));
builder.Services.AddSingleton<HashLimiter>(sp =>
{
    var o = sp.GetRequiredService<IOptions<AuthOptions>>().Value;
    var slots = o.MaxConcurrentHashes > 0 ? o.MaxConcurrentHashes : Math.Max(1, Environment.ProcessorCount / 2);
    return new HashLimiter(slots, TimeSpan.FromSeconds(o.HashWaitSeconds));
});
builder.Services.AddAuthentication(GomClaims.Scheme).AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(GomClaims.Scheme, null);
builder.Services.AddAuthorization(o =>
{
    // Everything signed in is for members: a request to join (a "standing" claim) is refused everywhere but where "SignedIn" says.
    o.DefaultPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser()
        .RequireAssertion(c => !c.User.HasClaim(x => x.Type == GomClaims.Standing)).Build();
    o.AddPolicy("SignedIn", p => p.RequireAuthenticatedUser());
    // The owner's parts also wait for two-step sign-in: that account can reset anyone's password (OWN-11).
    o.AddPolicy("Owner", p => p.RequireAuthenticatedUser().RequireClaim(GomClaims.IsOwner, "true").RequireClaim(GomClaims.TwoStep));
});
builder.Services.AddSingleton(sp => builder.Configuration.GetSection("Owner").Get<OwnerOptions>() ?? new OwnerOptions());
builder.Services.AddSingleton<OwnerSeeder>();
builder.Services.AddSingleton<Gom.Web.Auth.AuthLog>();
builder.Services.AddScoped<Gom.Web.Auth.AccountNotices>();
// Two-step keys are kept sealed: the app does not start without TwoStep__EncryptionKey (Auth/TwoStepKeys.cs).
builder.Services.AddSingleton(_ => TwoStepKeys.Parse(builder.Configuration["TwoStep:EncryptionKey"], builder.Configuration["TwoStep:PreviousEncryptionKey"]));
builder.Services.AddHostedService<TwoStepKeysStartup>();
builder.Services.AddHostedService<Gom.Web.Keys.EncryptionSwitchStartup>();
builder.Services.AddSingleton<Gom.Web.Keys.LinkRequests>();
builder.Services.AddHostedService<OwnerSeedingService>();
builder.Services.AddHostedService<Gom.Web.Chat.AnnouncementsSeedingService>();   // after the owner exists

var app = builder.Build();
// A server that is stopping (a deploy, a restart) tells its sockets, so every page reconnects by itself at once. Without this they stay open
// until Kestrel's 30 s shutdown wait ends (seen with a real page: the bar came 30 s after the stop), or are found dead a minute later.
app.Lifetime.ApplicationStopping.Register(() => app.Services.GetRequiredService<ConnectionRegistry>().CloseAll(ConnectionRegistry.ServerRestarting, "server restarting"));
Stickers.Load(app.Environment.WebRootPath);   // the sticker pictures are the list of stickers
if (serverLimits.Warning(ServerLimits.OpenFilesLimit()) is { } limitWarning) app.Logger.LogWarning("{Warning}", limitWarning);

// "--two-step-off <gomId>": for an owner who lost the phone with their codes (a member gets the owner's reset link instead). Turns
// two-step sign-in off for that account, prints what happened and stops; the server keeps running where it runs.
if (args.Contains("--two-step-off"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var gomIdArg = args.SkipWhile(a => a != "--two-step-off").Skip(1).FirstOrDefault();
    Console.WriteLine(await TwoStepEndpoints.TurnOffFromCommand(scope.ServiceProvider.GetRequiredService<GomDbContext>(), gomIdArg, scope.ServiceProvider.GetRequiredService<TimeProvider>().GetUtcNow(), scope.ServiceProvider.GetRequiredService<AuthLog>(), CancellationToken.None));
    await app.DisposeAsync();   // the log line is written out before the process ends
    return;
}

// "--owner-reset-link": for an owner who forgot the password. Prints a link to the output, never to the log, and stops.
if (args.Contains("--owner-reset-link"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var services = scope.ServiceProvider;
    Console.WriteLine(await LinkEndpoints.OwnerResetFromCommand(services.GetRequiredService<GomDbContext>(), services.GetRequiredService<AccountNotices>(),
        services.GetRequiredService<IOptions<AuthOptions>>().Value, services.GetRequiredService<TimeProvider>().GetUtcNow(), services.GetRequiredService<AuthLog>(), CancellationToken.None));
    await app.DisposeAsync();
    return;
}

// "--sign-in-reopen <gomId>": for an owner closed out by wrong tries with no device signed in (a member gets the owner's reset link).
if (args.Contains("--sign-in-reopen"))
{
    await using var scope = app.Services.CreateAsyncScope();
    var gomIdArg = args.SkipWhile(a => a != "--sign-in-reopen").Skip(1).FirstOrDefault();
    Console.WriteLine(await SignInAttempts.ReopenFromCommand(scope.ServiceProvider.GetRequiredService<GomDbContext>(), gomIdArg, CancellationToken.None));
    return;
}

if (metricsPort is { } scraped) app.UseTelemetry(scraped);   // first: nothing else of the site answers on that port
if (proxyHops > 0) app.UseForwardedHeaders();
app.UseMiddleware<SecurityHeaders>();
app.UseMiddleware<ServerFailures>();
app.UseStaticFiles(new StaticFileOptions
{
    // A fingerprinted file never changes under its name: kept for a year. Fonts, stickers and backgrounds are kept a week: one
    // that is redrawn gets a new address (a background ?v=N in Styles/30-thread.css), or browsers show the old one until then.
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl =
        Assets.IsFingerprinted(c.File.Name) ? "public, max-age=31536000, immutable"
        : c.File.Name.EndsWith(".woff2", StringComparison.Ordinal) || c.Context.Request.Path.StartsWithSegments("/stickers") || c.Context.Request.Path.StartsWithSegments("/patterns") ? "public, max-age=604800" : "no-cache",
});
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = TimeSpan.FromSeconds(25) });
app.UseMiddleware<OriginCheck>();
// An address that is no page of Gom's (a typo, an old link) takes the person home rather than to an empty page. Only a browser asking for a page (it
// accepts HTML) is sent, and only where no endpoint answered: the API, a file that is not there, a scrape and anything but a GET keep their plain 404 or 405.
app.Use(async (http, next) =>
{
    await next();
    if (http.Response.StatusCode == StatusCodes.Status404NotFound && !http.Response.HasStarted && http.GetEndpoint() is null
        && (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method))
        && !http.Request.Path.StartsWithSegments("/api") && !Path.HasExtension(http.Request.Path.Value)
        && http.Request.GetTypedHeaders().Accept.Any((a) => a.MediaType.Equals("text/html", StringComparison.OrdinalIgnoreCase)))
    {
        http.Response.StatusCode = StatusCodes.Status302Found;
        http.Response.Headers.Location = "/";
    }
});
var releases = app.Services.GetRequiredService<AppReleases>();
// An Android or Linux app older than the lowest release served is refused (AppReleases); the socket checks its own.
app.Use(async (http, next) =>
{
    if (http.Request.Path.StartsWithSegments("/api") && !AppReleases.AlwaysAnswered(http.Request) && releases.Refuses(http.Request.Headers))
    {
        http.Response.StatusCode = StatusCodes.Status409Conflict;
        await http.Response.WriteAsJsonAsync(new { error = AppReleases.Refusal });
        return;
    }
    await next(http);
});
// A page too old for this server (Pages.PageVersion) is told to reload instead of being answered; the socket checks its own.
app.Use(async (http, next) =>
{
    if (http.Request.Path.StartsWithSegments("/api") && Pages.TooOld(http.Request.Headers[Pages.PageVersionHeader]))
    {
        http.Response.StatusCode = StatusCodes.Status409Conflict;
        await http.Response.WriteAsJsonAsync(new { error = "update_required" });
        return;
    }
    await next(http);
});
app.UseAuthentication();
app.UseAuthorization();
app.MapAuth();
app.MapTerms();
app.MapLinks();
app.MapSignUp();
app.MapContact();
app.MapCalls();
app.MapAccount();
app.MapTwoStep();
app.MapAccountNotices();
if (app.Services.GetRequiredService<IOptions<Gom.Web.Keys.EncryptionOptions>>().Value.Enabled)
{
    Gom.Web.Keys.KeyEndpoints.MapKeys(app);
    Gom.Web.Keys.ReplaceEndpoints.MapReplace(app);
    Gom.Web.Keys.ContentKeyEndpoints.MapContentKeys(app);
    Gom.Web.Keys.HandoverEndpoints.MapHandovers(app);
    Gom.Web.Keys.PinEndpoints.MapPins(app);
    Gom.Web.Keys.ChatKeyEndpoints.MapChatKeys(app);
    Gom.Web.Keys.DeviceLinkEndpoints.MapDeviceLinks(app);
}
app.MapDisappearing();
app.MapStickerPacks();
app.MapFriends();
app.MapConversations();
app.MapGroups();
app.MapThreads();
app.MapRooms();
app.MapStorage();
app.MapReports();
app.MapPeople();
app.MapMessages();
app.MapMessageReading();
app.MapMessageActions();
app.MapAttachments();
app.MapAvatars();
app.MapCovers();
app.MapReceipts();
app.MapPush();
// The fingerprinted names of the files pages load; the page script's fingerprint is the version the socket tells each page.
var fingerprints = Assets.Load(app.Environment.WebRootFileProvider, app.Logger);
app.MapSocket(Assets.Version(fingerprints), releases);

// Every page is one shell with its title, script and limits filled in (see Pages), made once at start-up.
string shell;
using (var reader = new StreamReader(app.Environment.WebRootFileProvider.GetFileInfo("pages/shell.html").CreateReadStream())) shell = await reader.ReadToEndAsync();
var limits = Pages.Limits(
    app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<Gom.Web.Chat.ChatOptions>>().Value,
    app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<Gom.Web.Uploads.UploadOptions>>().Value,
    app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<Gom.Web.Auth.AuthOptions>>().Value,
    app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<ContactOptions>>().Value,
    app.Services.GetRequiredService<IOptions<Gom.Web.Keys.EncryptionOptions>>().Value.Enabled,
    app.Services.GetRequiredService<IOptions<ReportOptions>>().Value,
    releases.Lowest,
    app.Services.GetRequiredService<IOptions<Gom.Web.Keys.EncryptionOptions>>().Value,
    app.Services.GetRequiredService<IOptions<CallOptions>>().Value);
var site = app.Configuration.GetSection("Site").Get<SiteOptions>() ?? new SiteOptions();
var appPackage = app.Services.GetRequiredService<IOptions<AppLinksOptions>>().Value.AndroidPackage;
app.MapClient(limits, site, releases, app.Environment.WebRootFileProvider, appPackage);
app.MapPageWords(limits, site, app.Environment.WebRootFileProvider);
foreach (var page in Pages.All)
{
    var html = Assets.Apply(Pages.Render(shell, page, limits, site, appPackage), fingerprints);
    // Chats, Contacts and Settings are for someone signed in: without a session the sign-in page comes at once (with the way back), rather than
    // the empty shell for a moment until the page's first request is refused.
    if (Pages.NeedsSignIn(page)) app.MapMethods(page.Route, ["GET", "HEAD"], (HttpContext http) => http.User.Identity?.IsAuthenticated == true
        ? Results.Content(html, "text/html; charset=utf-8")
        : Results.Redirect("/sign-in?next=" + Uri.EscapeDataString(http.Request.Path + http.Request.QueryString)));
    // Someone already signed in has no use for the sign-in page (it was an entry the back button went to after signing in): on to where they were headed.
    else if (page.Name == "signin") app.MapMethods(page.Route, ["GET", "HEAD"], (HttpContext http) => http.User.Identity?.IsAuthenticated == true
        ? Results.Redirect(Pages.SafeNext(http.Request.Query["next"]))
        : Results.Content(html, "text/html; charset=utf-8"));
    else app.MapMethods(page.Route, ["GET", "HEAD"], () => Results.Content(html, "text/html; charset=utf-8"));
}
foreach (var (from, to) in Pages.Moved) app.MapMethods(from, ["GET", "HEAD"], () => Results.Redirect(to));
// An address that is no page of Gom's (a typo, an old link) takes the person home rather than to an empty page. Only a browser asking for a page (it
// accepts HTML) is sent: the API, a scrape, a file that is not there and anything but a GET keep their plain 404 or 405.

app.MapAppLinks();   // which Android app opens this server's invite links (settings AppLinks__*)

// 200 only when the database answers; a monitor or a proxy can poll this.
app.MapMethods("/healthz", ["GET", "HEAD"], async (GomDbContext db, CancellationToken ct) =>
    await db.Database.CanConnectAsync(ct)
        ? Results.Ok(new { status = "ok" })
        : Results.StatusCode(StatusCodes.Status503ServiceUnavailable));

// Which release and commit is starting. The image is built with the commit (Dockerfile); a copy built by hand may not name one.
var commit = app.Configuration["Build:Commit"];
app.Logger.LogInformation("Gom {Release} {Commit} starting", Pages.Release, string.IsNullOrWhiteSpace(commit) ? "(commit not given)" : $"({commit})");

await app.RunAsync();

// Lets the test project start the app in memory.
public partial class Program;
