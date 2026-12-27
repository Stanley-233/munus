using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Munus.Desktop.Plugin.Hosting;

/// <summary>Runtime context supplied by Munus.Desktop to each loaded desktop plugin.</summary>
public sealed record DesktopPluginContext(
    string PluginId,
    string PluginDirectory,
    string DataDirectory,
    Version DesktopVersion);

/// <summary>One public, parameterless entry point per desktop plugin assembly.</summary>
public interface IDesktopPlugin
{
    void ConfigureServices(IServiceCollection services, DesktopPluginContext context) { }

    Task InitializeAsync(IServiceProvider services, DesktopPluginContext context, CancellationToken ct) =>
        Task.CompletedTask;

    /// <summary>
    /// Maps endpoints under the plugin's isolated host prefixes:
    /// - <paramref name="ui"/>: /_munus/plugins/{id}/ui (workbench static assets loaded in sandboxed frame)
    /// - <paramref name="api"/>: /_munus/plugins/{id}/api (host-token protected local API and SSE)
    /// - <paramref name="display"/>: /_munus/plugins/{id}/display (read-only projection pages and SSE)
    /// </summary>
    void MapEndpoints(RouteGroupBuilder ui, RouteGroupBuilder api, RouteGroupBuilder display);
}
