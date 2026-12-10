using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Identity;
using Munus.Persistence;

namespace Munus.Workspaces;

public static class InvitationEndpoints
{
    public static void MapInvitationManagementEndpoints(this RouteGroupBuilder workspace)
    {
        var invitations = workspace.MapGroup("/invitations").WithTags("Invitations");
        invitations.MapGet("", ListInvitationsAsync)
            .RequireWorkspacePermission(WorkspaceAuthorization.ManageInvitations);
        invitations.MapPost("", CreateInvitationAsync)
            .RequireWorkspacePermission(WorkspaceAuthorization.ManageInvitations)
            .Produces<CreatedInvitationResponse>(201).ProducesValidationProblem().Produces(403);
        invitations.MapDelete("/{invitationId:guid}", RevokeInvitationAsync)
            .RequireWorkspacePermission(WorkspaceAuthorization.ManageInvitations).Produces(204).Produces(404);
    }

    public static void MapInvitationRedemptionEndpoints(this IEndpointRouteBuilder api)
    {
        var invitations = api.MapGroup("/invitations").WithTags("Invitations");
        invitations.MapPost("/accept", AcceptInvitationAsync).RequireAuthorization()
            .RequireRateLimiting(IdentityModule.CredentialRequests)
            .Produces<JoinedWorkspaceResponse>().Produces(401).ProducesProblem(409).ProducesProblem(410).Produces(429);
        invitations.MapPost("/register", RegisterWithInvitationAsync).AllowAnonymous()
            .RequireRateLimiting(IdentityModule.CredentialRequests)
            .Produces<InvitationRegistrationResponse>(201).ProducesValidationProblem().ProducesProblem(410).Produces(429);
    }

    private static async Task<Ok<InvitationResponse[]>> ListInvitationsAsync(
        Guid workspaceId, PlatformDb db, TimeProvider clock, CancellationToken ct)
    {
        var invitations = await db.Invitations.AsNoTracking().Include(invitation => invitation.Groups)
            .Where(invitation => invitation.WorkspaceId == workspaceId)
            .OrderByDescending(invitation => invitation.ExpiresAt).ToListAsync(ct);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        return TypedResults.Ok(invitations.Select(invitation => ToResponse(invitation, now)).ToArray());
    }

