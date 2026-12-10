namespace Munus.Persistence;

public sealed record TimeAnchor(Guid ConferenceId, int Version, long RealAtMs, long SimulationAtMs,
    double Rate, string Action);
