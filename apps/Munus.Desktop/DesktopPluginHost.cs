using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

internal sealed record RunningDesktopHost(
    WebApplication App,
    Uri MainOrigin,
    Uri DisplayOrigin,
    DesktopDisplayManager DisplayManager) : IAsyncDisposable
{
    internal Action? RestartWindow { set => App.Services.GetRequiredService<DesktopRestartAction>().Callback = value; }

    public async ValueTask DisposeAsync()
    {
        DisplayManager.Dispose();
        try { await App.StopAsync(); } catch { }
        await App.DisposeAsync();
    }
}

internal sealed class DesktopRestartAction
{
    internal Action? Callback { get; set; }
}

internal static class DesktopPluginHost
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal static bool IsDisplayPath(PathString path)
    {
        var value = path.Value;
        if (string.IsNullOrEmpty(value) || !value.StartsWith("/_munus/plugins/", StringComparison.Ordinal))
            return false;
        var rest = value.AsSpan("/_munus/plugins/".Length);
        var slash = rest.IndexOf('/');
        if (slash <= 0) return false;
        var tail = rest[(slash + 1)..];
        return tail.Equals("display", StringComparison.Ordinal) ||
               tail.StartsWith("display/", StringComparison.Ordinal);
    }

    internal static int ResolvePort(string envVar, int defaultPort)
    {
        var configured = Environment.GetEnvironmentVariable(envVar)?.Trim();
        if (string.IsNullOrEmpty(configured)) return defaultPort;
        if (!int.TryParse(configured, out var port) || port < 0 || port > 65535)
            throw new InvalidOperationException($"Invalid {envVar}: '{configured}'.");
        return port;
    }

    internal static void UseDisplayPortIsolation(WebApplication app, Func<int> getDisplayPort)
    {
        app.Use(async (context, next) =>
        {
            var displayPort = getDisplayPort();
            var isDisplayPort = displayPort > 0 && context.Connection.LocalPort == displayPort;
            var isDisplayRoute = IsDisplayPath(context.Request.Path);
            if (isDisplayPort != isDisplayRoute)
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }
            await next();
        });
    }

    internal static RouteGroupBuilder MapLocalGroup(WebApplication app, string prefix, bool allowViteDevOrigin)
    {
        var routes = app.MapGroup(prefix);
        routes.AddEndpointFilter(async (ctx, next) =>
        {
            var request = ctx.HttpContext.Request;
            var localPort = ctx.HttpContext.Connection.LocalPort;
            var allowedHost = $"127.0.0.1:{localPort}";
            var hostMatches = string.Equals(request.Host.Value, allowedHost, StringComparison.OrdinalIgnoreCase) ||
                (allowViteDevOrigin && string.Equals(request.Host.Value, $"localhost:{localPort}", StringComparison.OrdinalIgnoreCase));
            if (!hostMatches)
                return Results.StatusCode(StatusCodes.Status403Forbidden);

            if (!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method))
            {
                var origin = request.Headers.Origin.ToString();
                var validOrigin = string.Equals(origin, $"http://{allowedHost}", StringComparison.OrdinalIgnoreCase) ||
                    (allowViteDevOrigin && (
                        string.Equals(origin, "http://127.0.0.1:5173", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(origin, "http://localhost:5173", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(origin, $"http://localhost:{localPort}", StringComparison.OrdinalIgnoreCase)));
                if (!validOrigin)
                    return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            ctx.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(ctx);
        });
        return routes;
    }

    internal static void MapPluginEndpoints(
        WebApplication app,
        DesktopPluginRegistry registry,
        DesktopDisplayManager displayManager,
        DesktopPluginInstaller installer,
        bool allowViteDevOrigin)
    {
        var loadedPlugins = registry.Plugins.ToDictionary(p => p.Metadata.Id, p => p.Metadata, StringComparer.Ordinal);
        var userRootFull = Path.GetFullPath(registry.UserPluginsDirectory)
            .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var bundledPluginIds = registry.Plugins
            .Where(p => !Path.GetFullPath(p.Context.PluginDirectory).StartsWith(userRootFull, StringComparison.OrdinalIgnoreCase))
            .Select(p => p.Metadata.Id)
            .Order(StringComparer.Ordinal)
            .ToArray();

        var catalog = MapLocalGroup(app, "/_munus/desktop-plugins", allowViteDevOrigin);
        catalog.MapGet("", (DesktopRestartAction restart) =>
        {
            var (pendingInstalls, pendingRemovals, pendingInstallDetails) = installer.GetPendingState();
            return Results.Ok(new
            {
                plugins = registry.Plugins.Select(p => p.Metadata).ToArray(),
                userPluginsDirectory = registry.UserPluginsDirectory,
                displayOrigin = displayManager.DisplayOrigin.GetLeftPart(UriPartial.Authority),
                sources = installer.ReadSources(),
                pendingInstalls,
                pendingRemovals,
                pendingInstallDetails,
                bundledPluginIds,
                canRestart = restart.Callback is not null,
            });
        });

        catalog.MapPost("/install-github", async (GitHubInstallRequest req, CancellationToken ct) =>
        {
            try
            {
                var result = await installer.InstallFromGitHubAsync(
                    req.Repository,
                    loadedPlugins,
                    ct,
                    allowSameOrDowngrade: req.Force == true);
                return Results.Ok(result);
            }
            catch (PluginVersionConflictException ex)
            {
                return Results.Conflict(new
                {
                    code = ex.Code,
                    title = ex.Message,
                    pluginName = ex.PluginName,
                    currentVersion = ex.CurrentVersion,
                    targetVersion = ex.TargetVersion,
                });
            }
            catch (Exception ex) when (ex is InvalidDataException or FileNotFoundException or HttpRequestException or TaskCanceledException)
            {
                return Results.Problem(statusCode: 400, title: ex.Message);
            }
        });

        catalog.MapPost("/install-zip", async (HttpContext http, CancellationToken ct) =>
        {
            var bodyLimit = http.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (bodyLimit is { IsReadOnly: false }) bodyLimit.MaxRequestBodySize = 105L * 1024 * 1024;
            var force = string.Equals(http.Request.Query["force"], "true", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(http.Request.Query["force"], "1", StringComparison.Ordinal);
            try
            {
                Stream zipStream;
                if (http.Request.HasFormContentType)
                {
                    var form = await http.Request.ReadFormAsync(new FormOptions { MultipartBodyLengthLimit = 105L * 1024 * 1024 }, ct);
                    var file = form.Files.FirstOrDefault() ?? throw new InvalidDataException("请选择要安装的 .zip 插件包。");
                    zipStream = file.OpenReadStream();
                }
                else
                {
                    zipStream = http.Request.Body;
                }

                await using var mem = new MemoryStream();
                await zipStream.CopyToAsync(mem, ct);
                mem.Position = 0;
                var result = installer.InstallFromZipStream(
                    mem,
                    loadedPlugins,
                    sourceKind: "zip",
                    allowSameOrDowngrade: force);
                return Results.Ok(result);
            }
            catch (PluginVersionConflictException ex)
            {
                return Results.Conflict(new
                {
                    code = ex.Code,
                    title = ex.Message,
                    pluginName = ex.PluginName,
                    currentVersion = ex.CurrentVersion,
                    targetVersion = ex.TargetVersion,
                });
            }
            catch (Exception ex) when (ex is InvalidDataException or FileNotFoundException or InvalidOperationException)
            {
                return Results.Problem(statusCode: 400, title: ex.Message);
            }
        });

        catalog.MapPost("/{id}/check-update", async (string id, CancellationToken ct) =>
        {
            var plugin = registry.Plugins.FirstOrDefault(p => p.Metadata.Id == id);
            if (plugin is null) return Results.NotFound(new { title = "未找到已安装的指定插件。" });
            try
            {
                var result = await installer.CheckGitHubUpdateAsync(plugin.Metadata, ct);
                return Results.Ok(result);
            }
            catch (Exception ex) when (ex is InvalidDataException or HttpRequestException or TaskCanceledException)
            {
                return Results.Problem(statusCode: 400, title: ex.Message);
            }
        });

        catalog.MapDelete("/{id}", (string id) =>
        {
            try
            {
                var pendingRestart = installer.Uninstall(id, loadedPlugins);
                return Results.Ok(new { id, pendingRestart });
            }
            catch (InvalidDataException ex)
            {
                return Results.Problem(statusCode: 400, title: ex.Message);
            }
        });

        catalog.MapPost("/open-folder", () =>
        {
            installer.OpenPluginsFolder();
            return Results.NoContent();
        });

        catalog.MapPost("/restart", (DesktopRestartAction restart) =>
        {
            if (restart.Callback is null)
                return Results.Problem(statusCode: 409, title: "当前运行模式不支持自动重启，请手动重新启动 Munus。");
            _ = Task.Run(async () =>
            {
                await Task.Delay(180);
                restart.Callback();
            });
            return Results.Accepted();
        });

        var displayControl = MapLocalGroup(app, "/_munus/display", allowViteDevOrigin);
        displayControl.MapPost("/open", (OpenDisplayRequest request) =>
        {
            if (string.IsNullOrWhiteSpace(request.PluginId) ||
                !registry.Plugins.Any(p => p.Metadata.Id == request.PluginId))
                return Results.NotFound(new { detail = "未找到指定的桌面插件。" });

            try
            {
                var url = displayManager.OpenWindow(request.PluginId, request.Path, request.Title);
                return Results.Ok(new { url = url.AbsoluteUri });
            }
            catch (ArgumentException ex)
            {
                return Results.BadRequest(new { detail = ex.Message });
            }
        });

        foreach (var plugin in registry.Plugins)
        {
            var id = plugin.Metadata.Id;
            var ui = app.MapGroup($"/_munus/plugins/{id}/ui");
            ui.AddEndpointFilter(async (ctx, next) =>
            {
                var headers = ctx.HttpContext.Response.Headers;
                headers.CacheControl = "no-store";
                headers.XContentTypeOptions = "nosniff";
                headers["Referrer-Policy"] = "no-referrer";
                // Sandboxed iframes run with an opaque origin ("null"), so ES module scripts need CORS.
                headers.AccessControlAllowOrigin = "*";
                return await next(ctx);
            });

            var api = MapLocalGroup(app, $"/_munus/plugins/{id}/api", allowViteDevOrigin);

            var display = app.MapGroup($"/_munus/plugins/{id}/display");
            display.AddEndpointFilter(async (ctx, next) =>
            {
                var headers = ctx.HttpContext.Response.Headers;
                headers.CacheControl = "no-store";
                headers.XContentTypeOptions = "nosniff";
                headers["Referrer-Policy"] = "no-referrer";
                return await next(ctx);
            });

            plugin.Instance.MapEndpoints(ui, api, display);
        }
    }

    internal static async Task InitializePluginsAsync(
        WebApplication app, DesktopPluginRegistry registry, CancellationToken ct)
    {
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Munus.DesktopPlugins");
        foreach (var plugin in registry.Plugins)
        {
            try
            {
                await using var scope = app.Services.CreateAsyncScope();
                await plugin.Instance.InitializeAsync(scope.ServiceProvider, plugin.Context, ct);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to initialize desktop plugin {PluginId}", plugin.Metadata.Id);
            }
        }
    }

    internal static async Task<RunningDesktopHost> StartDebugHostAsync(CancellationToken ct = default)
    {
        var mainPort = ResolvePort("MUNUS_DESKTOP_WEB_PORT", 5174);
        var displayPort = ResolvePort("MUNUS_DESKTOP_DISPLAY_PORT", 0);

        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
        {
            ContentRootPath = AppContext.BaseDirectory,
        });
        builder.Configuration.Sources.Clear();

        ListenOptions? mainListen = null;
        ListenOptions? displayListen = null;
        builder.WebHost.ConfigureKestrel(options =>
        {
            options.Listen(IPAddress.Loopback, mainPort, opts => mainListen = opts);
            options.Listen(IPAddress.Loopback, displayPort, opts => displayListen = opts);
        });

        using var startupLogs = LoggerFactory.Create(logging => logging.AddSimpleConsole());
        var registry = DesktopPluginLoader.Load(builder.Services, startupLogs.CreateLogger("Munus.DesktopPlugins"));
        var displayManager = new DesktopDisplayManager();
        var installer = new DesktopPluginInstaller(DesktopPluginLoader.ResolveDataRoot());
        builder.Services.AddSingleton(displayManager);
        builder.Services.AddSingleton(installer);
        builder.Services.AddSingleton<DesktopRestartAction>();

        var app = builder.Build();
        UseDisplayPortIsolation(app, () => displayListen?.IPEndPoint?.Port ?? 0);
        app.MapGet("/_munus/desktop-health", () => Results.Ok(new { status = "ok" }));
        MapPluginEndpoints(app, registry, displayManager, installer, allowViteDevOrigin: true);

        await InitializePluginsAsync(app, registry, ct);
        await app.StartAsync(ct);

        var boundMainPort = mainListen?.IPEndPoint?.Port
            ?? throw new InvalidOperationException("Failed to determine bound desktop host port.");
        var boundDisplayPort = displayListen?.IPEndPoint?.Port
            ?? throw new InvalidOperationException("Failed to determine bound display host port.");

        var mainOrigin = new Uri($"http://127.0.0.1:{boundMainPort}");
        var displayOrigin = new Uri($"http://127.0.0.1:{boundDisplayPort}");
        displayManager.SetDisplayOrigin(displayOrigin);

        return new RunningDesktopHost(app, mainOrigin, displayOrigin, displayManager);
    }

    internal static string FormatReadyMessage(RunningDesktopHost host) =>
        "MUNUS_DESKTOP_HOST_READY:" + JsonSerializer.Serialize(new
        {
            mainUrl = host.MainOrigin.GetLeftPart(UriPartial.Authority),
            displayUrl = host.DisplayOrigin.GetLeftPart(UriPartial.Authority),
        }, Json);

    private sealed record OpenDisplayRequest(string? PluginId, string? Path, string? Title);
    private sealed record GitHubInstallRequest(string? Repository, bool? Force = null);
}
