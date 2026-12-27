using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Munus.Desktop.Plugin.Hosting;

public sealed class DesktopProbe : IDesktopPlugin
{
    private sealed class ProbeStore(string filePath)
    {
        public string Read() => File.Exists(filePath) ? File.ReadAllText(filePath) : "empty";
        public void Write(string value) => File.WriteAllText(filePath, value);
    }

    public void ConfigureServices(IServiceCollection services, DesktopPluginContext context)
    {
        services.AddSingleton(new ProbeStore(Path.Combine(context.DataDirectory, "probe.txt")));
    }

    public Task InitializeAsync(IServiceProvider services, DesktopPluginContext context, CancellationToken ct)
    {
        var store = services.GetRequiredService<ProbeStore>();
        if (store.Read() == "empty") store.Write("initialized:" + context.PluginId);
        return Task.CompletedTask;
    }

    public void MapEndpoints(RouteGroupBuilder ui, RouteGroupBuilder api, RouteGroupBuilder display)
    {
        ui.MapGet("/index.html", () => Results.Content("<html><body>probe-ui</body></html>", "text/html"));
        api.MapGet("/state", (ProbeStore store) => Results.Ok(new { value = store.Read() }));
        api.MapPost("/state", (ProbeStateInput input, ProbeStore store) =>
        {
            store.Write(input.Value);
            return Results.Ok(new { value = store.Read() });
        });
        display.MapGet("/state", (ProbeStore store) => Results.Ok(new { publicValue = store.Read() }));
    }

    private sealed record ProbeStateInput(string Value);
}
