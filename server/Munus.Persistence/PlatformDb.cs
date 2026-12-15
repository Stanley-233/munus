using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Munus.Persistence;

public sealed class PlatformDb(DbContextOptions<PlatformDb> options)
    : IdentityUserContext<Account, Guid>(options)
{
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Workspace> Workspaces => Set<Workspace>();
    public DbSet<WorkspaceMember> Members => Set<WorkspaceMember>();
    public DbSet<Invitation> Invitations => Set<Invitation>();
    public DbSet<InvitationGroup> InvitationGroups => Set<InvitationGroup>();
    public DbSet<WorkspaceGroup> Groups => Set<WorkspaceGroup>();
    public DbSet<GroupMember> GroupMembers => Set<GroupMember>();
    public DbSet<GroupPermission> GroupPermissions => Set<GroupPermission>();
    public DbSet<ConferenceRound> Rounds => Set<ConferenceRound>();
    public DbSet<RoundSchedule> RoundSchedules => Set<RoundSchedule>();
    public DbSet<TimeAnchor> TimeAnchors => Set<TimeAnchor>();
    public DbSet<Instruction> Instructions => Set<Instruction>();
    public DbSet<InstructionRevision> InstructionRevisions => Set<InstructionRevision>();
    public DbSet<InstructionReview> InstructionReviews => Set<InstructionReview>();
    public DbSet<ConferenceMessage> Messages => Set<ConferenceMessage>();
    public DbSet<MessageRecipient> MessageRecipients => Set<MessageRecipient>();
    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();
    public DbSet<InstanceEvent> InstanceEvents => Set<InstanceEvent>();
    public DbSet<PluginSetting> PluginSettings => Set<PluginSetting>();

    public async Task AdmitMemberAsync(Guid workspaceId, Guid userId, CancellationToken ct)
    {
        var prior = await Members.IgnoreQueryFilters()
            .SingleOrDefaultAsync(m => m.WorkspaceId == workspaceId && m.UserId == userId, ct);
        if (prior is null)
            Members.Add(new WorkspaceMember(workspaceId, userId));
        else if (prior.HasLeft)
        {
            prior.HasLeft = false;
            prior.Representation = null;
            prior.SeatShortName = null;
            prior.RoleName = null;
            prior.IsPermissionAdministrator = false;
        }
    }

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);
        ConferenceSchema.Configure(builder);
        RegistrationSchema.Configure(builder);
        ConferenceDesignSchema.Configure(builder);
        builder.Entity<InstanceEvent>().HasOne<Account>().WithMany().HasForeignKey(e => e.ActorId)
            .OnDelete(DeleteBehavior.Restrict);
        builder.Entity<PluginSetting>().HasKey(p => p.Key);
        builder.Entity<RoundSchedule>(entity =>
        {
            entity.HasOne<Workspace>().WithMany().HasForeignKey(r => r.ConferenceId);
            entity.HasIndex(r => r.DeadlineMs);
        });
        builder.Entity<TimeAnchor>(entity =>
        {
            entity.HasKey(a => new { a.ConferenceId, a.Version });
            entity.HasOne<Workspace>().WithMany().HasForeignKey(a => a.ConferenceId);
        });
        builder.Entity<Session>(entity =>
        {
            entity.HasKey(session => session.TokenHash);
            entity.HasIndex(session => session.ExpiresAt);
            entity.HasOne<Account>().WithMany().HasForeignKey(session => session.UserId);
        });
        builder.Entity<Workspace>().HasOne<Account>().WithMany()
            .HasForeignKey(workspace => workspace.OwnerId).OnDelete(DeleteBehavior.Restrict);
        builder.Entity<WorkspaceMember>(entity =>
        {
            entity.HasKey(member => new { member.WorkspaceId, member.UserId });
            entity.HasQueryFilter(member => !member.HasLeft);
            entity.HasOne<Workspace>().WithMany().HasForeignKey(member => member.WorkspaceId);
            entity.HasOne<Account>().WithMany().HasForeignKey(member => member.UserId);
        });
        builder.Entity<WorkspaceGroup>(entity =>
        {
            entity.HasKey(group => new { group.WorkspaceId, group.Id });
            entity.HasIndex(group => new { group.WorkspaceId, group.NormalizedName }).IsUnique();
            entity.HasOne<Workspace>().WithMany().HasForeignKey(group => group.WorkspaceId);
        });
        builder.Entity<GroupMember>(entity =>
        {
            entity.HasKey(member => new { member.WorkspaceId, member.GroupId, member.UserId });
            entity.HasOne<WorkspaceGroup>().WithMany()
                .HasForeignKey(member => new { member.WorkspaceId, Id = member.GroupId });
            entity.HasOne<WorkspaceMember>().WithMany()
                .HasForeignKey(member => new { member.WorkspaceId, member.UserId });
        });
        builder.Entity<GroupPermission>(entity =>
        {
            entity.HasKey(permission => new { permission.WorkspaceId, permission.GroupId, permission.Key });
            entity.HasOne<WorkspaceGroup>().WithMany()
                .HasForeignKey(permission => new { permission.WorkspaceId, Id = permission.GroupId });
        });
        builder.Entity<Invitation>(entity =>
        {
            entity.Property(invitation => invitation.MaxUses).HasDefaultValue(1);
            entity.Property(invitation => invitation.UseCount).HasDefaultValue(0);
            entity.HasIndex(invitation => invitation.TokenHash).IsUnique();
            entity.HasOne<Workspace>().WithMany().HasForeignKey(invitation => invitation.WorkspaceId);
            entity.HasOne<Account>().WithMany().HasForeignKey(invitation => invitation.CreatedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });
        builder.Entity<InvitationGroup>(entity =>
        {
            entity.HasKey(group => new { group.InvitationId, group.GroupId });
            entity.HasOne<Invitation>().WithMany(invitation => invitation.Groups)
                .HasForeignKey(group => group.InvitationId);
        });
    }
}

