namespace Munus.Plugin.Abstractions;

public sealed record PluginDefinition(string Key, string Name, string Description, bool EnabledByDefault = false);