    private static async Task<IResult> CreateInvitationAsync(
        Guid workspaceId, CreateInvitationRequest request, HttpContext http, PlatformDb db,
        WorkspaceAccess access, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var expiresInHours = request.ExpiresInHours ?? 24;
        var maxUses = request.MaxUses ?? 1;
        if (maxUses < 1)
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                { ["maxUses"] = ["Maximum uses must be a positive integer."] });
        if (expiresInHours is < 1 or > 168 || request.GroupIds is { Length: > 100 })
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                { ["invitation"] = ["Choose 1–168 hours and up to 100 groups."] });
        }
        var userId = http.ActorId();
        var groupIds = request.GroupIds?.Distinct().ToArray() ?? [];
        if (groupIds.Length > 0)
        {
            var membership = await access.FindAsync(workspaceId, userId, ct);
            if (membership?.CanAdminister != true)
            {
                return TypedResults.Forbid();
            }
            if (!await GroupsExistAsync(db, workspaceId, groupIds, ct))
            {
                return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                    { ["groupIds"] = ["Select existing groups from this workspace."] });
            }
        }

        var now = clock.GetUtcNow();
        var token = SecretToken.Create();
        var invitation = new Invitation(Guid.NewGuid(), workspaceId, SecretToken.Hash(token), userId,
            now.AddHours(expiresInHours).ToUnixTimeSeconds()) { MaxUses = maxUses };
        invitation.Groups.AddRange(groupIds.Select(groupId => new InvitationGroup(invitation.Id, groupId)));
        db.Invitations.Add(invitation);
        audit.Record(workspaceId, "invitation.created", "invitation", invitation.Id, details: new { groupIds, maxUses });
        await db.SaveChangesAsync(ct);
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Json(new CreatedInvitationResponse(token, ToResponse(invitation, now.ToUnixTimeSeconds())),
            statusCode: StatusCodes.Status201Created);
    }

    private static async Task<IResult> RevokeInvitationAsync(
        Guid workspaceId, Guid invitationId, PlatformDb db, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        var invitation = await db.Invitations.FindAsync([invitationId], ct);
        if (invitation is null || invitation.WorkspaceId != workspaceId)
        {
            return TypedResults.NotFound();
        }
        if (invitation.UseCount < invitation.MaxUses && invitation.RevokedAt is null)
        {
            invitation.RevokedAt = clock.GetUtcNow().ToUnixTimeSeconds();
            audit.Record(workspaceId, "invitation.revoked", "invitation", invitation.Id);
            await db.SaveChangesAsync(ct);
        }
        return TypedResults.NoContent();
    }

    private static async Task<IResult> AcceptInvitationAsync(AcceptInvitationRequest request, HttpContext http,
        PlatformDb db, WorkspaceAccess access, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        var invitation = await FindRedeemableAsync(request.Token, db, access, now, ct);
        if (invitation is null)
        {
            return InvalidInvitation();
        }
        var userId = http.ActorId();
        if (await db.Members.AnyAsync(row => row.WorkspaceId == invitation.WorkspaceId && row.UserId == userId, ct))
        {
            return TypedResults.Problem(statusCode: 409, title: "Already a member",
                extensions: new Dictionary<string, object?> { ["code"] = "already_a_member" });
        }
        var workspace = await RedeemAsync(invitation, userId, db, audit, now, ct);
        await transaction.CommitAsync(ct);
        return TypedResults.Ok(workspace);
    }

    private static async Task<IResult> RegisterWithInvitationAsync(RegisterInvitationRequest request, HttpContext http,
        PlatformDb db, WorkspaceAccess access, UserManager<Account> accounts, TimeProvider clock, ConferenceAudit audit, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var now = clock.GetUtcNow().ToUnixTimeSeconds();
        var invitation = await FindRedeemableAsync(request.Token, db, access, now, ct);
        if (invitation is null)
        {
            return InvalidInvitation();
        }

        var result = await IdentityModule.CreateAccountAsync(accounts, request.Username, request.Password);
        if (result.Account is null)
        {
            return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                { ["account"] = result.Errors.Select(error => error.Description).ToArray() });
        }
        var workspace = await RedeemAsync(invitation, result.Account.Id, db, audit, now, ct);
        var session = await IdentityModule.IssueSessionAsync(db, result.Account, clock, http, ct);
        await transaction.CommitAsync(ct);
        http.Response.Headers.CacheControl = "no-store";
        return TypedResults.Json(new InvitationRegistrationResponse(session, workspace),
            statusCode: StatusCodes.Status201Created);
    }

    private static async Task<Invitation?> FindRedeemableAsync(string? token,
        PlatformDb db, WorkspaceAccess access, long now, CancellationToken ct)
    {
        if (!SecretToken.IsValid(token))
        {
            return null;
        }
        var hash = SecretToken.Hash(token!);
        var invitation = await db.Invitations.Include(row => row.Groups).SingleOrDefaultAsync(
            row => row.TokenHash == hash && row.ExpiresAt > now && row.RevokedAt == null && row.UseCount < row.MaxUses, ct);
        if (invitation is null)
        {
            return null;
        }
        var inviter = await access.FindAsync(invitation.WorkspaceId, invitation.CreatedBy, ct);
        if (inviter is null || !await access.HasPermissionAsync(inviter, WorkspaceAuthorization.ManageInvitations, ct))
        {
            return null;
        }
        var groupIds = invitation.Groups.Select(group => group.GroupId).ToArray();
        return groupIds.Length == 0 || (inviter.CanAdminister &&
            await GroupsExistAsync(db, invitation.WorkspaceId, groupIds, ct)) ? invitation : null;
    }

    private static async Task<JoinedWorkspaceResponse> RedeemAsync(
        Invitation invitation, Guid userId, PlatformDb db, ConferenceAudit audit, long now, CancellationToken ct)
    {
        var workspace = await db.Workspaces.SingleAsync(row => row.Id == invitation.WorkspaceId, ct);
        await db.AdmitMemberAsync(workspace.Id, userId, ct);
        db.GroupMembers.AddRange(invitation.Groups.Select(group => new GroupMember(workspace.Id, group.GroupId, userId)));
        invitation.UseCount++;
        if (invitation.UseCount == invitation.MaxUses)
        {
            invitation.RedeemedAt = now;
            invitation.RedeemedBy = userId;
        }
        audit.Record(workspace.Id, "member.joined", "member", userId, invitation.Id,
            new { groupIds = invitation.Groups.Select(g => g.GroupId) }, joiningAccountId: userId);
        await db.SaveChangesAsync(ct);
        return new JoinedWorkspaceResponse(workspace.Id, workspace.Name);
    }

    private static async Task<bool> GroupsExistAsync(PlatformDb db, Guid workspaceId, Guid[] groupIds, CancellationToken ct) =>
        await db.Groups.CountAsync(group => group.WorkspaceId == workspaceId && groupIds.Contains(group.Id), ct)
        == groupIds.Length;

    private static ProblemHttpResult InvalidInvitation() => TypedResults.Problem(
        statusCode: 410, title: "Invitation is unavailable",
        extensions: new Dictionary<string, object?> { ["code"] = "invitation_unavailable" });

    private static InvitationResponse ToResponse(Invitation invitation, long now)
    {
        var status = invitation.UseCount >= invitation.MaxUses ? "redeemed" : invitation.RevokedAt.HasValue ? "revoked"
            : invitation.ExpiresAt <= now ? "expired" : "pending";
        return new InvitationResponse(invitation.Id, invitation.CreatedBy, DateTimeOffset.FromUnixTimeSeconds(invitation.ExpiresAt),
            invitation.Groups.Select(group => group.GroupId).Order().ToArray(), status, invitation.RedeemedBy,
            invitation.MaxUses, invitation.UseCount);
    }
}

public sealed record CreateInvitationRequest(int? ExpiresInHours, Guid[]? GroupIds, int? MaxUses);
public sealed record InvitationResponse(Guid Id, Guid CreatedBy, DateTimeOffset ExpiresAt,
    Guid[] GroupIds, string Status, Guid? RedeemedBy, int MaxUses, int UseCount);
public sealed record CreatedInvitationResponse(string Token, InvitationResponse Invitation);
public sealed record AcceptInvitationRequest(string? Token);
public sealed record RegisterInvitationRequest(string? Token, string? Username, string? Password);
public sealed record JoinedWorkspaceResponse(Guid Id, string Name);
public sealed record InvitationRegistrationResponse(SessionResponse Session, JoinedWorkspaceResponse Workspace);
