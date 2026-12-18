using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Munus.Plugin.Hosting;

/// <summary>One public, parameterless entry point per plugin assembly.</summary>
public interface IServerPlugin
{
    void ConfigureServices(IServiceCollection services) { }

    Task InitializeAsync(IServiceProvider scopedServices) => Task.CompletedTask;

    // All groups require the instance switch. API and workspace routes are
    // prefixed with the manifest id. Public endpoints must opt into AllowAnonymous.
    void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace);
}
