using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Persistence;
using Munus.Plugin.Abstractions;

namespace Munus.Authorization;

public static class GroupEndpoints
{
    public static void MapGroupEndpoints(this RouteGroupBuilder workspace)
    {
        var endpoints = workspace.MapGroup("").WithTags("Workspace authorization");
        endpoints.MapGet("/access", GetAccessAsync);
        endpoints.MapGet("/permissions", (PermissionCatalog catalog) => TypedResults.Ok(
            new PermissionCatalogResponse(catalog.Permissions, catalog.Bundles))).RequirePermissionAdministrator();
        endpoints.MapPut("/permission-administrators/{userId:guid}", SetAdministratorAsync)
            .RequireWorkspaceOwner().Produces(204).ProducesProblem(400).Produces(404);

        var groups = endpoints.MapGroup("/groups");
        groups.MapGet("", ListGroupsAsync).RequirePermissionAdministrator();
        groups.MapPost("", CreateGroupAsync).RequirePermissionAdministrator()
            .Produces<GroupResponse>(201).ProducesValidationProblem().ProducesProblem(409);
        groups.MapPut("/{groupId:guid}", UpdateGroupAsync).RequirePermissionAdministrator()
            .Produces<GroupResponse>().ProducesValidationProblem().Produces(404).ProducesProblem(409);
        groups.MapDelete("/{groupId:guid}", DeleteGroupAsync).RequirePermissionAdministrator().Produces(204);
        groups.MapPut("/{groupId:guid}/members/{userId:guid}", AddGroupMemberAsync)
            .RequirePermissionAdministrator().Produces(204).Produces(404);
        groups.MapDelete("/{groupId:guid}/members/{userId:guid}", RemoveGroupMemberAsync)
            .RequirePermissionAdministrator().Produces(204);
    }

    private static async Task<Ok<WorkspaceAccessResponse>> GetAccessAsync(
        Guid workspaceId, HttpContext http, WorkspaceAccess access, PlatformDb db, PluginCatalog catalog, CancellationToken ct)
    {
        var membership = await access.FindAsync(workspaceId, http.ActorId(), ct);
        var settings = await db.PluginSettings.ToDictionaryAsync(p => p.Key, p => p.Enabled, ct);
        var enabled = catalog.Plugins.Values.Where(p => settings.GetValueOrDefault(p.Key, p.EnabledByDefault))
            .Select(p => p.Key).ToArray();
        return TypedResults.Ok(new WorkspaceAccessResponse(membership!.IsOwner, membership.IsPermissionAdministrator,
            await access.EffectivePermissionsAsync(membership, ct), enabled));
    }

    private static async Task<IResult> SetAdministratorAsync(Guid workspaceId, Guid userId,
        SetPermissionAdministratorRequest request, HttpContext http, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (request.Enabled is not { } enabled || userId == http.ActorId())
        {
            return TypedResults.Problem(statusCode: 400, title: "The owner has independent administration rights. " +
                "Select another member and specify enabled.");
        }
        var member = await db.Members.FindAsync([workspaceId, userId], ct);
        if (member is null)
        {
            return TypedResults.NotFound();
        }
        if (member.IsPermissionAdministrator != enabled)
        {
            member.IsPermissionAdministrator = enabled;
            audit.Record(workspaceId, "member.administrator-changed", "member", userId, details: new { enabled });
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    private static async Task<Ok<GroupResponse[]>> ListGroupsAsync(
        Guid workspaceId, PlatformDb db, CancellationToken ct)
    {
        var groups = await db.Groups.AsNoTracking().Where(group => group.WorkspaceId == workspaceId)
            .OrderBy(group => group.NormalizedName).ToListAsync(ct);
        var permissions = (await db.GroupPermissions.Where(row => row.WorkspaceId == workspaceId).ToListAsync(ct))
            .ToLookup(row => row.GroupId, row => row.Key);
        var users = (await db.GroupMembers.Where(row => row.WorkspaceId == workspaceId).ToListAsync(ct))
            .ToLookup(row => row.GroupId, row => row.UserId);
        return TypedResults.Ok(groups.Select(group =>
            new GroupResponse(group.Id, group.Name, permissions[group.Id].Order(StringComparer.Ordinal).ToArray(),
                users[group.Id].Order().ToArray())).ToArray());
    }

    private static Task<IResult> CreateGroupAsync(Guid workspaceId, SaveGroupRequest request, PlatformDb db,
        PermissionCatalog catalog, ConferenceAudit audit, CancellationToken ct) =>
        SaveGroupAsync(workspaceId, null, request, db, catalog, audit, ct);

    private static Task<IResult> UpdateGroupAsync(Guid workspaceId, Guid groupId, SaveGroupRequest request, PlatformDb db,
        PermissionCatalog catalog, ConferenceAudit audit, CancellationToken ct) =>
        SaveGroupAsync(workspaceId, groupId, request, db, catalog, audit, ct);

    private static async Task<IResult> SaveGroupAsync(Guid workspaceId, Guid? groupId, SaveGroupRequest request,
        PlatformDb db, PermissionCatalog catalog, ConferenceAudit audit, CancellationToken ct)
    {
        var name = request.Name?.Trim();
        if (name is null || name.Length is < 1 or > 100)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["name"] = ["Use 1–100 characters."] });
        }
        var normalizedName = name.ToUpperInvariant();
        var group = groupId is { } existingId ? await db.Groups.FindAsync([workspaceId, existingId], ct) : null;
        if (groupId.HasValue && group is null)
        {
            return TypedResults.NotFound();
        }
        if (await db.Groups.AnyAsync(row => row.WorkspaceId == workspaceId &&
            row.NormalizedName == normalizedName && row.Id != groupId, ct))
        {
            return TypedResults.Problem(statusCode: 409, title: "A group already uses this name",
                extensions: new Dictionary<string, object?> { ["code"] = "group_name_taken" });
        }

