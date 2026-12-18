namespace Munus.Plugin.Abstractions;

public sealed record PluginDefinition(string Key, string Name, string Description, bool EnabledByDefault = false)
{
    public bool External { get; init; }
    public string? Version { get; init; }
    public string? MinServerVersion { get; init; }
    public IReadOnlyList<string> Dependencies { get; init; } = [];
}
