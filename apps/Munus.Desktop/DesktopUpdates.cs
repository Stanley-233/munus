#if !DEBUG
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Velopack;
using Velopack.Sources;

internal sealed class DesktopUpdates
{
    private const string Repository = "https://github.com/Stanley-233/munus";
    private readonly UpdateManager manager;
    private readonly SemaphoreSlim operation = new(1);
    private readonly string cachePath;
    private volatile UpdateState state;
    private UpdateInfo? available;
    private DateTimeOffset lastCheck;

    internal Action? CloseWindow { private get; set; }

    internal DesktopUpdates()
    {
        var localFeed = Environment.GetEnvironmentVariable("MUNUS_UPDATE_DIRECTORY");
        manager = string.IsNullOrEmpty(localFeed)
            ? new UpdateManager(new GithubSource(Repository, null, prerelease: false))
            : new UpdateManager(new SimpleFileSource(new DirectoryInfo(localFeed)));
        var current = manager.CurrentVersion?.ToString();
        state = new(manager.IsInstalled ? "idle" : "unpackaged", current);
        cachePath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Munus", "Updates", $"check-{System.Runtime.InteropServices.RuntimeInformation.RuntimeIdentifier}.json");
        if (!manager.IsInstalled) return;

        if (manager.UpdatePendingRestart is { } pending)
        {
            state = state with { Phase = "ready", Version = pending.Version.ToString() };
            return;
        }
        try
        {
            var cache = JsonSerializer.Deserialize<CheckCache>(File.ReadAllText(cachePath));
            if (cache is not null && cache.Current == current && cache.Source == (localFeed ?? Repository))
            {
                lastCheck = cache.CheckedAt;
                state = state with { Phase = cache.Phase, Version = cache.Version };
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
    }

    internal void Map(WebApplication app)
    {
        var routes = app.MapGroup("/_munus/updates");
        routes.AddEndpointFilter(async (ctx, next) =>
        {
            var request = ctx.HttpContext.Request;
            var authority = $"127.0.0.1:{ctx.HttpContext.Connection.LocalPort}";
            if (request.Host.Value != authority || (!HttpMethods.IsGet(request.Method) &&
                request.Headers.Origin.ToString() != $"http://{authority}"))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            ctx.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(ctx);
        });
        routes.MapGet("", () => state);
        routes.MapPost("/check", () => CheckAsync(automatic: false));
        routes.MapPost("/download", DownloadAsync);
        routes.MapPost("/restart", (HttpContext context) => Restart(context));
    }

    internal async Task<UpdateState> CheckAsync(bool automatic)
    {
        if (!manager.IsInstalled || !await operation.WaitAsync(0)) return state;
        try
        {
            var age = DateTimeOffset.UtcNow - lastCheck;
            if (state.Phase is "ready" or "restarting" ||
                (automatic && age >= TimeSpan.Zero && age < TimeSpan.FromDays(1))) return state;
            var previous = state;
            lastCheck = DateTimeOffset.UtcNow;
            state = state with { Phase = "checking", Error = null };
            try
            {
                await FindUpdateAsync();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Update check failed: {ex.Message}");
                state = previous with { Phase = previous.Version is null ? "idle" : "available", Error = automatic ? null : "check" };
            }
            SaveCheck();
            return state;
        }
        finally { operation.Release(); }
    }

    private async Task FindUpdateAsync()
    {
        available = await manager.CheckForUpdatesAsync();
        state = state with { Phase = available is null ? "current" : "available",
            Version = available?.TargetFullRelease.Version.ToString(), Error = null, Percent = 0 };
    }

    private void SaveCheck()
    {
        var temporary = cachePath + $".{Environment.ProcessId}.tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(cachePath)!);
            File.WriteAllText(temporary, JsonSerializer.Serialize(new CheckCache(lastCheck, state.Current,
                state.Phase, state.Version, Environment.GetEnvironmentVariable("MUNUS_UPDATE_DIRECTORY") ?? Repository)));
            File.Move(temporary, cachePath, overwrite: true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Console.Error.WriteLine($"Update check cache is unavailable: {ex.Message}");
        }
    }

    private async Task<UpdateState> DownloadAsync()
    {
        if (!await operation.WaitAsync(0)) return state;
        try
        {
            if (state.Phase != "available") return state;
            state = state with { Phase = "downloading", Error = null, Percent = 0 };
            if (available is null)
            {
                // A cached version survived a restart. Resolve its package from the feed again.
                await FindUpdateAsync();
                if (available is null) { SaveCheck(); return state; }
                state = state with { Phase = "downloading" };
            }
            await manager.DownloadUpdatesAsync(available, percent => state = state with { Percent = percent });
            state = state with { Phase = "ready" };
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Update download failed: {ex.Message}");
            available = null;
            state = state with { Phase = "available", Error = "download" };
        }
        finally { operation.Release(); }
        return state;
    }

    private UpdateState Restart(HttpContext context)
    {
        if (!operation.Wait(0)) return state;
        try
        {
            if (state.Phase != "ready" || CloseWindow is not { } close || manager.UpdatePendingRestart is not { } pending)
                return state;
            manager.WaitExitThenApplyUpdates(pending, silent: true, restart: true);
            state = state with { Phase = "restarting", Error = null };
            context.Response.OnCompleted(() => { _ = Task.Run(close); return Task.CompletedTask; });
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"Update restart failed: {ex.Message}");
            state = state with { Phase = "ready", Error = "restart" };
        }
        finally { operation.Release(); }
        return state;
    }

    private sealed record CheckCache(DateTimeOffset CheckedAt, string? Current, string Phase, string? Version, string Source);
    internal sealed record UpdateState(string Phase, string? Current, string? Version = null, int Percent = 0, string? Error = null);
}
#endif
