using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Identity;
using Munus.Persistence;

namespace Munus.Workspaces;

public static class InstanceAdminEndpoints
{
    public static void MapInstanceAdminEndpoints(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin").RequireAuthorization(IdentityModule.InstanceAdministrator)
            .WithTags("Instance administration");
        admin.MapGet("/directory", DirectoryAsync);
        admin.MapPost("/workspaces", CreateConferenceAsync);
        admin.MapPost("/users", CreateUserAsync);
        admin.MapPost("/users/{userId:guid}/placement", PlaceUserAsync);
    }

    private static async Task<IResult> DirectoryAsync(PlatformDb db, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var users = await db.Users.OrderBy(u => u.UserName)
            .Select(u => new AccountResponse(u.Id, u.UserName!, u.IsInstanceAdministrator)).ToArrayAsync(ct);
        var workspaces = await db.Workspaces.OrderBy(w => w.Name).ThenBy(w => w.Id).ToArrayAsync(ct);
        var memberships = await db.Members.Select(m => new { m.UserId, m.WorkspaceId }).ToArrayAsync(ct);
        await transaction.CommitAsync(ct);
        return TypedResults.Ok(new { users, workspaces, memberships });
    }

    private static async Task<IResult> CreateConferenceAsync(AdminCreateConference request, HttpContext http,
        PlatformDb db, ConferenceAudit audit, CancellationToken ct)
    {
        if (!await db.Users.AnyAsync(u => u.Id == request.OwnerId, ct))
            return TypedResults.NotFound();
        return await WorkspaceEndpoints.CreateForOwnerAsync(request.Name, request.OwnerId, http.ActorId(), db, audit, ct);
    }

    private static async Task<IResult> CreateUserAsync(RegisterRequest request, UserManager<Account> accounts)
    {
        var (account, errors) = await IdentityModule.CreateAccountAsync(accounts, request.Username, request.Password);
        if (account != null)
            return TypedResults.Json(new AccountResponse(account.Id, account.UserName!, false), statusCode: 201);
        if (errors.Any(e => e.Code == nameof(IdentityErrorDescriber.DuplicateUserName)))
            return TypedResults.Problem(statusCode: 409, title: "用户名已被使用。");
        return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            { ["account"] = errors.Select(e => e.Description).ToArray() });
    }

    private static async Task<IResult> PlaceUserAsync(Guid userId, AdminPlacement request, PlatformDb db,
        ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        if (request.FromWorkspaceId == request.ToWorkspaceId)
            return TypedResults.BadRequest("来源会议和目标会议必须不同。");
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (!await db.Users.AnyAsync(u => u.Id == userId, ct) ||
            !await db.Workspaces.AnyAsync(w => w.Id == request.ToWorkspaceId, ct))
            return TypedResults.NotFound();

        if (request.FromWorkspaceId is Guid sourceId)
        {
            var source = await db.Members.SingleOrDefaultAsync(m => m.WorkspaceId == sourceId && m.UserId == userId, ct);
            if (source == null)
                return TypedResults.Problem(statusCode: 409, title: "用户已不属于来源会议，请刷新。");
            var meeting = await db.Workspaces.SingleAsync(w => w.Id == sourceId, ct);
            if (meeting.OwnerId == userId)
            {
                if (request.SuccessorId is not Guid successor || successor == userId ||
                    !await db.Members.AnyAsync(m => m.WorkspaceId == sourceId && m.UserId == successor, ct))
                    return TypedResults.Problem(statusCode: 409, title: "请从来源会议的其他成员中指定接任所有者。");
                await db.Workspaces.Where(w => w.Id == sourceId).ExecuteUpdateAsync(
                    update => update.SetProperty(w => w.OwnerId, successor), ct);
                audit.Record(sourceId, "conference.owner-transferred", "conference", sourceId, successor, new { previousOwnerId = userId });
            }
            else if (request.SuccessorId != null)
                return TypedResults.Problem(statusCode: 409, title: "会议所有者已变更，请刷新。");

            source.HasLeft = true;
            source.IsPermissionAdministrator = false;
            await db.GroupMembers.Where(m => m.WorkspaceId == sourceId && m.UserId == userId).ExecuteDeleteAsync(ct);
            var now = clock.GetUtcNow().ToUnixTimeSeconds();
            await db.Invitations.Where(i => i.WorkspaceId == sourceId && i.CreatedBy == userId &&
                    i.UseCount < i.MaxUses && i.RevokedAt == null)
                .ExecuteUpdateAsync(update => update.SetProperty(i => i.RevokedAt, now), ct);
            audit.Record(sourceId, "member.moved-out", "member", userId, request.ToWorkspaceId);
        }
        else if (await db.Members.AnyAsync(m => m.WorkspaceId == request.ToWorkspaceId && m.UserId == userId, ct))
            return TypedResults.Problem(statusCode: 409, title: "该用户已是目标会议成员。");

        await db.AdmitMemberAsync(request.ToWorkspaceId, userId, ct);
        audit.Record(request.ToWorkspaceId, request.FromWorkspaceId.HasValue ? "member.moved-in" : "member.assigned",
            "member", userId, request.FromWorkspaceId);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return TypedResults.NoContent();
    }
}

public sealed record AdminCreateConference(string? Name, Guid OwnerId);
public sealed record AdminPlacement(Guid? FromWorkspaceId, Guid ToWorkspaceId, Guid? SuccessorId);
