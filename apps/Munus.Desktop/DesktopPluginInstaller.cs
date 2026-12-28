using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Headers;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging;

internal sealed record DesktopPluginSourceRecord(
    string PluginId,
    string SourceKind,          // "github" | "zip"
    string? Repository,         // "owner/repo"
    string? ReleaseTag,
    string? ReleaseUrl,
    string Version,
    long InstalledAtMs);

internal sealed record InstallPluginResult(
    DesktopPluginMetadata Metadata,
    bool PendingRestart,
    string Action,              // "installed" | "upgraded" | "reinstalled" | "downgraded"
    string? Repository,
    string? ReleaseTag);

internal sealed record PendingInstallDetail(
    string Id,
    string Name,
    string Version,
    string Action,              // "installed" | "upgraded" | "reinstalled" | "downgraded"
    string? Repository,
    string? ReleaseTag);

internal sealed record UpdateCheckResult(
    string PluginId,
    string CurrentVersion,
    string? LatestTag,
    string? LatestVersion,
    string? ReleaseUrl,
    bool HasUpdate,
    bool HasZipAsset,
    string? PendingVersion = null);

internal sealed record AppliedPendingPlugins(IReadOnlySet<string> UpgradedWithBackup);

internal sealed class PluginVersionConflictException(
    string code,
    string pluginName,
    string currentVersion,
    string targetVersion,
    string message) : Exception(message)
{
    internal string Code { get; } = code;
    internal string PluginName { get; } = pluginName;
    internal string CurrentVersion { get; } = currentVersion;
    internal string TargetVersion { get; } = targetVersion;
}

internal sealed class DesktopPluginInstaller
{
    private const long MaxZipBytes = 100L * 1024 * 1024;
    private const long MaxExpandedBytes = 260L * 1024 * 1024;
    private const int MaxEntries = 2000;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private static readonly Regex RepoSegment = new(@"\A[A-Za-z0-9._-]{1,100}\z");
    private static readonly Regex IdPattern = new(@"\A[a-z0-9][a-z0-9._-]{0,127}\z");
    private static readonly Regex SemVerTagPattern = new(@"(?i)(?:\A|[/_-])v?(\d+)\.(\d+)\.(\d+)(?:[.\-+].*)?\z");

    private readonly string dataRoot;
    private readonly string userPluginsDir;
    private readonly string stagingDir;
    private readonly string sourcesPath;
    private readonly Lock gate = new();

    internal DesktopPluginInstaller(string dataRoot)
    {
        this.dataRoot = dataRoot;
        userPluginsDir = Path.Combine(dataRoot, "desktop-plugins");
        stagingDir = Path.Combine(dataRoot, "desktop-plugins-staging");
        sourcesPath = Path.Combine(dataRoot, "desktop-plugins-sources.json");
    }

    internal string UserPluginsDir => userPluginsDir;

