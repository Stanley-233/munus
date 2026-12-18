using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Munus.Plugin.Hosting;

public sealed class Probe : IServerPlugin
{
    public void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace)
    {
        api.MapGet("/ping", () => new { ok = true });
        workspace.MapGet("/ping", () => new { ok = true });
    }
}
