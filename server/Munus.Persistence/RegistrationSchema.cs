using Microsoft.EntityFrameworkCore;

namespace Munus.Persistence;

public sealed class SignupForm
{
    public Guid WorkspaceId { get; init; }
    public Guid PublicId { get; init; } = Guid.NewGuid();
    public bool Enabled { get; set; }
    public bool Published { get; set; }
    public int Version { get; set; }
    public string? DefinitionJson { get; set; }
    public long? ClosesAt { get; set; }
}

public sealed class SignupEntry
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public Guid WorkspaceId { get; init; }
    public int Version { get; init; }
    public long SubmittedAt { get; init; }
    public required string AnswersJson { get; init; }
    public string Decision { get; set; } = "pending";
    public Guid? AccountId { get; set; }
    public Guid? InvitationId { get; set; }
    public Invitation? Invitation { get; set; }
}

public sealed record SignupFile(Guid Id, Guid WorkspaceId, Guid? EntryId, string Name, long Size);

internal static class RegistrationSchema
{
    internal static void Configure(ModelBuilder model)
    {
        var form = model.Entity<SignupForm>();
        form.HasKey(x => x.WorkspaceId);
        form.HasIndex(x => x.PublicId).IsUnique();
        form.HasOne<Workspace>().WithOne().HasForeignKey<SignupForm>(x => x.WorkspaceId);
        var entry = model.Entity<SignupEntry>();
        entry.HasIndex(x => new { x.WorkspaceId, x.SubmittedAt });
        entry.HasOne<SignupForm>().WithMany().HasForeignKey(x => x.WorkspaceId);
        entry.HasOne(x => x.Invitation).WithMany().HasForeignKey(x => x.InvitationId).OnDelete(DeleteBehavior.Restrict);
        entry.HasOne<Account>().WithMany().HasForeignKey(x => x.AccountId).OnDelete(DeleteBehavior.Restrict);
        var file = model.Entity<SignupFile>();
        file.HasOne<SignupForm>().WithMany().HasForeignKey(x => x.WorkspaceId);
        file.HasOne<SignupEntry>().WithMany().HasForeignKey(x => x.EntryId).OnDelete(DeleteBehavior.Cascade);
    }
}
