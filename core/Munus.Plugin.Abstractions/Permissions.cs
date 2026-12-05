namespace Munus.Plugin.Abstractions;

public sealed record PermissionDefinition(string Key, string Name, string Description);

public sealed record PermissionBundle(
    string Key, string Name, string Description, string? RecommendedFor, IReadOnlyList<string> PermissionKeys);
