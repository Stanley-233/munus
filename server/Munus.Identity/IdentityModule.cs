using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Munus.Persistence;

namespace Munus.Identity;

public static class IdentityModule
{
    public const string InstanceAdministrator = "instance-administrator";
    public const string CredentialRequests = "credential-requests";
    public const string SessionScheme = "Bearer";
    internal static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(30);

    public static void AddMunusIdentity(this IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddDataProtection();
        services.AddIdentityCore<Account>(options =>
        {
            options.Password.RequiredLength = 1;
            options.Password.RequiredUniqueChars = 1;
            options.Password.RequireDigit = false;
            options.Password.RequireLowercase = false;
            options.Password.RequireUppercase = false;
            options.Password.RequireNonAlphanumeric = false;
        }).AddEntityFrameworkStores<PlatformDb>().AddSignInManager();
        services.AddAuthentication(SessionScheme)
            .AddScheme<AuthenticationSchemeOptions, SessionAuthenticationHandler>(SessionScheme, _ => { });
        services.AddAuthorizationBuilder().AddPolicy(InstanceAdministrator, policy =>
            policy.RequireAuthenticatedUser().RequireClaim(InstanceAdministrator));
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(CredentialRequests, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.MapToIPv6() ?? IPAddress.IPv6None,
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1) }));
        });
    }

    public static void MapIdentityEndpoints(this IEndpointRouteBuilder api)
    {
        var auth = api.MapGroup("/auth").WithTags("Identity");
        auth.MapPost("/login", LoginAsync)
            .AllowAnonymous().RequireRateLimiting(CredentialRequests)
            .Produces<SessionResponse>().ProducesProblem(401).ProducesProblem(409).ProducesValidationProblem().ProducesProblem(429);
        auth.MapPost("/register", RegisterAsync)
            .AllowAnonymous().RequireRateLimiting(CredentialRequests)
            .Produces<SessionResponse>(201).ProducesValidationProblem().ProducesProblem(409).ProducesProblem(429);
        auth.MapGet("/me", (ClaimsPrincipal user) => TypedResults.Ok(new AccountResponse(
            user.UserId(), user.Identity!.Name!, user.HasClaim(claim => claim.Type == InstanceAdministrator))))
            .RequireAuthorization().Produces(401);
        auth.MapPost("/resume", WindowSession.ResumeAsync).AllowAnonymous().Produces<SessionResponse>().Produces(401);
        auth.MapPost("/logout", LogoutAsync).RequireAuthorization().Produces(401);
    }

    public static async Task InitializeAdministratorAsync(IServiceProvider services, IConfiguration config)
    {
        var db = services.GetRequiredService<PlatformDb>();
        await using var transaction = await db.Database.BeginTransactionAsync();
        var now = services.GetRequiredService<TimeProvider>().GetUtcNow().ToUnixTimeSeconds();
        await db.Sessions.Where(session => session.ExpiresAt <= now).ExecuteDeleteAsync();
        if (!await db.Users.AnyAsync(user => user.IsInstanceAdministrator))
        {
            var username = config["Munus:Bootstrap:Username"]?.Trim();
            var password = config["Munus:Bootstrap:Password"];
            if (username is null && password is null)
            {
                services.GetRequiredService<ILogger<PlatformDb>>().LogWarning(
                    "No Munus instance administrator exists. Configure Munus__Bootstrap__Username and Munus__Bootstrap__Password to initialize the administrator.");
            }
            else
            {
                var result = await CreateAccountAsync(
                    services.GetRequiredService<UserManager<Account>>(), username, password, instanceAdministrator: true);
                if (result.Account is null)
                {
                    throw new InvalidOperationException("Munus administrator initialization failed: " +
                        string.Join(", ", result.Errors.Select(error => error.Code)));
                }
            }
        }
        await transaction.CommitAsync();
    }

    public static async Task<(Account? Account, IdentityError[] Errors)> CreateAccountAsync(
        UserManager<Account> accounts, string? username, string? password, bool instanceAdministrator = false,
        bool mustChangePassword = false)
    {
        username = username?.Trim();
        if (username is null || username.Length is < 1 or > 64 || password is null || password.Length is < 1 or > 256)
        {
            return (null, [new IdentityError
            {
                Code = "InvalidCredentials",
                Description = "Provide a username of 1–64 characters and a password of 1–256 characters."
            }]);
        }

        var account = new Account
        {
            Id = Guid.NewGuid(), UserName = username, IsInstanceAdministrator = instanceAdministrator,
            MustChangePassword = mustChangePassword
        };
        var result = await accounts.CreateAsync(account, password);
        return result.Succeeded ? (account, []) : (null, result.Errors.ToArray());
    }

    public static Guid UserId(this ClaimsPrincipal principal) =>
        Guid.Parse(principal.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static async Task<SessionResponse> IssueSessionAsync(
        PlatformDb db, Account account, TimeProvider clock, HttpContext http, CancellationToken cancellationToken)
    {
        var token = SecretToken.Create();
        var expiresAt = clock.GetUtcNow().Add(SessionLifetime);
        db.Sessions.Add(new Session(SecretToken.Hash(token), account.Id, expiresAt.ToUnixTimeSeconds()));
        if (account.IsInstanceAdministrator)
            db.InstanceEvents.Add(new(0, account.Id, "administrator.login", account.UserName!,
                clock.GetUtcNow().ToUnixTimeMilliseconds()));
        await db.SaveChangesAsync(cancellationToken);
        var session = new SessionResponse(token, expiresAt,
            new AccountResponse(account.Id, account.UserName!, account.IsInstanceAdministrator));
        WindowSession.Remember(http, session);
        return session;
    }

    private static async Task<IResult> LoginAsync(LoginRequest request, UserManager<Account> accounts,
        SignInManager<Account> signIn, PlatformDb db, TimeProvider clock, HttpContext http, CancellationToken ct)
    {
        if (request.Username?.Trim() is { Length: > 0 and <= 64 } username &&
            request.Password is { Length: > 0 and <= 256 } password)
        {
            var account = await accounts.FindByNameAsync(username);
            if (account is null)
            {
                // Spend the password verification cost for unknown accounts too.
                _ = accounts.PasswordHasher.VerifyHashedPassword(new Account(), DummyPasswordHash, password);
            }
            else if ((await signIn.CheckPasswordSignInAsync(account, password, lockoutOnFailure: true)).Succeeded)
            {
                http.Response.Headers.CacheControl = "no-store";
                if (account.MustChangePassword)
                {
                    if (request.NewPassword is null)
                        return TypedResults.Problem(statusCode: 409, title: "首次登录请更换初始密码。",
                            extensions: new Dictionary<string, object?> { ["code"] = "password_change_required" });
                    if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length > 256 ||
                        request.NewPassword == password)
                        return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                            { ["newPassword"] = ["请设置与初始密码不同的新密码，最多 256 个字符。"] });
                    account.MustChangePassword = false;
                    var changed = await accounts.ChangePasswordAsync(account, password, request.NewPassword);
                    if (!changed.Succeeded)
                        return TypedResults.Problem(statusCode: 409, title: "密码更改失败，请重新登录。");
                }
                return TypedResults.Ok(await IssueSessionAsync(db, account, clock, http, ct));
            }
        }
        return TypedResults.Problem(statusCode: 401, title: "Invalid credentials",
            extensions: new Dictionary<string, object?> { ["code"] = "invalid_credentials" });
    }

    private static async Task<IResult> RegisterAsync(RegisterRequest request, UserManager<Account> accounts,
        PlatformDb db, TimeProvider clock, HttpContext http, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var (account, errors) = await CreateAccountAsync(accounts, request.Username, request.Password);
        if (account is null)
        {
            if (errors.Any(error => error.Code == nameof(IdentityErrorDescriber.DuplicateUserName)))
            {
                return TypedResults.Problem(statusCode: 409, title: "Username is already taken",
                    extensions: new Dictionary<string, object?> { ["code"] = "username_taken" });
            }
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                { ["account"] = errors.Select(error => error.Description).ToArray() });
        }

        var session = await IssueSessionAsync(db, account, clock, http, ct);
        await transaction.CommitAsync(ct);
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Created("/api/v1/auth/me", session);
    }

    private static async Task<NoContent> LogoutAsync(HttpContext http, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        var tokenHash = http.User.FindFirstValue(SessionAuthenticationHandler.SessionClaim);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var removed = await db.Sessions.Where(session => session.TokenHash == tokenHash).ExecuteDeleteAsync(ct);
        if (removed > 0 && http.User.HasClaim(c => c.Type == InstanceAdministrator))
        {
            db.InstanceEvents.Add(new(0, http.User.UserId(), "administrator.logout", http.User.Identity!.Name!,
                clock.GetUtcNow().ToUnixTimeMilliseconds()));
            await db.SaveChangesAsync(ct);
        }
        await transaction.CommitAsync(ct);
        WindowSession.Forget(http);
        return TypedResults.NoContent();
    }

    private static readonly string DummyPasswordHash =
        new PasswordHasher<Account>().HashPassword(new Account(), SecretToken.Create());
}

