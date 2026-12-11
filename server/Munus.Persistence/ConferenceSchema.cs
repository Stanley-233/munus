using Microsoft.EntityFrameworkCore;

namespace Munus.Persistence;

public sealed record ConferenceRound(Guid ConferenceId, Guid Id, int Number, string Name, long StartedAt)
{
    public int? CycleNumber { get; init; }
    [System.Text.Json.Serialization.JsonIgnore]
    public string? PlanStepJson { get; init; }
}

public abstract class ConferenceEntry
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public required Guid ConferenceId { get; init; }
    public Guid? RoundId { get; init; }
    public required long CreatedAt { get; init; }
}

public sealed class Instruction : ConferenceEntry
{
    public required Guid SubmitterId { get; init; }
    public string Status { get; set; } = InstructionStatus.Submitted;
    public int Version { get; set; } = 1;
    public int RevisionNumber { get; set; } = 1;
}

public static class InstructionStatus
{
    public const string Submitted = "submitted";
    public const string InProgress = "inProgress";
    public const string Returned = "returned";
    public const string Approved = "approved";
    public const string Feedbacked = "feedbacked";
    public const string Rejected = "rejected";

    public static bool IsReviewDecision(string? value) =>
        value is InProgress or Returned or Approved or Rejected or Feedbacked;
}

public sealed record InstructionRevision(Guid ConferenceId, Guid InstructionId, int Number,
    string Title, string Content, string? Type, long SubmittedAt)
{
    public long? SimulationAtMs { get; init; }
    public Guid? TemplateId { get; init; }
    public int? TemplateVersion { get; init; }
    [System.Text.Json.Serialization.JsonIgnore]
    public string? FieldValuesJson { get; init; }
    [System.ComponentModel.DataAnnotations.Schema.NotMapped]
    public System.Text.Json.JsonElement? FieldValues => FieldValuesJson == null ? null :
        System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(FieldValuesJson);
}

public sealed record InstructionReview(Guid Id, Guid ConferenceId, Guid InstructionId, int RevisionNumber,
    int Version, Guid ReviewerId, string FromStatus, string ToStatus, string? Feedback, string? InternalNote,
    bool IsInternalOnly, long CreatedAt)
{
    public long? SimulationAtMs { get; init; }
}

public sealed class ConferenceMessage : ConferenceEntry
{
    public long? SimulationAtMs { get; init; }
    public required Guid SenderId { get; init; }
    public required string Title { get; init; }
    public required string Content { get; init; }
    public required bool IsBroadcast { get; init; }
    public long? RevokedAt { get; set; }
}

public sealed record MessageRecipient(Guid ConferenceId, Guid MessageId, Guid UserId, long ReadableAt);
public sealed record MessageRead(Guid ConferenceId, Guid MessageId, Guid UserId, long ReadAt);

public sealed record AuditEvent(long Id, Guid ConferenceId, Guid? ActorId, string Source, string Action,
    string TargetType, Guid TargetId, Guid? RelatedId, long OccurredAt, string? DetailsJson);

internal static class ConferenceSchema
{
    internal static void Configure(ModelBuilder model)
    {
        var rounds = model.Entity<ConferenceRound>();
        rounds.HasKey(x => new { x.ConferenceId, x.Id });
        rounds.HasIndex(x => new { x.ConferenceId, x.Number }).IsUnique();
        rounds.HasOne<Workspace>().WithMany().HasForeignKey(x => x.ConferenceId);

        ConfigureEntry<Instruction>(model);
        ConfigureEntry<ConferenceMessage>(model);

        var instructions = model.Entity<Instruction>();
        instructions.HasOne<WorkspaceMember>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.SubmitterId })
            .OnDelete(DeleteBehavior.Restrict);
        instructions.HasIndex(x => new { x.ConferenceId, x.Status, x.CreatedAt });
        instructions.Property(x => x.Version).IsConcurrencyToken();

        var revisions = model.Entity<InstructionRevision>();
        revisions.HasKey(x => new { x.ConferenceId, x.InstructionId, x.Number });
        revisions.HasOne<Instruction>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.InstructionId });

        var reviews = model.Entity<InstructionReview>();
        reviews.HasKey(x => x.Id);
        reviews.HasIndex(x => new { x.ConferenceId, x.InstructionId, x.Version }).IsUnique();
        reviews.HasOne<InstructionRevision>().WithMany()
            .HasForeignKey(x => new { x.ConferenceId, x.InstructionId, x.RevisionNumber });
        reviews.HasOne<WorkspaceMember>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.ReviewerId })
            .OnDelete(DeleteBehavior.Restrict);

        model.Entity<ConferenceMessage>().HasOne<WorkspaceMember>().WithMany()
            .HasForeignKey(x => new { x.ConferenceId, x.SenderId }).OnDelete(DeleteBehavior.Restrict);
        var recipients = model.Entity<MessageRecipient>();
        recipients.HasKey(x => new { x.ConferenceId, x.MessageId, x.UserId });
        recipients.HasIndex(x => new { x.ConferenceId, x.UserId, x.ReadableAt });
        recipients.HasOne<ConferenceMessage>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.MessageId });
        recipients.HasOne<WorkspaceMember>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.UserId })
            .OnDelete(DeleteBehavior.Restrict);

        var reads = model.Entity<MessageRead>();
        reads.HasKey(x => new { x.ConferenceId, x.MessageId, x.UserId });
        reads.HasOne<ConferenceMessage>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.MessageId });
        reads.HasOne<WorkspaceMember>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.UserId });

        var audit = model.Entity<AuditEvent>();
        audit.HasKey(x => x.Id);
        audit.HasOne<Workspace>().WithMany().HasForeignKey(x => x.ConferenceId).OnDelete(DeleteBehavior.Restrict);
        audit.HasOne<Account>().WithMany().HasForeignKey(x => x.ActorId).OnDelete(DeleteBehavior.Restrict);
        audit.HasIndex(x => new { x.ConferenceId, x.Id });
        audit.HasIndex(x => new { x.ConferenceId, x.TargetType, x.TargetId, x.Id });
    }

    private static void ConfigureEntry<T>(ModelBuilder model) where T : ConferenceEntry
    {
        // The shared CLR base carries fields only. Each concrete entry owns its table.
        var entry = model.Entity<T>();
        entry.HasKey(x => new { x.ConferenceId, x.Id });
        entry.HasOne<Workspace>().WithMany().HasForeignKey(x => x.ConferenceId);
        entry.HasOne<ConferenceRound>().WithMany().HasForeignKey(x => new { x.ConferenceId, x.RoundId })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
