using Munus.Plugin.Abstractions;

namespace Munus.Authorization;

public sealed class PermissionCatalog
{
    private readonly Dictionary<string, PermissionDefinition> _permissions;

    public PermissionCatalog(IEnumerable<PermissionDefinition> permissions, IEnumerable<PermissionBundle> bundles)
    {
        _permissions = permissions.ToDictionary(item => item.Key, StringComparer.Ordinal);
        Permissions = Array.AsReadOnly(_permissions.Values.OrderBy(item => item.Key, StringComparer.Ordinal).ToArray());
        Bundles = Array.AsReadOnly(bundles.ToDictionary(item => item.Key, StringComparer.Ordinal).Values
            .OrderBy(item => item.Key, StringComparer.Ordinal)
            .Select(item => item with { PermissionKeys = Array.AsReadOnly(item.PermissionKeys.Distinct().ToArray()) })
            .ToArray());

        foreach (var permission in Permissions)
        {
            ValidateKey(permission.Key);
        }
        foreach (var bundle in Bundles)
        {
            ValidateKey(bundle.Key);
            if (bundle.PermissionKeys.Count == 0 || bundle.PermissionKeys.Any(key => !Contains(key)))
            {
                throw new InvalidOperationException($"Permission bundle '{bundle.Key}' must contain registered permissions.");
            }
        }
    }

    public IReadOnlyList<PermissionDefinition> Permissions { get; }
    public IReadOnlyList<PermissionBundle> Bundles { get; }
    public bool Contains(string key) => _permissions.ContainsKey(key);

    private static void ValidateKey(string key)
    {
        if (key.Length > 128 || !key.Contains('.') || key.Split('.').Any(segment => segment.Length == 0) ||
            key.Any(c => !char.IsAsciiLetterLower(c) && !char.IsAsciiDigit(c) && c is not '.' and not '-'))
        {
            throw new InvalidOperationException($"Invalid namespaced permission or bundle key '{key}'.");
        }
    }
}
