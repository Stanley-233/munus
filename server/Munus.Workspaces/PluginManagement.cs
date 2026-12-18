using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Workspaces;

public sealed record InstalledPluginResponse(string Id, string Name, string Description, string? Version,
    bool External, bool Enabled);

public static class PluginManagement
{
    public static void MapPluginCatalog(this RouteGroupBuilder api)
    {
        api.MapGet("/plugins", async (PluginCatalog catalog, PlatformDb db, CancellationToken ct) =>
        {
            var enabled = await catalog.EnabledAsync(db, ct);
            return catalog.Plugins.Values.Select(p => new InstalledPluginResponse(
                p.Key, p.Name, p.Description, p.Version, p.External, enabled.Contains(p.Key))).ToArray();
        }).RequireAuthorization().WithTags("Plugins");
    }

    internal static void MapPluginManagement(this RouteGroupBuilder admin)
    {
        admin.MapGet("/plugins", ListAsync);
        admin.MapPut("/plugins/{key}", SetAsync);
    }

    private static async Task<IResult> ListAsync(PluginCatalog catalog, PlatformDb db, CancellationToken ct)
    {
        var enabled = await catalog.EnabledAsync(db, ct);
        return TypedResults.Ok(catalog.Plugins.Values.Select(p => new
        {
            p.Key, p.Name, p.Description, p.External, p.Version, p.MinServerVersion, p.Dependencies,
            Dependents = catalog.Dependents[p.Key].ToArray(),
            Enabled = enabled.Contains(p.Key),
            BlockedReason = BlockedReason(catalog, p.Key, !enabled.Contains(p.Key), enabled)
        }));
    }

    private static string? BlockedReason(PluginCatalog catalog, string key, bool enable, HashSet<string> enabled)
    {
        var blockers = enable ? catalog.Plugins[key].Dependencies.Where(id => !enabled.Contains(id))
            : catalog.Dependents[key];
        var names = string.Join("、", blockers.Select(id => catalog.Plugins[id].Name));
        if (names.Length == 0) return null;
        return enable ? $"请先启用{names}。" : $"{names}依赖此插件，移除依赖方并重启服务后才能停用。";
    }

    private static async Task<IResult> SetAsync(string key, PluginToggle request, PluginCatalog catalog,
        PlatformDb db, HttpContext http, TimeProvider clock, IEnumerable<IPluginShutdown> handlers, CancellationToken ct)
    {
        if (!catalog.Plugins.TryGetValue(key, out var plugin)) return TypedResults.NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (BlockedReason(catalog, key, request.Enabled, await catalog.EnabledAsync(db, ct)) is { } reason)
            return TypedResults.Problem(statusCode: 409, title: reason);
        var setting = await db.PluginSettings.FindAsync([key], ct);
        if ((setting?.Enabled ?? plugin.EnabledByDefault) != request.Enabled)
        {
            if (setting == null) db.PluginSettings.Add(setting = new PluginSetting(key));
            setting.Enabled = request.Enabled;
            if (!setting.Enabled)
                foreach (var handler in handlers.Where(h => h.Key == key)) await handler.DisableAsync(db, ct);
            db.InstanceEvents.Add(new(0, http.ActorId(), request.Enabled ? "plugin.enabled" : "plugin.disabled",
                plugin.Name + " (" + key + ")", clock.GetUtcNow().ToUnixTimeMilliseconds()));
            await db.SaveChangesAsync(ct);
        }
        await transaction.CommitAsync(ct);
        return TypedResults.NoContent();
    }
}

public sealed record PluginToggle([property: JsonRequired] bool Enabled);
