using Microsoft.EntityFrameworkCore;

namespace Munus.Persistence;

public sealed class InstructionTemplate
{
    public Guid ConferenceId { get; init; }
    public Guid Id { get; init; } = Guid.NewGuid();
    public int Version { get; set; }
    public bool IsDefault { get; set; }
    public bool Archived { get; set; }
}

public sealed record TemplateVersion(Guid ConferenceId, Guid TemplateId, int Version, string Name, string DefinitionJson);

public sealed class MessageTemplate
{
    public Guid ConferenceId { get; init; }
    public Guid Id { get; init; } = Guid.NewGuid();
    public required string Name { get; set; }
    public required string Title { get; set; }
    public required string Content { get; set; }
    public int Version { get; set; } = 1;
    public bool Archived { get; set; }
}

public sealed class MessageTag
{
    public Guid ConferenceId { get; init; }
    public Guid Id { get; init; } = Guid.NewGuid();
    public required string Name { get; set; }
    public bool Archived { get; set; }
}

public sealed record MessageTagLink(Guid ConferenceId, Guid MessageId, Guid TagId);

internal static class ConferenceDesignSchema
{
    internal static void Configure(ModelBuilder model)
    {
        var templates = model.Entity<InstructionTemplate>();
        templates.HasKey(t => new { t.ConferenceId, t.Id });
        templates.HasOne<Workspace>().WithMany().HasForeignKey(t => t.ConferenceId);
        templates.HasIndex(t => t.ConferenceId).IsUnique().HasFilter("\"IsDefault\" = 1");

        var versions = model.Entity<TemplateVersion>();
        versions.HasKey(t => new { t.ConferenceId, t.TemplateId, t.Version });
        versions.HasOne<InstructionTemplate>().WithMany().HasForeignKey(t => new { t.ConferenceId, t.TemplateId });
        model.Entity<InstructionRevision>().HasOne<TemplateVersion>().WithMany()
            .HasForeignKey(r => new { r.ConferenceId, r.TemplateId, r.TemplateVersion }).OnDelete(DeleteBehavior.Restrict);

        var messages = model.Entity<MessageTemplate>();
        messages.HasKey(t => new { t.ConferenceId, t.Id });
        messages.HasOne<Workspace>().WithMany().HasForeignKey(t => t.ConferenceId);
        messages.Property(t => t.Name).UseCollation("NOCASE");
        messages.HasIndex(t => new { t.ConferenceId, t.Name }).IsUnique().HasFilter("\"Archived\" = 0");

        var tags = model.Entity<MessageTag>();
        tags.HasKey(t => new { t.ConferenceId, t.Id });
        tags.HasOne<Workspace>().WithMany().HasForeignKey(t => t.ConferenceId);
        tags.Property(t => t.Name).UseCollation("NOCASE");
        tags.HasIndex(t => new { t.ConferenceId, t.Name }).IsUnique().HasFilter("\"Archived\" = 0");

        var links = model.Entity<MessageTagLink>();
        links.HasKey(t => new { t.ConferenceId, t.MessageId, t.TagId });
        links.HasOne<ConferenceMessage>().WithMany().HasForeignKey(t => new { t.ConferenceId, t.MessageId });
        links.HasOne<MessageTag>().WithMany().HasForeignKey(t => new { t.ConferenceId, t.TagId });
    }
}