        var currentGrants = groupId.HasValue
            ? await db.GroupPermissions.Where(row => row.WorkspaceId == workspaceId && row.GroupId == groupId).ToListAsync(ct)
            : [];
        var currentKeys = currentGrants.Select(row => row.Key).ToHashSet(StringComparer.Ordinal);
        if (request.PermissionKeys is not { Length: <= 4096 } ||
            request.PermissionKeys.Any(key => key is null || (!catalog.Contains(key) && !currentKeys.Contains(key))))
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                { ["permissionKeys"] = ["Specify an array of registered permission keys."] });
        }

        if (group is null)
        {
            group = new WorkspaceGroup(workspaceId, Guid.NewGuid()) { Name = name, NormalizedName = normalizedName };
            db.Groups.Add(group);
        }
        var oldName = group.Name;
        group.Name = name;
        group.NormalizedName = normalizedName;
        var requestedKeys = request.PermissionKeys.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        var requestedKeySet = requestedKeys.ToHashSet(StringComparer.Ordinal);
        db.GroupPermissions.RemoveRange(currentGrants.Where(grant => !requestedKeySet.Contains(grant.Key)));
        db.GroupPermissions.AddRange(requestedKeys.Where(key => !currentKeys.Contains(key))
            .Select(key => new GroupPermission(workspaceId, group.Id, key)));
        if (!groupId.HasValue || oldName != name || !currentKeys.SetEquals(requestedKeys))
        {
            audit.Record(workspaceId, groupId.HasValue ? "group.updated" : "group.created", "group", group.Id,
                details: new { name, added = requestedKeys.Except(currentKeys), removed = currentKeys.Except(requestedKeys) });
        }
        await db.SaveChangesAsync(ct);

        var users = await db.GroupMembers.Where(row => row.WorkspaceId == workspaceId && row.GroupId == group.Id)
            .OrderBy(row => row.UserId).Select(row => row.UserId).ToArrayAsync(ct);
        var response = new GroupResponse(group.Id, group.Name, requestedKeys, users);
        return groupId.HasValue
            ? TypedResults.Ok(response)
            : TypedResults.Json(response, statusCode: StatusCodes.Status201Created);
    }

    private static async Task<NoContent> DeleteGroupAsync(
        Guid workspaceId, Guid groupId, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (await db.Groups.Where(group => group.WorkspaceId == workspaceId && group.Id == groupId).ExecuteDeleteAsync(ct) > 0)
        {
            audit.Record(workspaceId, "group.deleted", "group", groupId);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    private static async Task<IResult> AddGroupMemberAsync(Guid workspaceId, Guid groupId, Guid userId,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (!await db.Groups.AnyAsync(row => row.WorkspaceId == workspaceId && row.Id == groupId, ct) ||
            !await db.Members.AnyAsync(row => row.WorkspaceId == workspaceId && row.UserId == userId, ct))
        {
            return TypedResults.NotFound();
        }
        if (!await db.GroupMembers.AnyAsync(row =>
            row.WorkspaceId == workspaceId && row.GroupId == groupId && row.UserId == userId, ct))
        {
            db.GroupMembers.Add(new GroupMember(workspaceId, groupId, userId));
            audit.Record(workspaceId, "member.group-added", "member", userId, groupId);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> RemoveGroupMemberAsync(
        Guid workspaceId, Guid groupId, Guid userId, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (await db.GroupMembers.Where(row => row.WorkspaceId == workspaceId && row.GroupId == groupId && row.UserId == userId)
            .ExecuteDeleteAsync(ct) > 0)
        {
            audit.Record(workspaceId, "member.group-removed", "member", userId, groupId);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }
}

public sealed record SetPermissionAdministratorRequest(bool? Enabled);
public sealed record SaveGroupRequest(string? Name, string[]? PermissionKeys);
public sealed record GroupResponse(Guid Id, string Name, string[] PermissionKeys, Guid[] UserIds);
public sealed record WorkspaceAccessResponse(bool IsOwner, bool IsPermissionAdministrator, string[] PermissionKeys, string[] EnabledPlugins);
public sealed record PermissionCatalogResponse(
    IReadOnlyList<PermissionDefinition> Permissions, IReadOnlyList<PermissionBundle> Bundles);
