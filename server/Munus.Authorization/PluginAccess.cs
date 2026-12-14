using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Authorization;

public sealed class PluginCatalog(IEnumerable<PluginDefinition> definitions)
{
    public IReadOnlyDictionary<string, PluginDefinition> Plugins { get; } = definitions.ToDictionary(d => d.Key);
}

public static class PluginAccess
{
    public static RouteHandlerBuilder RequirePlugin(this RouteHandlerBuilder endpoint, string key) =>
        endpoint.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            var catalog = http.RequestServices.GetRequiredService<PluginCatalog>();
            var db = http.RequestServices.GetRequiredService<PlatformDb>();
            if (!catalog.Plugins.TryGetValue(key, out var plugin) ||
                !(await db.PluginSettings.Where(p => p.Key == key).Select(p => (bool?)p.Enabled)
                    .SingleOrDefaultAsync(http.RequestAborted) ?? plugin.EnabledByDefault))
                return TypedResults.Problem(statusCode: 403, title: "服务器未启用此插件。");
            return await next(context);
        });
}
