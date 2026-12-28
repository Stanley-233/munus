using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Munus.Desktop.Plugin.Hosting;

internal sealed record DesktopWorkbenchEntry(string Id, string Label, string Entry, string? Icon = null);

internal sealed record DesktopPluginMetadata(
    string Id,
    string Name,
    string Version,
    string MinDesktopVersion,
    string Description,
    DesktopWorkbenchEntry[] Workbench,
    string[] MunusDataScopes);

internal sealed record LoadedDesktopPlugin(
    DesktopPluginMetadata Metadata,
    DesktopPluginContext Context,
    IDesktopPlugin Instance);

internal sealed record DesktopPluginRegistry(
    IReadOnlyList<LoadedDesktopPlugin> Plugins,
    string UserPluginsDirectory,
    string PluginDataRoot);

internal static class DesktopPluginLoader
{
    private sealed record Manifest(
        string Id,
        string Name,
        string Version,
        string MinDesktopVersion,
        string? Description = null,
        string? EntryAssembly = null,
        WorkbenchManifest[]? Workbench = null,
        string[]? MunusDataScopes = null);

    private sealed record WorkbenchManifest(
        string Id,
        string Label,
        string Entry,
        string? Icon = null);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
        AllowDuplicateProperties = false,
    };

    private static readonly Regex IdPattern = new(@"\A[a-z0-9][a-z0-9._-]{0,127}\z");
    private static readonly Version DesktopVersion = typeof(DesktopPluginLoader).Assembly.GetName().Version ?? new Version(0, 3, 0);

    public static Version CurrentDesktopVersion => DesktopVersion;

    public static (DesktopPluginMetadata Metadata, string Directory, string AssemblyPath) ValidateDirectory(string directory) =>
        Read(directory);

    private static readonly HashSet<string> AllowedDataScopes = new(StringComparer.Ordinal)
    {
        "conference.read",
        "timeline.read",
        "rounds.read",
        "messages.read",
        "messages.publish",
    };

    public static string ResolveDataRoot()
    {
        var overrideRoot = Environment.GetEnvironmentVariable("MUNUS_DESKTOP_DATA_DIR")?.Trim();
        return string.IsNullOrEmpty(overrideRoot)
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Munus")
            : Path.GetFullPath(overrideRoot);
    }

    public static DesktopPluginRegistry Load(IServiceCollection services, ILogger logger)
    {
        var dataRoot = ResolveDataRoot();
        var applied = DesktopPluginInstaller.ApplyPendingChanges(dataRoot, logger);
        var userPluginsDir = Path.Combine(dataRoot, "desktop-plugins");
        var pluginDataRoot = Path.Combine(dataRoot, "plugin-data");
        var (roots, allowUserOverride) = ResolveSearchRoots(userPluginsDir);

        var candidates = new Dictionary<string, (DesktopPluginMetadata Metadata, string Directory, string AssemblyPath)>(StringComparer.Ordinal);
        var seenAcrossRoots = new HashSet<string>(StringComparer.Ordinal);
        var userRootFull = Path.GetFullPath(userPluginsDir);

        foreach (var root in roots)
        {
            var isUserRoot = allowUserOverride &&
                string.Equals(Path.GetFullPath(root), userRootFull, StringComparison.OrdinalIgnoreCase);
            var rootCandidates = new Dictionary<string, (DesktopPluginMetadata Metadata, string Directory, string AssemblyPath)>(StringComparer.Ordinal);
            var rootSeen = new HashSet<string>(StringComparer.Ordinal);

            foreach (var candidateDir in EnumerateCandidateDirectories(root))
            {
                try
                {
                    var candidate = Read(candidateDir);
                    var id = candidate.Metadata.Id;
                    if (!rootSeen.Add(id))
                    {
                        rootCandidates.Remove(id);
                        throw new InvalidDataException($"Duplicate desktop plugin id '{id}' in {root}. Skipping all copies.");
                    }
                    rootCandidates.Add(id, candidate);
                }
                catch (Exception ex)
                {
                    logger.LogWarning("Skipping desktop plugin directory {Directory}: {Reason}", candidateDir, ex.Message);
                    if (isUserRoot)
                    {
                        var folderId = Path.GetFileName(candidateDir);
                        if (!string.IsNullOrEmpty(folderId) && applied.UpgradedWithBackup.Contains(folderId))
                            DesktopPluginInstaller.ScheduleBackupRollback(dataRoot, folderId, logger);
                    }
                }
            }

            foreach (var (id, candidate) in rootCandidates)
            {
                if (!seenAcrossRoots.Add(id))
                {
                    if (isUserRoot)
                    {
                        logger.LogInformation(
                            "User desktop plugin {PluginId} v{Version} overrides bundled copy",
                            id, candidate.Metadata.Version);
                        candidates[id] = candidate;
                    }
                    else
                    {
                        candidates.Remove(id);
                        logger.LogWarning("Duplicate desktop plugin id '{PluginId}' across plugin roots. Skipping all copies.", id);
                    }
                }
                else
                {
                    candidates.Add(id, candidate);
                }
            }
        }

        var loaded = new List<LoadedDesktopPlugin>();
        foreach (var (metadata, directory, assemblyPath) in candidates.Values.OrderBy(c => c.Metadata.Id, StringComparer.Ordinal))
        {
            try
            {
                var assembly = new DesktopPluginLoadContext(assemblyPath, directory).LoadFromAssemblyPath(assemblyPath);
                var entries = assembly.GetExportedTypes()
                    .Where(t => t is { IsClass: true, IsAbstract: false } && typeof(IDesktopPlugin).IsAssignableFrom(t))
                    .ToArray();
                if (entries.Length != 1)
                    throw new InvalidDataException("Expected exactly one public IDesktopPlugin implementation.");

                var instance = (IDesktopPlugin)Activator.CreateInstance(entries[0])!;
                var pluginDataDir = Path.Combine(pluginDataRoot, metadata.Id);
                Directory.CreateDirectory(pluginDataDir);
                var context = new DesktopPluginContext(metadata.Id, directory, pluginDataDir, DesktopVersion);

                // Discard partial service registrations if ConfigureServices fails.
                var registrations = new ServiceCollection();
                instance.ConfigureServices(registrations, context);
                foreach (var registration in registrations)
                    services.Add(registration);

                loaded.Add(new LoadedDesktopPlugin(metadata, context, instance));
                if (applied.UpgradedWithBackup.Contains(metadata.Id))
                    DesktopPluginInstaller.CommitBackupCleanup(dataRoot, metadata.Id, logger);

                logger.LogInformation("Loaded desktop plugin {PluginId} v{Version} from {Directory}",
                    metadata.Id, metadata.Version, directory);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Failed to load desktop plugin {PluginId} from {Path}", metadata.Id, assemblyPath);
                if (applied.UpgradedWithBackup.Contains(metadata.Id))
                    DesktopPluginInstaller.ScheduleBackupRollback(dataRoot, metadata.Id, logger);
            }
        }

        var registry = new DesktopPluginRegistry(loaded, userPluginsDir, pluginDataRoot);
        services.AddSingleton(registry);
        return registry;
    }

    private static (string[] Roots, bool AllowUserOverride) ResolveSearchRoots(string userPluginsDir)
    {
        var configured = Environment.GetEnvironmentVariable("MUNUS_DESKTOP_PLUGINS_DIR")?.Trim();
        if (!string.IsNullOrEmpty(configured))
        {
            var customRoots = configured
                .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(Path.GetFullPath)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            return (customRoots, false);
        }

        return
        ([
            Path.Combine(AppContext.BaseDirectory, "desktop-plugins"),
            userPluginsDir,
        ], true);
    }

    private static IEnumerable<string> EnumerateCandidateDirectories(string root)
    {
        if (!Directory.Exists(root)) yield break;
        if (File.Exists(Path.Combine(root, "plugin.json")))
        {
            yield return root;
            yield break;
        }
        foreach (var dir in Directory.EnumerateDirectories(root).Order(StringComparer.Ordinal))
            yield return dir;
    }

    internal static Version ParseVersion(string value)
    {
        if (!Version.TryParse(value, out var version) || version.Build < 0 || version.Revision >= 0 ||
            value != version.ToString())
            throw new InvalidDataException($"Invalid version '{value}', expected major.minor.patch.");
        return version;
    }

    private static string ValidateRelativeEntry(string entry)
    {
        if (string.IsNullOrWhiteSpace(entry))
            throw new InvalidDataException("Workbench entry path is required.");
        var trimmed = entry.Trim();
        if (trimmed.StartsWith('/') || trimmed.Contains('\\') || trimmed.Contains(':') ||
            trimmed.Contains('?') || trimmed.Contains('#'))
            throw new InvalidDataException($"Invalid workbench entry path '{entry}'.");
        var segments = trimmed.Split('/');
        if (segments.Any(s => s.Length == 0 || s is "." or ".."))
            throw new InvalidDataException($"Invalid workbench entry path '{entry}'.");
        return trimmed;
    }

    private static (DesktopPluginMetadata Metadata, string Directory, string AssemblyPath) Read(string directory)
    {
        var manifestPath = Path.Combine(directory, "plugin.json");
        if (!File.Exists(manifestPath))
            throw new FileNotFoundException("Missing plugin.json.");

        var manifest = JsonSerializer.Deserialize<Manifest>(File.ReadAllText(manifestPath), Json)
            ?? throw new InvalidDataException("Missing plugin manifest.");

        if (!IdPattern.IsMatch(manifest.Id) || string.IsNullOrWhiteSpace(manifest.Name))
            throw new InvalidDataException("Invalid plugin id or name.");

        ParseVersion(manifest.Version);
        if (ParseVersion(manifest.MinDesktopVersion) > DesktopVersion)
            throw new InvalidDataException(
                $"Requires Munus Desktop {manifest.MinDesktopVersion}, running {DesktopVersion.ToString(3)}.");

        var scopes = (manifest.MunusDataScopes ?? []).Distinct(StringComparer.Ordinal).ToArray();
        if (scopes.Any(s => !AllowedDataScopes.Contains(s)))
            throw new InvalidDataException("Unsupported munusDataScopes entry.");

        var workbench = new List<DesktopWorkbenchEntry>();
        var entryIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in manifest.Workbench ?? [])
        {
            if (!IdPattern.IsMatch(item.Id) || string.IsNullOrWhiteSpace(item.Label))
                throw new InvalidDataException("Invalid workbench item id or label.");
            if (!entryIds.Add(item.Id))
                throw new InvalidDataException($"Duplicate workbench item id '{item.Id}'.");
            workbench.Add(new DesktopWorkbenchEntry(
                item.Id,
                item.Label.Trim(),
                ValidateRelativeEntry(item.Entry),
                string.IsNullOrWhiteSpace(item.Icon) ? null : item.Icon.Trim()));
        }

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

        var assemblyPath = Path.Combine(directory, file);
        if (!File.Exists(assemblyPath))
            throw new FileNotFoundException($"Missing {file}.");

        var metadata = new DesktopPluginMetadata(
            manifest.Id,
            manifest.Name.Trim(),
            manifest.Version,
            manifest.MinDesktopVersion,
            manifest.Description?.Trim() ?? "",
            workbench.ToArray(),
            scopes);
        return (metadata, directory, assemblyPath);
    }

    private sealed class DesktopPluginLoadContext(string entryAssemblyPath, string pluginDirectory)
        : AssemblyLoadContext(entryAssemblyPath)
    {
        private readonly AssemblyDependencyResolver resolver = new(entryAssemblyPath);

        protected override Assembly? Load(AssemblyName name)
        {
            if (name.Name is "Munus.Desktop.Plugin.Hosting" or "Munus.Plugin.Abstractions")
                return Default.LoadFromAssemblyName(new AssemblyName(name.Name));
            if (name.Name is not null &&
                (name.Name.StartsWith("Microsoft.AspNetCore.", StringComparison.Ordinal) ||
                 name.Name.StartsWith("Microsoft.Extensions.", StringComparison.Ordinal)))
                return null;

            if (resolver.ResolveAssemblyToPath(name) is { } resolved)
                return LoadFromAssemblyPath(resolved);

            if (name.Name is not null)
            {
                var localDll = Path.Combine(pluginDirectory, name.Name + ".dll");
                if (File.Exists(localDll))
                    return LoadFromAssemblyPath(localDll);
            }
            return null;
        }

        protected override nint LoadUnmanagedDll(string unmanagedDllName)
        {
            if (resolver.ResolveUnmanagedDllToPath(unmanagedDllName) is { } resolved)
                return LoadUnmanagedDllFromPath(resolved);

            foreach (var candidate in CandidateNativePaths(pluginDirectory, unmanagedDllName))
            {
                if (File.Exists(candidate))
                    return LoadUnmanagedDllFromPath(candidate);
            }
            return nint.Zero;
        }

        private static IEnumerable<string> CandidateNativePaths(string root, string name)
        {
            var names = new List<string> { name };
            if (OperatingSystem.IsWindows())
            {
                if (!name.EndsWith(".dll", StringComparison.OrdinalIgnoreCase)) names.Add(name + ".dll");
            }
            else if (OperatingSystem.IsMacOS())
            {
                if (!name.EndsWith(".dylib", StringComparison.OrdinalIgnoreCase))
                {
                    names.Add(name + ".dylib");
                    names.Add("lib" + name + ".dylib");
                }
            }
            else
            {
                if (!name.EndsWith(".so", StringComparison.OrdinalIgnoreCase))
                {
                    names.Add(name + ".so");
                    names.Add("lib" + name + ".so");
                }
            }

            var rids = new List<string> { RuntimeInformation.RuntimeIdentifier };
            if (OperatingSystem.IsWindows()) rids.Add(RuntimeInformation.OSArchitecture == Architecture.Arm64 ? "win-arm64" : "win-x64");
            else if (OperatingSystem.IsMacOS()) rids.Add(RuntimeInformation.OSArchitecture == Architecture.Arm64 ? "osx-arm64" : "osx-x64");
            else rids.Add(RuntimeInformation.OSArchitecture == Architecture.Arm64 ? "linux-arm64" : "linux-x64");

            foreach (var file in names.Distinct(StringComparer.Ordinal))
            {
                yield return Path.Combine(root, file);
                foreach (var rid in rids.Distinct(StringComparer.OrdinalIgnoreCase))
                    yield return Path.Combine(root, "runtimes", rid, "native", file);
            }
        }
    }
}
