#if !DEBUG
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;
using Microsoft.Net.Http.Headers;

internal sealed class DesktopSession
{
    private const string CookiePrefix = "munus-window-";
    private readonly Lock gate = new();
    private readonly string path;
    private readonly string serverKey;
    private readonly IDataProtector protector;
    private Dictionary<string, StoredSession> store;

    internal DesktopSession(Uri activeServer, IDataProtectionProvider dataProtection)
    {
        var root = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Munus");
        path = Path.Combine(root, "session.dat");
        serverKey = activeServer.GetLeftPart(UriPartial.Authority);
        protector = dataProtection.CreateProtector("Munus.DesktopSession.v1");
        store = Load();
    }

    internal void Map(WebApplication app)
    {
        var routes = DesktopWebHost.LocalRoutes(app, "/_munus/session");
        routes.MapGet("", GetBinding);
        routes.MapPut("", SaveBinding);
        routes.MapDelete("", ClearBinding);
    }

    internal static bool IsWindowCookieName(string? name) =>
        !string.IsNullOrEmpty(name) && name.StartsWith(CookiePrefix, StringComparison.OrdinalIgnoreCase);

    internal static string? ParseWindowKey(string? raw) =>
        Guid.TryParseExact(raw?.Trim(), "D", out var id) ? id.ToString("D") : null;

    internal (string Name, string Value)? TryGetResumeCookie(string? rawWindowKey)
    {
        if (ParseWindowKey(rawWindowKey) is not { } key) return null;
        lock (gate)
        {
            if (!store.TryGetValue(serverKey, out var entry) ||
                !string.Equals(entry.Key, key, StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrEmpty(entry.CookieName) ||
                string.IsNullOrEmpty(entry.CookieValue))
                return null;
            if (entry.CookieExpiresAt is { } expiresAt && expiresAt <= DateTimeOffset.UtcNow)
            {
                store.Remove(serverKey);
                SaveLocked();
                return null;
            }
            return (entry.CookieName, entry.CookieValue);
        }
    }

    internal void CaptureSetCookie(string? rawWindowKey, string rawSetCookie)
    {
        if (!SetCookieHeaderValue.TryParse(rawSetCookie, out var cookie)) return;
        var name = cookie.Name.Value;
        if (!IsWindowCookieName(name)) return;

        var key = ParseWindowKey(rawWindowKey);
        var value = cookie.Value.Value;
        var isDelete = string.IsNullOrEmpty(value) ||
                       cookie.MaxAge <= TimeSpan.Zero ||
                       (cookie.Expires is { } expires && expires <= DateTimeOffset.UtcNow);

        lock (gate)
        {
            if (isDelete)
            {
                if (store.TryGetValue(serverKey, out var current) &&
                    (string.Equals(current.CookieName, name, StringComparison.OrdinalIgnoreCase) ||
                     (key is not null && string.Equals(current.Key, key, StringComparison.OrdinalIgnoreCase))))
                {
                    store.Remove(serverKey);
                    SaveLocked();
                }
                return;
            }

            if (key is null) return;
            var workspaceId = store.TryGetValue(serverKey, out var existing) &&
                              string.Equals(existing.Key, key, StringComparison.OrdinalIgnoreCase)
                ? existing.WorkspaceId
                : null;
            store[serverKey] = new StoredSession(key, workspaceId, name, value, cookie.Expires);
            SaveLocked();
        }
    }

    internal void ClearIfMatches(string? rawWindowKey)
    {
        var key = ParseWindowKey(rawWindowKey);
        lock (gate)
        {
            if (!store.TryGetValue(serverKey, out var current)) return;
            if (key is null || string.Equals(current.Key, key, StringComparison.OrdinalIgnoreCase))
            {
                store.Remove(serverKey);
                SaveLocked();
            }
        }
    }

    private IResult GetBinding()
    {
        lock (gate)
        {
            if (!store.TryGetValue(serverKey, out var entry) ||
                string.IsNullOrEmpty(entry.Key) ||
                string.IsNullOrEmpty(entry.CookieName) ||
                string.IsNullOrEmpty(entry.CookieValue))
                return Results.Ok(new BindingResponse(null, null));

            if (entry.CookieExpiresAt is { } expiresAt && expiresAt <= DateTimeOffset.UtcNow)
            {
                store.Remove(serverKey);
                SaveLocked();
                return Results.Ok(new BindingResponse(null, null));
            }

            return Results.Ok(new BindingResponse(entry.Key, entry.WorkspaceId));
        }
    }

    private IResult SaveBinding(BindingInput input)
    {
        if (ParseWindowKey(input.Key) is not { } key) return Results.BadRequest();
        var workspaceId = string.IsNullOrWhiteSpace(input.WorkspaceId) ? null : input.WorkspaceId.Trim();
        lock (gate)
        {
            if (store.TryGetValue(serverKey, out var existing) &&
                string.Equals(existing.Key, key, StringComparison.OrdinalIgnoreCase))
            {
                store[serverKey] = existing with { WorkspaceId = workspaceId };
            }
            else
            {
                store[serverKey] = new StoredSession(key, workspaceId, null, null, null);
            }
            SaveLocked();
        }
        return Results.NoContent();
    }

    private IResult ClearBinding()
    {
        lock (gate)
        {
            if (store.Remove(serverKey)) SaveLocked();
        }
        return Results.NoContent();
    }

    private Dictionary<string, StoredSession> Load()
    {
        try
        {
            if (!File.Exists(path)) return new(StringComparer.OrdinalIgnoreCase);
            var protectedText = File.ReadAllText(path);
            if (string.IsNullOrWhiteSpace(protectedText)) return new(StringComparer.OrdinalIgnoreCase);
            var json = protector.Unprotect(protectedText);
            var loaded = JsonSerializer.Deserialize<Dictionary<string, StoredSession>>(json);
            return loaded is null
                ? new(StringComparer.OrdinalIgnoreCase)
                : new(loaded, StringComparer.OrdinalIgnoreCase);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException or JsonException)
        {
            return new(StringComparer.OrdinalIgnoreCase);
        }
    }

    private void SaveLocked()
    {
        var temp = path + "." + Guid.NewGuid().ToString("N");
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var json = JsonSerializer.Serialize(store);
            var protectedText = protector.Protect(json);
            File.WriteAllText(temp, protectedText);
            if (!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(temp, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }
            File.Move(temp, path, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
        {
            try { File.Delete(temp); } catch { }
        }
    }

    internal sealed record BindingInput(string? Key, string? WorkspaceId);
    internal sealed record BindingResponse(string? Key, string? WorkspaceId);
    private sealed record StoredSession(
        string Key,
        string? WorkspaceId,
        string? CookieName,
        string? CookieValue,
        DateTimeOffset? CookieExpiresAt);
}
#endif
