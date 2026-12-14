using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Authorization;

public static class WorkspaceAuthorization
{
    public const string ManageInvitations = "workspace.invitations.manage";
    public const string RegisterDelegates = "workspace.members.register";
    public const string ManageInstructionTemplates = "conference.instructions.templates.manage";
    public const string ManageInstructionIntake = "conference.instructions.intake.manage";
    public const string ManageTimeline = "conference.timeline.manage";
    public const string ManageMessageTemplates = "conference.messages.templates.manage";
    private const string Policy = "workspace-access";

    public static void AddWorkspaceAuthorization(this IServiceCollection services)
    {
        services.AddSingleton(new PermissionDefinition(
            ManageInvitations, "管理邀请", "创建、查看和撤销本会议的邀请。"));
        services.AddSingleton(new PermissionDefinition(
            RegisterDelegates, "批量注册代表", "为本会创建普通账号并设置席位。分配用户组还需要会议管理权限。"));
        services.AddSingleton<PermissionCatalog>();
        services.AddScoped<WorkspaceAccess>();
        services.AddHttpContextAccessor();
        services.AddScoped<ConferenceAudit>();
        services.AddSingleton<WorkspaceChanges>();
        services.AddScoped<IAuthorizationHandler, WorkspaceAuthorizationHandler>();
        services.AddAuthorizationBuilder().AddPolicy(Policy, policy =>
            policy.RequireAuthenticatedUser().AddRequirements(new WorkspaceRequirement()));
    }

    public static RouteGroupBuilder RequireWorkspaceMembership(this RouteGroupBuilder workspace)
    {
        workspace.RequireAuthorization(Policy);
        workspace.AddEndpointFilter(AuthorizeWorkspaceWriteAsync);
        return workspace;
    }

    public static RouteHandlerBuilder RequireWorkspacePermission(this RouteHandlerBuilder endpoint, string key) =>
        endpoint.WithMetadata(new WorkspaceAccessRule(Permission: key));

    public static RouteHandlerBuilder RequirePermissionAdministrator(this RouteHandlerBuilder endpoint) =>
        endpoint.WithMetadata(new WorkspaceAccessRule(Administrator: true));

    public static RouteHandlerBuilder RequireWorkspaceOwner(this RouteHandlerBuilder endpoint) =>
        endpoint.WithMetadata(new WorkspaceAccessRule(Owner: true));

    public static Guid ActorId(this HttpContext http) =>
        Guid.Parse(http.User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static async ValueTask<object?> AuthorizeWorkspaceWriteAsync(
        EndpointFilterInvocationContext invocation, EndpointFilterDelegate next)
    {
        var http = invocation.HttpContext;
        if (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method) ||
            HttpMethods.IsOptions(http.Request.Method))
        {
            return await next(invocation);
        }

        var ct = http.RequestAborted;
        var db = http.RequestServices.GetRequiredService<PlatformDb>();
        // SQLite takes the write lock before the permission is checked again.
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var authorization = http.RequestServices.GetRequiredService<IAuthorizationService>();
        if (!(await authorization.AuthorizeAsync(http.User, http, Policy)).Succeeded)
        {
            return TypedResults.Forbid();
        }
        var result = await next(invocation);
        if (result is not IStatusCodeHttpResult { StatusCode: >= 400 })
        {
            await transaction.CommitAsync(ct);
            if (http.GetEndpoint()?.Metadata.GetMetadata<WorkspaceChanges.NotifyAfterCommit>() != null)
                http.RequestServices.GetRequiredService<WorkspaceChanges>().Wake(Guid.Parse(http.Request.RouteValues["workspaceId"]!.ToString()!));
        }
        return result;
    }

    private sealed class WorkspaceRequirement : IAuthorizationRequirement;
    private sealed record WorkspaceAccessRule(string? Permission = null, bool Administrator = false, bool Owner = false);

    private sealed class WorkspaceAuthorizationHandler(WorkspaceAccess access, PermissionCatalog catalog)
        : AuthorizationHandler<WorkspaceRequirement>
    {
        protected override async Task HandleRequirementAsync(
            AuthorizationHandlerContext context, WorkspaceRequirement requirement)
        {
            if (context.Resource is not HttpContext http ||
                !Guid.TryParse(http.Request.RouteValues["workspaceId"]?.ToString(), out var workspaceId) ||
                !Guid.TryParse(context.User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId))
            {
                return;
            }

            var membership = await access.FindAsync(workspaceId, userId, http.RequestAborted);
            if (membership is null)
            {
                return;
            }

            var rules = http.GetEndpoint()?.Metadata.GetOrderedMetadata<WorkspaceAccessRule>() ?? [];
            foreach (var rule in rules)
            {
                if ((rule.Owner && !membership.IsOwner) || (rule.Administrator && !membership.CanAdminister) ||
                    (rule.Permission is { } key &&
                     (!catalog.Contains(key) || !await access.HasPermissionAsync(membership, key, http.RequestAborted))))
                {
                    return;
                }
            }
            context.Succeed(requirement);
        }
    }
}

public sealed record WorkspaceAccessInfo(Guid WorkspaceId, Guid UserId, bool IsOwner, bool IsPermissionAdministrator)
{
    public bool CanAdminister => IsOwner || IsPermissionAdministrator;
}

public sealed class WorkspaceAccess(PlatformDb db, PermissionCatalog catalog)
{
    private static readonly string[] OwnerPermissions = [WorkspaceAuthorization.ManageInstructionTemplates,
        WorkspaceAuthorization.ManageMessageTemplates, WorkspaceAuthorization.ManageInstructionIntake,
        WorkspaceAuthorization.ManageTimeline];

    public Task<WorkspaceAccessInfo?> FindAsync(Guid workspaceId, Guid userId, CancellationToken ct) =>
        (from member in db.Members
         join workspace in db.Workspaces on member.WorkspaceId equals workspace.Id
         where member.WorkspaceId == workspaceId && member.UserId == userId
         select new WorkspaceAccessInfo(workspaceId, userId, workspace.OwnerId == userId, member.IsPermissionAdministrator))
        .SingleOrDefaultAsync(ct);

    public Task<bool> HasPermissionAsync(WorkspaceAccessInfo membership, string key, CancellationToken ct) =>
        (membership.IsOwner && OwnerPermissions.Contains(key))
            || (membership.CanAdminister && key is WorkspaceAuthorization.ManageInvitations or WorkspaceAuthorization.RegisterDelegates)
            ? Task.FromResult(true)
            : GrantedPermissions(membership).AnyAsync(permission => permission == key, ct);

    public async Task<string[]> EffectivePermissionsAsync(WorkspaceAccessInfo membership, CancellationToken ct)
    {
        var grants = (await GrantedPermissions(membership).ToListAsync(ct)).Where(catalog.Contains);
        if (membership.CanAdminister)
        {
            grants = grants.Append(WorkspaceAuthorization.ManageInvitations).Append(WorkspaceAuthorization.RegisterDelegates);
        }
        if (membership.IsOwner) grants = grants.Concat(OwnerPermissions);
        return grants.Distinct().Order(StringComparer.Ordinal).ToArray();
    }

    private IQueryable<string> GrantedPermissions(WorkspaceAccessInfo membership) =>
        from groupMember in db.GroupMembers
        join permission in db.GroupPermissions on new { groupMember.WorkspaceId, groupMember.GroupId }
            equals new { permission.WorkspaceId, permission.GroupId }
        where groupMember.WorkspaceId == membership.WorkspaceId && groupMember.UserId == membership.UserId
        select permission.Key;
}
