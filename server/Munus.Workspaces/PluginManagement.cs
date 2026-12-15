using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Persistence;

namespace Munus.Workspaces;

internal static class PluginManagement
{
    internal static void MapPluginManagement(this RouteGroupBuilder admin)
    {
        admin.MapGet("/plugins", ListAsync);
        admin.MapPut("/plugins/{key}", SetAsync);
    }

    private static async Task<IResult> ListAsync(PluginCatalog catalog, PlatformDb db, CancellationToken ct)
    {
        var settings = await db.PluginSettings.ToDictionaryAsync(p => p.Key, p => p.Enabled, ct);
        return TypedResults.Ok(catalog.Plugins.Values.Select(p => new
        {
            p.Key, p.Name, p.Description, Enabled = settings.GetValueOrDefault(p.Key, p.EnabledByDefault)
        }));
    }

    private static async Task<IResult> SetAsync(string key, PluginToggle request, PluginCatalog catalog,
        PlatformDb db, HttpContext http, TimeProvider clock, IEnumerable<IPluginShutdown> handlers, CancellationToken ct)
    {
        if (!catalog.Plugins.TryGetValue(key, out var plugin)) return TypedResults.NotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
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