    internal static AppliedPendingPlugins ApplyPendingChanges(string dataRoot, ILogger logger)
    {
        WaitForPreviousProcessExit(logger);

        var userDir = Path.Combine(dataRoot, "desktop-plugins");
        var staging = Path.Combine(dataRoot, "desktop-plugins-staging");
        var removeDir = Path.Combine(staging, "remove");
        var installDir = Path.Combine(staging, "install");
        var pendingSourcesDir = Path.Combine(staging, "sources");
        var backupDir = Path.Combine(staging, "backup");
        var backupSourcesDir = Path.Combine(staging, "backup-sources");
        var sourcesFile = Path.Combine(dataRoot, "desktop-plugins-sources.json");

        var sources = ReadSourcesFile(sourcesFile);
        var sourcesDirty = false;
        var upgradedWithBackup = new HashSet<string>(StringComparer.Ordinal);

        // 1. Recover orphan backups from an interrupted upgrade, or clean up stale backups.
        if (Directory.Exists(backupDir))
        {
            foreach (var backup in Directory.EnumerateDirectories(backupDir))
            {
                var id = Path.GetFileName(backup);
                if (!IdPattern.IsMatch(id)) continue;
                var target = Path.Combine(userDir, id);
                var backupSourcePath = Path.Combine(backupSourcesDir, id + ".json");
                try
                {
                    if (!Directory.Exists(target))
                    {
                        Directory.CreateDirectory(userDir);
                        RetryFileOp(() => MoveDirectorySafe(backup, target));
                        if (ReadSourceRecordFile(backupSourcePath) is { } restoredSource)
                        {
                            sources[id] = restoredSource;
                            sourcesDirty = true;
                        }
                        TryDeleteFile(backupSourcePath);
                        logger.LogWarning("Recovered desktop plugin {PluginId} from backup after interrupted upgrade", id);
                    }
                    else
                    {
                        RetryFileOp(() => Directory.Delete(backup, recursive: true));
                        TryDeleteFile(backupSourcePath);
                    }
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to reconcile backup for desktop plugin {PluginId}", id);
                }
            }
        }

        // 2. Apply pending removals atomically (move out before delete so a locked DLL never leaves a half-deleted folder).
        if (Directory.Exists(removeDir))
        {
            foreach (var marker in Directory.EnumerateFiles(removeDir, "*.flag"))
            {
                var id = Path.GetFileNameWithoutExtension(marker);
                if (!IdPattern.IsMatch(id)) continue;
                var target = Path.Combine(userDir, id);
                try
                {
                    RetryFileOp(() =>
                    {
                        if (Directory.Exists(target))
                        {
                            var trashPath = Path.Combine(staging, $"removing-{id}-{Guid.NewGuid():N}");
                            MoveDirectorySafe(target, trashPath);
                            try { Directory.Delete(trashPath, recursive: true); } catch { }
                        }
                        File.Delete(marker);
                    });
                    TryDeleteFile(Path.Combine(pendingSourcesDir, id + ".json"));
                    if (sources.Remove(id)) sourcesDirty = true;
                    logger.LogInformation("Applied pending removal of desktop plugin {PluginId}", id);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to apply pending removal for desktop plugin {PluginId}", id);
                }
            }
        }

        // 3. Apply pending installs/upgrades atomically via rename-to-backup + move + rollback on failure.
        if (Directory.Exists(installDir))
        {
            Directory.CreateDirectory(userDir);
            foreach (var staged in Directory.EnumerateDirectories(installDir))
            {
                var id = Path.GetFileName(staged);
                if (!IdPattern.IsMatch(id)) continue;
                var target = Path.Combine(userDir, id);
                var backup = Path.Combine(backupDir, id);
                var pendingSourcePath = Path.Combine(pendingSourcesDir, id + ".json");
                var backupSourcePath = Path.Combine(backupSourcesDir, id + ".json");
                var movedTargetToBackup = false;

                try
                {
                    if (Directory.Exists(target))
                    {
                        Directory.CreateDirectory(backupDir);
                        if (Directory.Exists(backup))
                            RetryFileOp(() => Directory.Delete(backup, recursive: true));

                        // Atomic rename fails cleanly without deleting any files if a DLL is still locked.
                        RetryFileOp(() => MoveDirectorySafe(target, backup));
                        movedTargetToBackup = true;

                        if (sources.TryGetValue(id, out var previousSource))
                        {
                            Directory.CreateDirectory(backupSourcesDir);
                            WriteJsonAtomic(backupSourcePath, previousSource);
                        }
                    }

                    RetryFileOp(() => MoveDirectorySafe(staged, target));

                    if (ReadPendingSourceEnvelopeFile(pendingSourcePath) is { } pendingEnvelope)
                    {
                        sources[id] = pendingEnvelope.Source;
                        sourcesDirty = true;
                        TryDeleteFile(pendingSourcePath);
                    }
                    else if (ReadSourceRecordFile(pendingSourcePath) is { } legacySource)
                    {
                        sources[id] = legacySource;
                        sourcesDirty = true;
                        TryDeleteFile(pendingSourcePath);
                    }

                    if (movedTargetToBackup)
                    {
                        upgradedWithBackup.Add(id);
                    }

                    logger.LogInformation("Applied pending install/upgrade of desktop plugin {PluginId}", id);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to apply pending install for desktop plugin {PluginId}", id);
                    if (movedTargetToBackup && !Directory.Exists(target) && Directory.Exists(backup))
                    {
                        try
                        {
                            RetryFileOp(() => MoveDirectorySafe(backup, target));
                            TryDeleteFile(backupSourcePath);
                            logger.LogInformation("Restored previous version of desktop plugin {PluginId} after failed move", id);
                        }
                        catch (Exception restoreEx)
                        {
                            logger.LogError(restoreEx, "Failed to restore backup for desktop plugin {PluginId}", id);
                        }
                    }
                }
            }
        }

        // Best-effort cleanup of any leftover removing-* trash directories.
        if (Directory.Exists(staging))
        {
            foreach (var dir in Directory.EnumerateDirectories(staging, "removing-*"))
            {
                try { Directory.Delete(dir, recursive: true); } catch { }
            }
        }

        if (sourcesDirty)
        {
            try
            {
                SaveSourcesFile(dataRoot, sourcesFile, sources);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Failed to persist updated desktop plugin sources file");
            }
        }

        return new AppliedPendingPlugins(upgradedWithBackup);
    }

    internal static void CommitBackupCleanup(string dataRoot, string pluginId, ILogger logger)
    {
        if (!IdPattern.IsMatch(pluginId)) return;
        var staging = Path.Combine(dataRoot, "desktop-plugins-staging");
        var backup = Path.Combine(staging, "backup", pluginId);
        var backupSource = Path.Combine(staging, "backup-sources", pluginId + ".json");
        try
        {
            if (Directory.Exists(backup)) Directory.Delete(backup, recursive: true);
            TryDeleteFile(backupSource);
        }
        catch (Exception ex)
        {
            logger.LogDebug(ex, "Deferred cleanup of backup directory for desktop plugin {PluginId}", pluginId);
        }
    }

