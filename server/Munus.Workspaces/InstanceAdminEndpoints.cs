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
        admin.MapInstanceAudit();
        admin.MapPluginManagement();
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
        PlatformDb db, ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        var owner = await db.Users.Where(u => u.Id == request.OwnerId).Select(u => u.UserName).SingleOrDefaultAsync(ct);
        if (owner == null) return TypedResults.NotFound();
        // CreateForOwnerAsync saves both audit scopes together with the new workspace.
        db.InstanceEvents.Add(new(0, http.ActorId(), "conference.created", $"{request.Name?.Trim()}（所有者 {owner}）",
            clock.GetUtcNow().ToUnixTimeMilliseconds()));
        return await WorkspaceEndpoints.CreateForOwnerAsync(request.Name, request.OwnerId, http.ActorId(), db, audit, ct);
    }

    private static async Task<IResult> CreateUserAsync(RegisterRequest request, UserManager<Account> accounts,
        HttpContext http, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var (account, errors) = await IdentityModule.CreateAccountAsync(accounts, request.Username, request.Password);
        if (account != null)
        {
            db.InstanceEvents.Add(new(0, http.ActorId(), "account.created", account.UserName!,
                clock.GetUtcNow().ToUnixTimeMilliseconds()));
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            return TypedResults.Json(new AccountResponse(account.Id, account.UserName!, false), statusCode: 201);
        }
        if (errors.Any(e => e.Code == nameof(IdentityErrorDescriber.DuplicateUserName)))
            return TypedResults.Problem(statusCode: 409, title: "用户名已被使用。");
        return TypedResults.ValidationProblem(new Dictionary<string, string[]>
            { ["account"] = errors.Select(e => e.Description).ToArray() });
    }

    private static async Task<IResult> PlaceUserAsync(Guid userId, AdminPlacement request, PlatformDb db, HttpContext http,
        ConferenceAudit audit, TimeProvider clock, CancellationToken ct)
    {
        if (request.FromWorkspaceId == request.ToWorkspaceId)
            return TypedResults.BadRequest("来源会议和目标会议必须不同。");
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var username = await db.Users.Where(u => u.Id == userId).Select(u => u.UserName).SingleOrDefaultAsync(ct);
        var target = await db.Workspaces.Where(w => w.Id == request.ToWorkspaceId).Select(w => w.Name).SingleOrDefaultAsync(ct);
        if (username == null || target == null) return TypedResults.NotFound();
        string? sourceName = null;

        if (request.FromWorkspaceId is Guid sourceId)
        {
            var source = await db.Members.SingleOrDefaultAsync(m => m.WorkspaceId == sourceId && m.UserId == userId, ct);
            if (source == null)
                return TypedResults.Problem(statusCode: 409, title: "用户已不属于来源会议，请刷新。");
            var meeting = await db.Workspaces.SingleAsync(w => w.Id == sourceId, ct);
            sourceName = meeting.Name;
            if (meeting.OwnerId == userId)
            {
                if (request.SuccessorId is not Guid successor || successor == userId ||
                    !await db.Members.AnyAsync(m => m.WorkspaceId == sourceId && m.UserId == successor, ct))
                    return TypedResults.Problem(statusCode: 409, title: "请从来源会议的其他成员中指定接任所有者。");
                await db.Workspaces.Where(w => w.Id == sourceId).ExecuteUpdateAsync(
                    update => update.SetProperty(w => w.OwnerId, successor), ct);
                audit.Record(sourceId, "conference.owner-transferred", "conference", sourceId, successor, new { previousOwnerId = userId });
                var newOwner = await db.Users.Where(u => u.Id == successor).Select(u => u.UserName).SingleAsync(ct);
                db.InstanceEvents.Add(new(0, http.ActorId(), "conference.owner-transferred",
                    $"{meeting.Name} · {username} → {newOwner}", clock.GetUtcNow().ToUnixTimeMilliseconds()));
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
        db.InstanceEvents.Add(new(0, http.ActorId(), sourceName == null ? "member.assigned" : "member.moved",
            sourceName == null ? $"{username} → {target}" : $"{username} · {sourceName} → {target}",
            clock.GetUtcNow().ToUnixTimeMilliseconds()));
        audit.Record(request.ToWorkspaceId, request.FromWorkspaceId.HasValue ? "member.moved-in" : "member.assigned",
            "member", userId, request.FromWorkspaceId);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return TypedResults.NoContent();
    }
}

public sealed record AdminCreateConference(string? Name, Guid OwnerId);
public sealed record AdminPlacement(Guid? FromWorkspaceId, Guid ToWorkspaceId, Guid? SuccessorId);