public static class SecretToken
{
    public static string Create() => WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));

    public static bool IsValid(string? token) => token is { Length: 43 } &&
        token.All(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_');

    public static string Hash(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(token)));
}

public sealed record LoginRequest(string? Username, string? Password, string? NewPassword = null);
public sealed record RegisterRequest(string? Username, string? Password);
public sealed record AccountResponse(Guid Id, string Username, bool IsInstanceAdministrator);
public sealed record SessionResponse(string AccessToken, DateTimeOffset ExpiresAt, AccountResponse User);

internal sealed class SessionAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, System.Text.Encodings.Web.UrlEncoder encoder,
    PlatformDb db, TimeProvider clock) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    internal const string SessionClaim = Session.ClaimType;

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!AuthenticationHeaderValue.TryParse(Request.Headers.Authorization, out var header) ||
            !string.Equals(header.Scheme, "Bearer", StringComparison.OrdinalIgnoreCase) ||
            !SecretToken.IsValid(header.Parameter))
        {
            return AuthenticateResult.NoResult();
        }

        var hash = SecretToken.Hash(header.Parameter!);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        var account = await (from session in db.Sessions
                             join user in db.Users on session.UserId equals user.Id
                             where session.TokenHash == hash && session.ExpiresAt > now
                             select new { user.Id, user.UserName, user.IsInstanceAdministrator })
            .SingleOrDefaultAsync(Context.RequestAborted);
        if (account is null)
        {
            return AuthenticateResult.Fail("Session expired or revoked.");
        }

        List<Claim> claims =
        [
            new(ClaimTypes.NameIdentifier, account.Id.ToString()), new(ClaimTypes.Name, account.UserName!),
            new(SessionClaim, hash)
        ];
        if (account.IsInstanceAdministrator)
        {
            claims.Add(new Claim(IdentityModule.InstanceAdministrator, "true"));
        }
        return AuthenticateResult.Success(new AuthenticationTicket(
            new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name)), Scheme.Name));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
    {
        Response.Headers.WWWAuthenticate = "Bearer";
        return base.HandleChallengeAsync(properties);
    }
}
