using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Authorization;
using Munus.Conference;
using Munus.Persistence;
using Munus.Plugin.Abstractions;
using Munus.Plugin.Hosting;

namespace Munus.Registration;

public sealed class RegistrationPlugin : IServerPlugin
{
    public void ConfigureServices(IServiceCollection services) => services.AddRegistration();

    public Task InitializeAsync(IServiceProvider scopedServices) =>
        scopedServices.GetRequiredService<SignupStorage>().MigrateFilesAsync(
            scopedServices.GetRequiredService<IPluginFiles<SignupStorage>>());

    public void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace) =>
        RegistrationModule.MapRegistration(pages, api, workspace);
}

public static partial class RegistrationModule
{
    private const string Key = "registration";
    private const string Manage = "registration.forms.manage";
    private const string Review = "registration.entries.review";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void AddRegistration(this IServiceCollection services)
    {
        services.AddScoped<SignupStorage>();
        services.AddScoped<IConferenceToolFilter, RegistrationTools>();
        services.AddSingleton<IPluginShutdown, Shutdown>();
        services.AddSingleton(new PermissionDefinition(Manage, "管理报名表", "设计、发布及关闭本会报名表。", GrantedToOwner: true));
        services.AddSingleton(new PermissionDefinition(Review, "审核报名", "查阅报名资料、下载附件、审核并导出名单。入会另需邀请或注册权限。", GrantedToOwner: true));
        services.AddRateLimiter(options => options.AddPolicy(Key, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1) })));
    }

    private sealed class RegistrationTools(PlatformDb db, PluginCatalog catalog) : IConferenceToolFilter
    {
        public async Task<string[]> FilterAsync(Guid workspaceId, string[] permissions, CancellationToken ct)
        {
            if (!permissions.Any(p => p is Manage or Review)) return permissions;
            if ((await catalog.EnabledAsync(db, ct)).Contains(Key) &&
                await db.Set<SignupForm>().AnyAsync(f => f.WorkspaceId == workspaceId && f.Enabled, ct)) return permissions;
            return permissions.Where(p => p is not (Manage or Review)).ToArray();
        }
    }

    private sealed class Shutdown : IPluginShutdown
    {
        public string Key => RegistrationModule.Key;
        public Task DisableAsync(PlatformDb db, CancellationToken ct) => db.Set<SignupForm>()
            .Where(f => f.Published).ExecuteUpdateAsync(u => u.SetProperty(f => f.Published, false)
                .SetProperty(f => f.Version, f => f.Version + 1), ct);
    }

    public static void MapRegistration(RouteGroupBuilder root, RouteGroupBuilder api, RouteGroupBuilder workspace)
    {
        var pages = root.MapGroup("/apply").AllowAnonymous().ExcludeFromDescription();
        pages.MapGet("/{publicId:guid}", (HttpContext http) => Asset(http, "index.html", "text/html"));
        pages.MapGet("/form.js", (HttpContext http) => Asset(http, "form.js", "text/javascript"));
        pages.MapGet("/form.css", (HttpContext http) => Asset(http, "form.css", "text/css"));
        pages.MapGet("/brand.svg", (HttpContext http) => Asset(http, "brand.svg", "image/svg+xml"));

        var forms = api.MapGroup("/{publicId:guid}").AllowAnonymous().WithTags("Public registration");
        forms.MapGet("", PublicAsync);
        forms.MapGet("/template", TemplateAsync);
        forms.MapPost("", SubmitAsync).RequireRateLimiting(Key);

        var local = workspace.WithTags("Registration");
        local.MapPut("/enabled", EnableAsync).RequireWorkspaceOwner();
        local.MapGet("", StateAsync);
        var active = local.MapGroup("").AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            var db = http.RequestServices.GetRequiredService<PlatformDb>();
            var id = Guid.Parse(http.Request.RouteValues["workspaceId"]!.ToString()!);
            if (!await db.Set<SignupForm>().AnyAsync(f => f.WorkspaceId == id && f.Enabled, http.RequestAborted))
                return Conflict("本会尚未启用报名。");
            http.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        active.MapPut("/form", SaveAsync).RequireWorkspacePermission(Manage);
        active.MapGet("/entries", EntriesAsync).RequireWorkspacePermission(Review);
        active.MapPost("/analysis", AnalyzeAsync).RequireWorkspacePermission(Review);
        active.MapGet("/files/{id:guid}", DownloadAsync).RequireWorkspacePermission(Review);
        active.MapPost("/review", ReviewAsync).RequireWorkspacePermission(Review);
        active.MapPost("/export", ExportAsync).RequireWorkspacePermission(Review);
        active.MapPost("/remove", RemoveAsync).RequireWorkspaceOwner();
        active.MapPost("/entries/{id:guid}/invitation", InviteAsync).RequireWorkspacePermission(Review)
            .RequireWorkspacePermission(WorkspaceAuthorization.ManageInvitations);
        active.MapPost("/admit", AdmitAsync).RequireWorkspacePermission(Review)
            .RequireWorkspacePermission(WorkspaceAuthorization.RegisterDelegates);
    }

    private static IResult Asset(HttpContext http, string file, string type)
    {
        http.Response.Headers.CacheControl = "no-store";
        http.Response.Headers["Referrer-Policy"] = "no-referrer";
        http.Response.Headers.ContentSecurityPolicy = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'";
        return TypedResults.Stream(typeof(RegistrationModule).Assembly.GetManifestResourceStream("Registration." + file)!,
            type + "; charset=utf-8");
    }

    private static IResult Invalid(string message) => TypedResults.Problem(statusCode: 400, title: message);
    private static IResult Conflict(string message) => TypedResults.Problem(statusCode: 409, title: message);
}
