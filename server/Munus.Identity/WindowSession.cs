using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Persistence;

namespace Munus.Identity;

// The window key and the protected cookie travel separately. Neither is a bearer credential.
internal static class WindowSession
{
    private const string Header = "X-Munus-Window";
    private const string Path = "/api/v1/auth/resume";

    private static string? Key(HttpContext http) =>
        Guid.TryParseExact(http.Request.Headers[Header], "D", out var id) ? id.ToString("D") : null;

    private static string CookieName(string key) => "munus-window-" + SecretToken.Hash(key);
    private static CookieOptions Options(HttpContext http) => new()
    {
        Path = Path, HttpOnly = true, SameSite = SameSiteMode.Strict, Secure = http.Request.IsHttps,
        IsEssential = true
    };

    private static IDataProtector Protector(HttpContext http, string key) =>
        http.RequestServices.GetRequiredService<IDataProtectionProvider>().CreateProtector("Munus.WindowSession.v1", key);

    internal static void Remember(HttpContext http, SessionResponse session)
    {
        if (Key(http) is not { } key) return;
        var options = Options(http);
        options.Expires = session.ExpiresAt;
        http.Response.Cookies.Append(CookieName(key), Protector(http, key).Protect(session.AccessToken), options);
    }

    internal static void Forget(HttpContext http)
    {
        if (Key(http) is { } key) http.Response.Cookies.Delete(CookieName(key), Options(http));
    }

    internal static async Task<IResult> ResumeAsync(HttpContext http, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        if (Key(http) is not { } key || !http.Request.Cookies.TryGetValue(CookieName(key), out var ticket))
            return TypedResults.Unauthorized();
        string token;
        try { token = Protector(http, key).Unprotect(ticket); }
        catch (CryptographicException) { Forget(http); return TypedResults.Unauthorized(); }

        var hash = SecretToken.Hash(token);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        var row = await (from s in db.Sessions join u in db.Users on s.UserId equals u.Id
            where s.TokenHash == hash && s.ExpiresAt > now
            select new { s.ExpiresAt, User = new AccountResponse(u.Id, u.UserName!, u.IsInstanceAdministrator) }).SingleOrDefaultAsync(ct);
        if (row == null) { Forget(http); return TypedResults.Unauthorized(); }
        return TypedResults.Ok(new SessionResponse(token, DateTimeOffset.FromUnixTimeSeconds(row.ExpiresAt), row.User));
    }
}
