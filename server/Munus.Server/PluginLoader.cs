using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Munus.Authorization;
using Munus.Plugin.Abstractions;
using Munus.Plugin.Hosting;

namespace Munus.Server;

internal static class PluginLoader
{
    private sealed record Manifest(string Id, string Name, string Version, string MinServerVersion,
        string? Description = null, string? EntryAssembly = null, string[]? Dependencies = null);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        AllowDuplicateProperties = false,
    };

    private static readonly Regex IdPattern = new(@"\A[a-z0-9][a-z0-9._-]{0,127}\z");
    private static readonly Version ServerVersion = typeof(PluginLoader).Assembly.GetName().Version!;

    private static Version ParseVersion(string value)
    {
        if (!Version.TryParse(value, out var version) || version.Build < 0 || version.Revision >= 0 ||
            value != version.ToString())
            throw new InvalidDataException($"Invalid version '{value}', expected major.minor.patch.");
        return version;
    }

    private static (PluginDefinition Definition, string Path) Read(string directory)
    {
        var manifest = JsonSerializer.Deserialize<Manifest>(
            File.ReadAllText(Path.Combine(directory, "plugin.json")), Json)
            ?? throw new InvalidDataException("Missing plugin manifest.");
        var dependencies = manifest.Dependencies ?? [];
        if (!IdPattern.IsMatch(manifest.Id) || string.IsNullOrWhiteSpace(manifest.Name))
            throw new InvalidDataException("Invalid plugin id or name.");
        if (dependencies.Any(id => id == null || !IdPattern.IsMatch(id) || id == manifest.Id) ||
            dependencies.Distinct().Count() != dependencies.Length)
            throw new InvalidDataException("Invalid, duplicate or self dependency.");
        ParseVersion(manifest.Version);
        if (ParseVersion(manifest.MinServerVersion) > ServerVersion)
            throw new InvalidDataException($"Requires Munus {manifest.MinServerVersion}, running {ServerVersion.ToString(3)}.");

        var file = manifest.EntryAssembly;
        if (file == null)
        {
            var dlls = Directory.GetFiles(directory, "*.dll");
            if (dlls.Length != 1)
                throw new InvalidDataException("Specify entryAssembly when the folder does not contain exactly one DLL.");
            file = Path.GetFileName(dlls[0]);
        }
        if (file.IndexOfAny(['/', '\\', ':']) >= 0 || !file.EndsWith(".dll", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("entryAssembly must be a DLL file name.");
        var path = Path.Combine(directory, file);
        if (!File.Exists(path)) throw new FileNotFoundException($"Missing {file}.");
        return (new PluginDefinition(manifest.Id, manifest.Name, manifest.Description ?? "")
        {
            External = true, Version = manifest.Version, MinServerVersion = manifest.MinServerVersion,
            Dependencies = dependencies,
        }, path);
    }

    public static Dictionary<string, IServerPlugin> Load(IServiceCollection services, ILogger logger)
    {
        var root = Path.Combine(AppContext.BaseDirectory, "plugins");
        var loaded = new Dictionary<string, IServerPlugin>();
        if (!Directory.Exists(root)) return loaded;

        var available = services.Select(s => s.ImplementationInstance).OfType<PluginDefinition>()
            .Select(p => p.Key).ToHashSet();
        var pending = new Dictionary<string, (PluginDefinition Definition, string Path)>();
        var seen = new HashSet<string>(available);
        foreach (var directory in Directory.EnumerateDirectories(root).Order(StringComparer.Ordinal))
        {
            try
            {
                var candidate = Read(directory);
                var id = candidate.Definition.Key;
                if (!seen.Add(id))
                {
                    pending.Remove(id);
                    throw new InvalidDataException($"Duplicate plugin id '{id}'. Skipping all external copies.");
                }
                pending.Add(id, candidate);
            }
            catch (Exception ex)
            {
                logger.LogWarning("Skipping plugin directory {Directory}: {Reason}", directory, ex.Message);
            }
        }

        // Failed entries never unlock their dependents.
        while (pending.Count > 0)
        {
            var ready = pending.Values.Where(p => p.Definition.Dependencies.All(available.Contains)).ToArray();
            if (ready.Length == 0) break;
            foreach (var (definition, path) in ready)
            {
                pending.Remove(definition.Key);
                try
                {
                    var assembly = new PluginContext(path).LoadFromAssemblyPath(path);
                    var entries = assembly.GetExportedTypes().Where(t => t is { IsClass: true, IsAbstract: false }
                        && typeof(IServerPlugin).IsAssignableFrom(t)).ToArray();
                    if (entries.Length != 1)
                        throw new InvalidDataException("Expected one public IServerPlugin implementation.");
                    var plugin = (IServerPlugin)Activator.CreateInstance(entries[0])!;
                    // Discard partial service registrations if initialization fails.
                    var registrations = new ServiceCollection();
                    plugin.ConfigureServices(registrations);
                    if (registrations.Any(s => s.ServiceType == typeof(PluginDefinition)))
                        throw new InvalidDataException("The manifest already defines the plugin.");
                    foreach (var registration in registrations) services.Add(registration);
                    services.AddSingleton(definition);
                    loaded.Add(definition.Key, plugin);
                    available.Add(definition.Key);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to load plugin {Plugin} from {Path}", definition.Key, path);
                }
            }
        }
        foreach (var (definition, _) in pending.Values)
            logger.LogWarning("Skipping plugin {Plugin}, missing or cyclic dependencies: {Dependencies}",
                definition.Key, string.Join(", ", definition.Dependencies.Except(available)));
        return loaded;
    }

    public static void MapPlugins(this WebApplication app, RouteGroupBuilder api, RouteGroupBuilder workspace,
        Dictionary<string, IServerPlugin> plugins)
    {
        foreach (var (key, plugin) in plugins)
        {
            var prefix = "/" + key;
            plugin.MapEndpoints(app.MapGroup("").RequireAuthorization().RequirePlugin(key),
                api.MapGroup(prefix).RequireAuthorization().RequirePlugin(key),
                workspace.MapGroup(prefix).RequirePlugin(key));
        }
    }

    // Private dependencies are resolved relative to the entry DLL. Host contracts
    // must have the same type identity even if copied into a plugin's publish folder.
    private sealed class PluginContext(string path) : AssemblyLoadContext(path)
    {
        private readonly AssemblyDependencyResolver resolver = new(path);

        protected override Assembly? Load(AssemblyName name)
        {
            // Release builds stamp the product version on all host assemblies.
            // Resolve these by simple name after checking minServerVersion.
            if (name.Name is "Munus.Plugin.Hosting" or "Munus.Plugin.Abstractions" or "Munus.Authorization"
                or "Munus.Persistence" or "Munus.Conference" or "Munus.Workspaces" or "Munus.Round"
                or "Munus.Time" or "Munus.Kernel" or "Munus.Identity")
                return Default.LoadFromAssemblyName(new AssemblyName(name.Name));
            if (name.Name!.StartsWith("Microsoft.AspNetCore.", StringComparison.Ordinal)
                || name.Name.StartsWith("Microsoft.Extensions.", StringComparison.Ordinal)
                || name.Name.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal))
                return null;
            return resolver.ResolveAssemblyToPath(name) is { } file ? LoadFromAssemblyPath(file) : null;
        }

        protected override nint LoadUnmanagedDll(string name) =>
            resolver.ResolveUnmanagedDllToPath(name) is { } file ? LoadUnmanagedDllFromPath(file) : 0;
    }
}
