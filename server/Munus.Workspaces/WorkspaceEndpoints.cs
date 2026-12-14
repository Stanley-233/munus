using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Identity;
using Munus.Persistence;

namespace Munus.Workspaces;

public static class WorkspaceEndpoints
{
    public static void MapWorkspaceCollectionEndpoints(this RouteGroupBuilder workspaces)
    {
        workspaces.MapGet("", ListWorkspacesAsync).RequireAuthorization().WithTags("Workspaces").Produces(401);
        workspaces.MapPost("", CreateWorkspaceAsync).RequireAuthorization()
            .WithTags("Workspaces").Produces<WorkspaceResponse>(201).ProducesValidationProblem().Produces(401);
    }

    public static void MapWorkspaceMemberEndpoints(this RouteGroupBuilder workspace)
    {
        workspace.MapGet("", GetWorkspaceAsync).WithTags("Workspaces");
        workspace.MapGet("/members", ListMembersAsync).RequirePermissionAdministrator().WithTags("Workspaces");
        workspace.MapPost("/members/register", DelegateRegistration.RegisterAsync)
            .RequireWorkspacePermission(WorkspaceAuthorization.RegisterDelegates).WithTags("Workspaces")
            .Produces(204).ProducesValidationProblem().Produces(403);
        workspace.MapPut("/members/{userId:guid}/seat", SetSeatAsync).RequirePermissionAdministrator().WithTags("Workspaces");
    }

    private static async Task<Ok<WorkspaceResponse[]>> ListWorkspacesAsync(
        ClaimsPrincipal user, PlatformDb db, CancellationToken ct)
    {
        var userId = user.UserId();
        var workspaces = await (from member in db.Members
                                join workspace in db.Workspaces on member.WorkspaceId equals workspace.Id
                                where member.UserId == userId
                                orderby workspace.Name, workspace.Id
                                select new WorkspaceResponse(workspace.Id, workspace.Name, workspace.OwnerId,
                                    workspace.OwnerId == userId, member.IsPermissionAdministrator)).ToArrayAsync(ct);
        return TypedResults.Ok(workspaces);
    }

    private static async Task<IResult> CreateWorkspaceAsync(
        CreateWorkspaceRequest request, ClaimsPrincipal user, PlatformDb db, ConferenceAudit audit, CancellationToken ct)
        => await CreateForOwnerAsync(request.Name, user.UserId(), user.UserId(), db, audit, ct);

    internal static async Task<IResult> CreateForOwnerAsync(string? requestedName, Guid ownerId, Guid actorId,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        var name = requestedName?.Trim();
        if (name is null || name.Length is < 1 or > 100)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]> { ["name"] = ["Use 1–100 characters."] });
        }

        var workspace = new Workspace(Guid.NewGuid(), name, ownerId);
        db.Workspaces.Add(workspace);
        db.Members.Add(new WorkspaceMember(workspace.Id, workspace.OwnerId));
        audit.Record(workspace.Id, "conference.created", "conference", workspace.Id, details: new { ownerId });
        await db.SaveChangesAsync(ct);
        return TypedResults.Created($"/api/v1/workspaces/{workspace.Id}",
            new WorkspaceResponse(workspace.Id, workspace.Name, ownerId, actorId == ownerId, false));
    }

    private static async Task<Results<Ok<WorkspaceResponse>, NotFound>> GetWorkspaceAsync(
        Guid workspaceId, ClaimsPrincipal user, PlatformDb db, CancellationToken ct)
    {
        var userId = user.UserId();
        var result = await (from member in db.Members
                            join workspace in db.Workspaces on member.WorkspaceId equals workspace.Id
                            where member.WorkspaceId == workspaceId && member.UserId == userId
                            select new WorkspaceResponse(workspace.Id, workspace.Name, workspace.OwnerId,
                                workspace.OwnerId == userId, member.IsPermissionAdministrator)).SingleOrDefaultAsync(ct);
        return result is null ? TypedResults.NotFound() : TypedResults.Ok(result);
    }

    private static async Task<Ok<WorkspaceMemberResponse[]>> ListMembersAsync(
        Guid workspaceId, PlatformDb db, CancellationToken ct)
    {
        var members = await (from member in db.Members
                             join user in db.Users on member.UserId equals user.Id
                             join workspace in db.Workspaces on member.WorkspaceId equals workspace.Id
                             where member.WorkspaceId == workspaceId
                             orderby user.UserName
                             select new WorkspaceMemberResponse(user.Id, user.UserName!,
                                 workspace.OwnerId == user.Id, member.IsPermissionAdministrator, member.Representation,
                                 member.RoleName, member.SeatShortName)).ToArrayAsync(ct);
        return TypedResults.Ok(members);
    }

    private static async Task<IResult> SetSeatAsync(Guid workspaceId, Guid userId, SeatRequest request,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (request.Representation?.Length > 150 || request.RoleName?.Length > 150 || request.SeatShortName?.Length > 150)
            return TypedResults.BadRequest("Seat labels must be at most 150 characters.");
        var member = await db.Members.FindAsync([workspaceId, userId], ct);
        if (member == null) return TypedResults.NotFound();
        var representation = string.IsNullOrWhiteSpace(request.Representation) ? null : request.Representation.Trim();
        var seatShortName = request.SeatShortName?.Trim() ?? member.SeatShortName;
        if (seatShortName == "") seatShortName = null;
        var role = string.IsNullOrWhiteSpace(request.RoleName) ? null : request.RoleName.Trim();
        if (member.Representation != representation || member.SeatShortName != seatShortName || member.RoleName != role)
        {
            member.Representation = representation;
            member.SeatShortName = seatShortName;
            member.RoleName = role;
            audit.Record(workspaceId, "member.seat-changed", "member", userId, details: new { representation, seatShortName, role });
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }
}

public sealed record CreateWorkspaceRequest(string? Name);
public sealed record WorkspaceResponse(
    Guid Id, string Name, Guid OwnerId, bool IsOwner, bool IsPermissionAdministrator);
public sealed record WorkspaceMemberResponse(Guid UserId, string Username, bool IsOwner, bool IsPermissionAdministrator,
    string? Representation, string? RoleName, string? SeatShortName);
public sealed record SeatRequest(string? Representation, string? RoleName, string? SeatShortName);