    internal static void ScheduleBackupRollback(string dataRoot, string pluginId, ILogger logger)
    {
        if (!IdPattern.IsMatch(pluginId)) return;
        var staging = Path.Combine(dataRoot, "desktop-plugins-staging");
        var backup = Path.Combine(staging, "backup", pluginId);
        var backupSource = Path.Combine(staging, "backup-sources", pluginId + ".json");
        if (!Directory.Exists(backup)) return;

        var installTarget = Path.Combine(staging, "install", pluginId);
        var pendingSourcePath = Path.Combine(staging, "sources", pluginId + ".json");
        try
        {
            if (Directory.Exists(installTarget))
                return;

            Directory.CreateDirectory(Path.GetDirectoryName(installTarget)!);
            MoveDirectorySafe(backup, installTarget);

            if (ReadSourceRecordFile(backupSource) is { } previousSource)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(pendingSourcePath)!);
                WriteJsonAtomic(pendingSourcePath, new PendingSourceEnvelope(previousSource, "downgraded"));
                TryDeleteFile(backupSource);
            }

            logger.LogWarning(
                "Upgraded desktop plugin {PluginId} failed to load; scheduled automatic rollback to the previous version on next restart",
                pluginId);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to schedule rollback for desktop plugin {PluginId}", pluginId);
        }
    }

    private static void WaitForPreviousProcessExit(ILogger logger)
    {
        var rawPid = Environment.GetEnvironmentVariable("MUNUS_WAIT_PID")?.Trim();
        Environment.SetEnvironmentVariable("MUNUS_WAIT_PID", null);
        if (!int.TryParse(rawPid, out var waitPid) || waitPid <= 0 || waitPid == Environment.ProcessId)
            return;

        try
        {
            using var previous = Process.GetProcessById(waitPid);
            if (!previous.HasExited)
            {
                if (!previous.WaitForExit(10_000))
                {
                    logger.LogWarning("Timed out waiting for previous Munus process {Pid} to exit before applying plugin changes", waitPid);
                }
            }
        }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Failed waiting for previous Munus process {Pid}", waitPid);
        }
    }

    private static void RetryFileOp(Action action)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                action();
                return;
            }
            catch (Exception ex) when (attempt < 15 && ex is IOException or UnauthorizedAccessException)
            {
                Thread.Sleep(200);
            }
        }
    }

    internal Dictionary<string, DesktopPluginSourceRecord> ReadSources()
    {
        lock (gate) return ReadSourcesLocked();
    }

    internal (string[] PendingInstalls, string[] PendingRemovals, Dictionary<string, PendingInstallDetail> PendingInstallDetails) GetPendingState()
    {
        lock (gate)
        {
            var installDir = Path.Combine(stagingDir, "install");
            var removeDir = Path.Combine(stagingDir, "remove");
            var installs = Directory.Exists(installDir)
                ? Directory.EnumerateDirectories(installDir).Select(Path.GetFileName).OfType<string>().Order(StringComparer.Ordinal).ToArray()
                : [];
            var removals = Directory.Exists(removeDir)
                ? Directory.EnumerateFiles(removeDir, "*.flag").Select(Path.GetFileNameWithoutExtension).OfType<string>().Order(StringComparer.Ordinal).ToArray()
                : [];

            var details = new Dictionary<string, PendingInstallDetail>(StringComparer.Ordinal);
            foreach (var id in installs)
            {
                var stagedDir = Path.Combine(installDir, id);
                var envelope = ReadPendingSourceLocked(id);
                var manifestInfo = TryReadManifestSummary(stagedDir);
                var name = manifestInfo?.Name ?? id;
                var version = manifestInfo?.Version ?? envelope?.Source.Version ?? "";
                var action = envelope?.Action ?? "upgraded";
                details[id] = new PendingInstallDetail(
                    id,
                    name,
                    version,
                    action,
                    envelope?.Source.Repository,
                    envelope?.Source.ReleaseTag);
            }

            return (installs, removals, details);
        }
    }

    internal static bool TryParseGitHubRepo(string? raw, out string owner, out string repo)
    {
        owner = "";
        repo = "";
        if (string.IsNullOrWhiteSpace(raw)) return false;
        var input = raw.Trim();

        string pathPart;
        if (input.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            input.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
        {
            if (!Uri.TryCreate(input, UriKind.Absolute, out var uri)) return false;
            if (!string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(uri.Host, "www.github.com", StringComparison.OrdinalIgnoreCase))
                return false;
            pathPart = uri.AbsolutePath;
        }
        else if (input.StartsWith("github.com/", StringComparison.OrdinalIgnoreCase))
        {
            pathPart = input["github.com/".Length..];
        }
        else
        {
            pathPart = input;
        }

        var segments = pathPart.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length < 2) return false;
        var candOwner = segments[0];
        var candRepo = segments[1].EndsWith(".git", StringComparison.OrdinalIgnoreCase)
            ? segments[1][..^4]
            : segments[1];

        if (!RepoSegment.IsMatch(candOwner) || !RepoSegment.IsMatch(candRepo) ||
            candOwner is "." or ".." || candRepo is "." or "..")
            return false;

        owner = candOwner;
        repo = candRepo;
        return true;
    }

    internal async Task<InstallPluginResult> InstallFromGitHubAsync(
        string? repoInput,
        IReadOnlyDictionary<string, DesktopPluginMetadata> loadedPlugins,
        CancellationToken ct,
        bool allowSameOrDowngrade = false)
    {
        if (!TryParseGitHubRepo(repoInput, out var owner, out var repo))
            throw new InvalidDataException("请输入有效的 GitHub 仓库地址（例如 https://github.com/owner/repo 或 owner/repo）。");

        using var http = CreateGitHubClient();
        var release = await FetchLatestReleaseAsync(http, owner, repo, ct);
        var asset = SelectZipAsset(release.Assets, repo)
            ?? throw new InvalidDataException($"仓库 {owner}/{repo} 的最新 Release（{release.TagName}）中未找到适用于当前平台（{GetCurrentPlatformRid()}）的 .zip 插件包资产。");

        ValidateDownloadUrl(asset.BrowserDownloadUrl);

        var tempZip = Path.Combine(Path.GetTempPath(), $"munus-plugin-{Guid.NewGuid():N}.zip");
        try
        {
            using (var downloadReq = new HttpRequestMessage(HttpMethod.Get, asset.BrowserDownloadUrl))
            {
                downloadReq.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/octet-stream"));
                using var resp = await http.SendAsync(downloadReq, HttpCompletionOption.ResponseHeadersRead, ct);
                if (!resp.IsSuccessStatusCode)
                    throw new InvalidDataException($"下载插件包失败（HTTP {(int)resp.StatusCode}）。");
                if (resp.Content.Headers.ContentLength is > MaxZipBytes)
                    throw new InvalidDataException("插件压缩包超过 100 MB 大小上限。");

                await using var input = await resp.Content.ReadAsStreamAsync(ct);
                await using var output = File.Create(tempZip);
                await CopyBoundedAsync(input, output, MaxZipBytes, ct);
            }

            await using var zipStream = File.OpenRead(tempZip);
            return InstallFromZipStream(
                zipStream,
                loadedPlugins,
                sourceKind: "github",
                repository: $"{owner}/{repo}",
                releaseTag: release.TagName,
                releaseUrl: release.HtmlUrl,
                allowSameOrDowngrade: allowSameOrDowngrade);
        }
        finally
        {
            try { if (File.Exists(tempZip)) File.Delete(tempZip); } catch { }
        }
    }

    internal async Task<UpdateCheckResult> CheckGitHubUpdateAsync(
        DesktopPluginMetadata current,
        CancellationToken ct)
    {
        DesktopPluginSourceRecord? source;
        PendingSourceEnvelope? pendingEnvelope;
        Version? pendingVersion;
        lock (gate)
        {
            var sources = ReadSourcesLocked();
            pendingEnvelope = ReadPendingSourceLocked(current.Id);
            sources.TryGetValue(current.Id, out source);
            if (source is null && pendingEnvelope is not null)
                source = pendingEnvelope.Source;
            pendingVersion = TryReadVersionFromDirectory(Path.Combine(stagingDir, "install", current.Id));
        }

        if (source is null ||
            source.SourceKind != "github" ||
            string.IsNullOrWhiteSpace(source.Repository) ||
            !TryParseGitHubRepo(source.Repository, out var owner, out var repo))
        {
            throw new InvalidDataException("该插件不是通过 GitHub 仓库安装的，无法自动检查更新。");
        }

        using var http = CreateGitHubClient();
        var release = await FetchLatestReleaseAsync(http, owner, repo, ct);
        var zipAsset = SelectZipAsset(release.Assets, repo);
        var parsedLatest = TryExtractVersion(release.TagName);
        var curVer = TryParseStrictVersion(current.Version);
        var effectiveVer = pendingVersion is not null && (curVer is null || pendingVersion > curVer)
            ? pendingVersion
            : curVer;
        var effectiveTag = pendingEnvelope?.Source.ReleaseTag ?? source.ReleaseTag;

        var hasUpdate = false;
        if (parsedLatest is not null && effectiveVer is not null)
        {
            hasUpdate = parsedLatest > effectiveVer;
        }
        else if (!string.Equals(release.TagName, effectiveTag, StringComparison.OrdinalIgnoreCase))
        {
            hasUpdate = true;
        }

        return new UpdateCheckResult(
            current.Id,
            current.Version,
            release.TagName,
            parsedLatest?.ToString(3),
            release.HtmlUrl,
            hasUpdate,
            zipAsset is not null,
            pendingVersion?.ToString(3));
    }

    internal InstallPluginResult InstallFromZipStream(
        Stream zipStream,
        IReadOnlyDictionary<string, DesktopPluginMetadata> loadedPlugins,
        string sourceKind = "zip",
        string? repository = null,
        string? releaseTag = null,
        string? releaseUrl = null,
        bool allowSameOrDowngrade = false)
    {
        var tempExtract = Path.Combine(Path.GetTempPath(), $"munus-plugin-extract-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempExtract);

        try
        {
            using (var archive = new ZipArchive(zipStream, ZipArchiveMode.Read, leaveOpen: true))
            {
                if (archive.Entries.Count == 0 || archive.Entries.Count > MaxEntries)
                    throw new InvalidDataException("压缩包为空或包含过多文件。");

                var manifestEntries = archive.Entries
                    .Where(e => !string.IsNullOrEmpty(e.Name) &&
                                string.Equals(e.Name, "plugin.json", StringComparison.OrdinalIgnoreCase))
                    .ToArray();
                if (manifestEntries.Length == 0)
                    throw new InvalidDataException("压缩包中未找到 plugin.json 清单文件。");

                // Support plugin.json either at archive root or one level deep (e.g. tang-court/plugin.json).
                var rootManifest = manifestEntries
                    .OrderBy(e => e.FullName.Count(c => c is '/' or '\\'))
                    .First();
                var normalizedManifestPath = rootManifest.FullName.Replace('\\', '/');
                var prefixSlash = normalizedManifestPath.LastIndexOf('/');
                var stripPrefix = prefixSlash >= 0 ? normalizedManifestPath[..(prefixSlash + 1)] : "";

                long totalWritten = 0;
                var fullRoot = Path.GetFullPath(tempExtract) + Path.DirectorySeparatorChar;
                foreach (var entry in archive.Entries)
                {
                    var normalized = entry.FullName.Replace('\\', '/');
                    if (stripPrefix.Length > 0)
                    {
                        if (!normalized.StartsWith(stripPrefix, StringComparison.Ordinal)) continue;
                        normalized = normalized[stripPrefix.Length..];
                    }
                    if (string.IsNullOrEmpty(normalized) || normalized.EndsWith('/')) continue;

                    var targetPath = Path.GetFullPath(Path.Combine(tempExtract, normalized));
                    if (!targetPath.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("压缩包包含非法路径。");

                    Directory.CreateDirectory(Path.GetDirectoryName(targetPath)!);
                    using var entryStream = entry.Open();
                    using var destFile = File.Create(targetPath);
                    var buffer = new byte[81920];
                    int read;
                    while ((read = entryStream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        totalWritten += read;
                        if (totalWritten > MaxExpandedBytes)
                            throw new InvalidDataException("插件解压后体积超过 260 MB 上限。");
                        destFile.Write(buffer, 0, read);
                    }
                }
            }

            // Strictly validate plugin manifest, minDesktopVersion, entryAssembly, workbench entries, and scopes.
            var (metadata, _, _) = DesktopPluginLoader.ValidateDirectory(tempExtract);
            var incomingVersion = DesktopPluginLoader.ParseVersion(metadata.Version);

            lock (gate)
            {
                Directory.CreateDirectory(userPluginsDir);
                var targetDir = Path.Combine(userPluginsDir, metadata.Id);
                var stageTarget = Path.Combine(stagingDir, "install", metadata.Id);
                var removeMarker = Path.Combine(stagingDir, "remove", metadata.Id + ".flag");
                var hasPendingRemove = File.Exists(removeMarker);

                var stagedVersion = TryReadVersionFromDirectory(stageTarget);
                var loadedVersion = loadedPlugins.TryGetValue(metadata.Id, out var loadedMeta)
                    ? TryParseStrictVersion(loadedMeta.Version)
                    : null;
                var diskVersion = !hasPendingRemove ? TryReadVersionFromDirectory(targetDir) : null;
                var baselineVersion = stagedVersion ?? loadedVersion ?? diskVersion;

                var existed = loadedPlugins.ContainsKey(metadata.Id) ||
                              Directory.Exists(targetDir) ||
                              Directory.Exists(stageTarget);

                if (baselineVersion is not null && !allowSameOrDowngrade)
                {
                    if (incomingVersion < baselineVersion)
                    {
                        throw new PluginVersionConflictException(
                            "downgrade_blocked",
                            metadata.Name,
                            baselineVersion.ToString(3),
                            metadata.Version,
                            $"安装包版本（v{metadata.Version}）低于当前版本（v{baselineVersion.ToString(3)}），降级可能导致本地数据不兼容。");
                    }
                    if (incomingVersion == baselineVersion)
                    {
                        throw new PluginVersionConflictException(
                            "same_version",
                            metadata.Name,
                            baselineVersion.ToString(3),
                            metadata.Version,
                            $"插件「{metadata.Name}」当前已是 v{baselineVersion.ToString(3)}，无需重复安装。");
                    }
                }

                var action = !existed
                    ? "installed"
                    : baselineVersion is null || incomingVersion > baselineVersion
                        ? "upgraded"
                        : incomingVersion == baselineVersion
                            ? "reinstalled"
                            : "downgraded";

                if (hasPendingRemove) File.Delete(removeMarker);

                // Always stage installs and upgrades so UI pending state and source records stay consistent until restart.
                Directory.CreateDirectory(Path.GetDirectoryName(stageTarget)!);
                if (Directory.Exists(stageTarget)) Directory.Delete(stageTarget, recursive: true);
                MoveDirectorySafe(tempExtract, stageTarget);

                // Preserve existing GitHub repository linkage when manually upgrading via a local .zip.
                var effectiveSourceKind = sourceKind;
                var effectiveRepository = repository;
                var effectiveReleaseTag = releaseTag;
                var effectiveReleaseUrl = releaseUrl;
                if (sourceKind == "zip")
                {
                    var existingSource = ReadPendingSourceLocked(metadata.Id)?.Source
                        ?? (ReadSourcesLocked().TryGetValue(metadata.Id, out var saved) ? saved : null);
                    if (existingSource is { SourceKind: "github" } && !string.IsNullOrWhiteSpace(existingSource.Repository))
                    {
                        effectiveSourceKind = "github";
                        effectiveRepository = existingSource.Repository;
                        effectiveReleaseTag = null;
                        effectiveReleaseUrl = null;
                    }
                }

                var pendingSource = new DesktopPluginSourceRecord(
                    metadata.Id,
                    effectiveSourceKind,
                    effectiveRepository,
                    effectiveReleaseTag,
                    effectiveReleaseUrl,
                    metadata.Version,
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                SavePendingSourceLocked(metadata.Id, new PendingSourceEnvelope(pendingSource, action));

                return new InstallPluginResult(
                    metadata,
                    PendingRestart: true,
                    Action: action,
                    Repository: effectiveRepository,
                    ReleaseTag: effectiveReleaseTag);
            }
        }
        finally
        {
            try { if (Directory.Exists(tempExtract)) Directory.Delete(tempExtract, recursive: true); } catch { }
        }
    }

    internal bool Uninstall(string pluginId, IReadOnlyDictionary<string, DesktopPluginMetadata> loadedPlugins)
    {
        if (!IdPattern.IsMatch(pluginId))
            throw new InvalidDataException("无效的插件 ID。");

        lock (gate)
        {
            var stagedInstall = Path.Combine(stagingDir, "install", pluginId);
            var hadStaged = Directory.Exists(stagedInstall);
            if (hadStaged) Directory.Delete(stagedInstall, recursive: true);
            TryDeleteFile(GetPendingSourcePath(pluginId));

            var targetDir = Path.Combine(userPluginsDir, pluginId);
            var hasUserInstall = Directory.Exists(targetDir);
            var isLoaded = loadedPlugins.ContainsKey(pluginId);

            if (!hasUserInstall && !hadStaged)
            {
                if (isLoaded)
                    throw new InvalidDataException("该插件位于程序目录或外部目录，无法在此直接卸载。");
                return false;
            }

            if (!hasUserInstall)
            {
                // Cancelled a fresh staged install that was not yet loaded.
                return false;
            }

            var pendingRestart = isLoaded;
            if (!pendingRestart)
            {
                try
                {
                    Directory.Delete(targetDir, recursive: true);
                    var sources = ReadSourcesLocked();
                    if (sources.Remove(pluginId)) SaveSourcesLocked(sources);
                }
                catch
                {
                    pendingRestart = true;
                }
            }

            if (pendingRestart)
            {
                var removeDir = Path.Combine(stagingDir, "remove");
                Directory.CreateDirectory(removeDir);
                File.WriteAllText(Path.Combine(removeDir, pluginId + ".flag"), DateTimeOffset.UtcNow.ToString("O"));
            }

            return pendingRestart;
        }
    }

    internal void OpenPluginsFolder()
    {
        Directory.CreateDirectory(userPluginsDir);
        if (OperatingSystem.IsWindows())
        {
            Process.Start(new ProcessStartInfo("explorer.exe", userPluginsDir) { UseShellExecute = true });
        }
        else if (OperatingSystem.IsMacOS())
        {
            Process.Start("open", userPluginsDir);
        }
        else
        {
            Process.Start("xdg-open", userPluginsDir);
        }
    }

    private static HttpClient CreateGitHubClient()
    {
        var client = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
        client.DefaultRequestHeaders.UserAgent.ParseAdd($"Munus-Desktop/{DesktopPluginLoader.CurrentDesktopVersion.ToString(3)}");
        client.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        var token = Environment.GetEnvironmentVariable("MUNUS_GITHUB_TOKEN")?.Trim();
        if (string.IsNullOrEmpty(token)) token = Environment.GetEnvironmentVariable("GITHUB_TOKEN")?.Trim();
        if (!string.IsNullOrEmpty(token))
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        return client;
    }

    private static string ResolveGitHubApiBase()
    {
        var testOverride = Environment.GetEnvironmentVariable("MUNUS_TEST_GITHUB_API_URL")?.Trim();
        if (!string.IsNullOrEmpty(testOverride) &&
            Uri.TryCreate(testOverride, UriKind.Absolute, out var uri) &&
            uri.IsLoopback &&
            uri.Scheme is "http" or "https")
        {
            return uri.GetLeftPart(UriPartial.Authority);
        }
        return "https://api.github.com";
    }

    private static void ValidateDownloadUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri))
            throw new InvalidDataException("无效的下载链接。");
        var isTestLoopback = !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MUNUS_TEST_GITHUB_API_URL")) && uri.IsLoopback;
        if (isTestLoopback) return;
        if (uri.Scheme != Uri.UriSchemeHttps)
            throw new InvalidDataException("插件下载地址必须使用 HTTPS。");
        var host = uri.Host.ToLowerInvariant();
        if (host != "github.com" && !host.EndsWith(".github.com", StringComparison.Ordinal) &&
            !host.EndsWith(".githubusercontent.com", StringComparison.Ordinal))
        {
            throw new InvalidDataException("仅允许从 GitHub 官方地址下载插件包。");
        }
    }

    private static async Task<GitHubReleaseDto> FetchLatestReleaseAsync(
        HttpClient http, string owner, string repo, CancellationToken ct)
    {
        var apiBase = ResolveGitHubApiBase();
        var url = $"{apiBase}/repos/{owner}/{repo}/releases/latest";
        using var resp = await http.GetAsync(url, ct);
        if (resp.StatusCode == System.Net.HttpStatusCode.NotFound)
            throw new InvalidDataException($"未找到仓库 {owner}/{repo} 或该仓库尚未发布正式 GitHub Release。");
        if (resp.StatusCode == System.Net.HttpStatusCode.Forbidden ||
            resp.StatusCode == System.Net.HttpStatusCode.TooManyRequests)
            throw new InvalidDataException("GitHub API 请求频率受限，请稍后再试、配置 MUNUS_GITHUB_TOKEN，或使用本地 .zip 包安装。");
        if (!resp.IsSuccessStatusCode)
            throw new InvalidDataException($"访问 GitHub Releases 失败（HTTP {(int)resp.StatusCode}）。");

        await using var stream = await resp.Content.ReadAsStreamAsync(ct);
        var dto = await JsonSerializer.DeserializeAsync<GitHubReleaseDto>(stream, Json, ct)
            ?? throw new InvalidDataException("无法解析 GitHub Release 响应。");
        return dto;
    }

    private static string GetCurrentPlatformRid()
    {
        var os = OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "osx" : "linux";
        var arch = RuntimeInformation.OSArchitecture switch
        {
            Architecture.Arm64 => "arm64",
            Architecture.X86 => "x86",
            Architecture.Arm => "arm",
            _ => "x64",
        };
        return $"{os}-{arch}";
    }

    private static GitHubAssetDto? SelectZipAsset(GitHubAssetDto[]? assets, string repoName)
    {
        if (assets is null || assets.Length == 0) return null;
        var zips = assets
            .Where(a => !string.IsNullOrWhiteSpace(a.Name) &&
                        a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) &&
                        !string.IsNullOrWhiteSpace(a.BrowserDownloadUrl))
            .ToArray();
        if (zips.Length == 0) return null;

        var currentOs = OperatingSystem.IsWindows() ? "win" : OperatingSystem.IsMacOS() ? "osx" : "linux";
        var currentArch = RuntimeInformation.OSArchitecture switch
        {
            Architecture.Arm64 => "arm64",
            Architecture.X86 => "x86",
            Architecture.Arm => "arm",
            _ => "x64",
        };

        var scored = zips
            .Select((asset, index) => (Asset: asset, Index: index, Score: ScoreZipAsset(asset.Name, repoName, currentOs, currentArch)))
            .Where(x => x.Score >= 0)
            .OrderByDescending(x => x.Score)
            .ThenBy(x => x.Index)
            .FirstOrDefault();

        return scored.Asset;
    }

    private static int ScoreZipAsset(string assetName, string repoName, string currentOs, string currentArch)
    {
        var stem = assetName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)
            ? assetName[..^4]
            : assetName;
        var tokens = stem.Split(['-', '_', '.', ' '], StringSplitOptions.RemoveEmptyEntries)
            .Select(t => t.ToLowerInvariant())
            .ToHashSet(StringComparer.Ordinal);

        string? assetOs = null;
        if (tokens.Overlaps(["win", "windows", "win32", "win64"])) assetOs = "win";
        else if (tokens.Overlaps(["osx", "macos", "darwin", "mac"])) assetOs = "osx";
        else if (tokens.Overlaps(["linux"])) assetOs = "linux";

        string? assetArch = null;
        if (tokens.Overlaps(["arm64", "aarch64"])) assetArch = "arm64";
        else if (tokens.Overlaps(["x64", "amd64", "x86_64", "win64"])) assetArch = "x64";
        else if (tokens.Overlaps(["x86", "i386", "i686", "win32"])) assetArch = "x86";
        else if (tokens.Overlaps(["arm", "armhf"])) assetArch = "arm";

        // Reject assets explicitly built for a different OS or architecture.
        if (assetOs is not null && assetOs != currentOs) return -1;
        if (assetArch is not null && assetArch != currentArch) return -1;

        var score = 0;
        if (assetOs == currentOs && assetArch == currentArch) score += 300;
        else if (assetOs == currentOs) score += 200;
        else if (assetArch == currentArch) score += 100;
        else score += 50; // Platform-neutral universal package

        if (assetName.Contains("plugin", StringComparison.OrdinalIgnoreCase)) score += 20;
        if (assetName.Contains(repoName, StringComparison.OrdinalIgnoreCase)) score += 10;
        return score;
    }

    private static Version? TryExtractVersion(string? tag)
    {
        if (string.IsNullOrWhiteSpace(tag)) return null;
        var match = SemVerTagPattern.Match(tag.Trim());
        if (!match.Success) return null;
        if (int.TryParse(match.Groups[1].Value, out var major) &&
            int.TryParse(match.Groups[2].Value, out var minor) &&
            int.TryParse(match.Groups[3].Value, out var patch))
        {
            return new Version(major, minor, patch);
        }
        return null;
    }

    private static Version? TryParseStrictVersion(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        try { return DesktopPluginLoader.ParseVersion(value.Trim()); }
        catch { return null; }
    }

    private static Version? TryReadVersionFromDirectory(string directory)
    {
        var summary = TryReadManifestSummary(directory);
        return TryParseStrictVersion(summary?.Version);
    }

    private static (string Name, string Version)? TryReadManifestSummary(string directory)
    {
        try
        {
            var manifestPath = Path.Combine(directory, "plugin.json");
            if (!File.Exists(manifestPath)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(manifestPath));
            var root = doc.RootElement;
            var name = root.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
            var version = root.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
            if (string.IsNullOrWhiteSpace(version)) return null;
            return (string.IsNullOrWhiteSpace(name) ? Path.GetFileName(directory) : name.Trim(), version.Trim());
        }
        catch
        {
            return null;
        }
    }

    private static async Task CopyBoundedAsync(Stream input, Stream output, long maxBytes, CancellationToken ct)
    {
        var buffer = new byte[81920];
        long total = 0;
        int read;
        while ((read = await input.ReadAsync(buffer, ct)) > 0)
        {
            total += read;
            if (total > maxBytes)
                throw new InvalidDataException("插件压缩包超过大小上限。");
            await output.WriteAsync(buffer.AsMemory(0, read), ct);
        }
    }

    private static void MoveDirectorySafe(string source, string destination)
    {
        try
        {
            Directory.Move(source, destination);
        }
        catch (IOException) when (!Directory.Exists(destination) && (!OperatingSystem.IsWindows() || !SameVolume(source, destination)))
        {
            // Cross-volume / cross-mount move fallback (e.g., Temp on C:\ -> LocalAppData on another drive, or Linux /tmp -> $HOME)
            CopyDirectoryRecursive(source, destination);
            Directory.Delete(source, recursive: true);
        }
    }

    private static bool SameVolume(string source, string destination) =>
        string.Equals(
            Path.GetPathRoot(Path.GetFullPath(source)),
            Path.GetPathRoot(Path.GetFullPath(destination)),
            StringComparison.OrdinalIgnoreCase);

    private static void CopyDirectoryRecursive(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
        foreach (var dir in Directory.EnumerateDirectories(source))
            CopyDirectoryRecursive(dir, Path.Combine(destination, Path.GetFileName(dir)));
    }

    private string GetPendingSourcePath(string pluginId) =>
        Path.Combine(stagingDir, "sources", pluginId + ".json");

    private PendingSourceEnvelope? ReadPendingSourceLocked(string pluginId) =>
        ReadPendingSourceEnvelopeFile(GetPendingSourcePath(pluginId));

    private void SavePendingSourceLocked(string pluginId, PendingSourceEnvelope envelope)
    {
        var path = GetPendingSourcePath(pluginId);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        WriteJsonAtomic(path, envelope);
    }

    private Dictionary<string, DesktopPluginSourceRecord> ReadSourcesLocked() =>
        ReadSourcesFile(sourcesPath);

    private void SaveSourcesLocked(Dictionary<string, DesktopPluginSourceRecord> data) =>
        SaveSourcesFile(dataRoot, sourcesPath, data);

    private static Dictionary<string, DesktopPluginSourceRecord> ReadSourcesFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return new(StringComparer.Ordinal);
            var parsed = JsonSerializer.Deserialize<Dictionary<string, DesktopPluginSourceRecord>>(File.ReadAllText(path), Json);
            return parsed is null ? new(StringComparer.Ordinal) : new(parsed, StringComparer.Ordinal);
        }
        catch
        {
            return new(StringComparer.Ordinal);
        }
    }

    private static void SaveSourcesFile(string rootDir, string path, Dictionary<string, DesktopPluginSourceRecord> data)
    {
        Directory.CreateDirectory(rootDir);
        WriteJsonAtomic(path, data);
    }

    private static PendingSourceEnvelope? ReadPendingSourceEnvelopeFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            var parsed = JsonSerializer.Deserialize<PendingSourceEnvelope>(File.ReadAllText(path), Json);
            return parsed?.Source is null ? null : parsed;
        }
        catch
        {
            return null;
        }
    }

    private static DesktopPluginSourceRecord? ReadSourceRecordFile(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            return JsonSerializer.Deserialize<DesktopPluginSourceRecord>(File.ReadAllText(path), Json);
        }
        catch
        {
            return null;
        }
    }

    private static void WriteJsonAtomic<T>(string path, T value)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N");
        File.WriteAllText(temp, JsonSerializer.Serialize(value, Json));
        File.Move(temp, path, overwrite: true);
    }

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private sealed record PendingSourceEnvelope(DesktopPluginSourceRecord Source, string Action);

    private sealed record GitHubReleaseDto(
        [property: System.Text.Json.Serialization.JsonPropertyName("tag_name")] string TagName,
        [property: System.Text.Json.Serialization.JsonPropertyName("html_url")] string? HtmlUrl,
        [property: System.Text.Json.Serialization.JsonPropertyName("assets")] GitHubAssetDto[]? Assets);

    private sealed record GitHubAssetDto(
        [property: System.Text.Json.Serialization.JsonPropertyName("name")] string Name,
        [property: System.Text.Json.Serialization.JsonPropertyName("browser_download_url")] string BrowserDownloadUrl);
}