public sealed class Account : IdentityUser<Guid>
{
    public bool IsInstanceAdministrator { get; set; }
    public bool MustChangePassword { get; set; }
}

public sealed record InstanceEvent(long Id, Guid ActorId, string Action, string Target, long OccurredAt);
public sealed record PluginSetting(string Key)
{
    public bool Enabled { get; set; }
}

public sealed record Session(string TokenHash, Guid UserId, long ExpiresAt)
{
    public const string ClaimType = "munus:session";
}
public sealed record Workspace(Guid Id, string Name, Guid OwnerId)
{
    public bool InstructionSubmissionPaused { get; set; }
}
public sealed record WorkspaceMember(Guid WorkspaceId, Guid UserId)
{
    public bool HasLeft { get; set; }
    public bool IsPermissionAdministrator { get; set; }
    public string? Representation { get; set; }
    public string? SeatShortName { get; set; }
    public string? RoleName { get; set; }
}

public sealed record WorkspaceGroup(Guid WorkspaceId, Guid Id)
{
    public required string Name { get; set; }
    public required string NormalizedName { get; set; }
}

public sealed record GroupMember(Guid WorkspaceId, Guid GroupId, Guid UserId);
public sealed record GroupPermission(Guid WorkspaceId, Guid GroupId, string Key);

public sealed record Invitation(Guid Id, Guid WorkspaceId, string TokenHash, Guid CreatedBy, long ExpiresAt)
{
    public int MaxUses { get; init; } = 1;
    public int UseCount { get; set; }
    public long? RevokedAt { get; set; }
    public long? RedeemedAt { get; set; }
    public Guid? RedeemedBy { get; set; }
    public List<InvitationGroup> Groups { get; } = [];
}

public sealed record InvitationGroup(Guid InvitationId, Guid GroupId);
