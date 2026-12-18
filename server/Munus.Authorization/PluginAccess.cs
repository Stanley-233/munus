using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Authorization;

// Runs inside the same transaction as the instance switch.
public interface IPluginShutdown
{
    string Key { get; }
    Task DisableAsync(PlatformDb db, CancellationToken ct);
}

public sealed class PluginCatalog(IEnumerable<PluginDefinition> definitions)
{
    public IReadOnlyDictionary<string, PluginDefinition> Plugins { get; } = definitions.ToDictionary(d => d.Key);

    public ILookup<string, string> Dependents { get; } = definitions
        .SelectMany(p => p.Dependencies.Select(key => (Key: key, Dependent: p.Key)))
        .ToLookup(edge => edge.Key, edge => edge.Dependent);

    public async Task<HashSet<string>> EnabledAsync(PlatformDb db, CancellationToken ct)
    {
        var settings = await db.PluginSettings.ToDictionaryAsync(p => p.Key, p => p.Enabled, ct);
        var enabled = new HashSet<string>();
        // The loader registers prerequisites first. An upgrade can add a new
        // prerequisite to a plugin whose persisted switch is already on.
        foreach (var p in Plugins.Values)
            if (settings.GetValueOrDefault(p.Key, p.EnabledByDefault) && p.Dependencies.All(enabled.Contains))
                enabled.Add(p.Key);
        return enabled;
    }
}

public static class PluginAccess
{
    public static T RequirePlugin<T>(this T endpoint, string key) where T : IEndpointConventionBuilder =>
        endpoint.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            var catalog = http.RequestServices.GetRequiredService<PluginCatalog>();
            var db = http.RequestServices.GetRequiredService<PlatformDb>();
            if (!(await catalog.EnabledAsync(db, http.RequestAborted)).Contains(key))
                return TypedResults.Problem(statusCode: 403, title: "服务器未启用此插件。");
            return await next(context);
        });
}
