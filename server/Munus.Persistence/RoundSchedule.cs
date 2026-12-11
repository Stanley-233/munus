using System.ComponentModel.DataAnnotations;

namespace Munus.Persistence;

public sealed class RoundSchedule
{
    [Key] public Guid ConferenceId { get; init; }
    public int Version { get; set; }
    public required string StepsJson { get; set; }
    public string? LoopJson { get; set; }
    public int CycleNumber { get; set; }
    public string Status { get; set; } = "ready";
    public int Position { get; set; } = -1;
    public Guid? CurrentRoundId { get; set; }
    public long? DeadlineMs { get; set; }
    public long? RemainingMs { get; set; }
}
