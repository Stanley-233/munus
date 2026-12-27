using System.Diagnostics;
using System.IO.Compression;
using System.Net.Http.Headers;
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
    string Action,              // "installed" | "upgraded"
    string? Repository,
    string? ReleaseTag);

internal sealed record UpdateCheckResult(
    string PluginId,
    string CurrentVersion,
    string? LatestTag,
    string? LatestVersion,
    string? ReleaseUrl,
    bool HasUpdate,
    bool HasZipAsset);

internal sealed class DesktopPluginInstaller
{
    private const long MaxZipBytes = 100L * 1024 * 1024;
    private const long MaxExpandedBytes = 260L * 1024 * 1024;
    private const int MaxEntries = 2000;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private static readonly Regex RepoSegment = new(@"\A[A-Za-z0-9._-]{1,100}\z");
    private static readonly Regex IdPattern = new(@"\A[a-z0-9][a-z0-9._-]{0,127}\z");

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

    internal static void ApplyPendingChanges(string dataRoot, ILogger logger)
    {
        var userDir = Path.Combine(dataRoot, "desktop-plugins");
        var staging = Path.Combine(dataRoot, "desktop-plugins-staging");
        var removeDir = Path.Combine(staging, "remove");
        var installDir = Path.Combine(staging, "install");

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
                        if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
                        File.Delete(marker);
                    });
                    logger.LogInformation("Applied pending removal of desktop plugin {PluginId}", id);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to apply pending removal for desktop plugin {PluginId}", id);
                }
            }
        }

        if (Directory.Exists(installDir))
        {
            Directory.CreateDirectory(userDir);
            foreach (var staged in Directory.EnumerateDirectories(installDir))
            {
                var id = Path.GetFileName(staged);
                if (!IdPattern.IsMatch(id)) continue;
                var target = Path.Combine(userDir, id);
                try
                {
                    RetryFileOp(() =>
                    {
                        if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
                        Directory.Move(staged, target);
                    });
                    logger.LogInformation("Applied pending install/upgrade of desktop plugin {PluginId}", id);
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex, "Failed to apply pending install for desktop plugin {PluginId}", id);
                }
            }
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
            catch (Exception ex) when (attempt < 10 && ex is IOException or UnauthorizedAccessException)
            {
                Thread.Sleep(150);
            }
        }
    }

    internal Dictionary<string, DesktopPluginSourceRecord> ReadSources()
    {
        lock (gate) return ReadSourcesLocked();
    }

    internal (string[] PendingInstalls, string[] PendingRemovals) GetPendingState()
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
            return (installs, removals);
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
        IReadOnlyCollection<string> loadedPluginIds,
        CancellationToken ct)
    {
        if (!TryParseGitHubRepo(repoInput, out var owner, out var repo))
            throw new InvalidDataException("请输入有效的 GitHub 仓库地址（例如 https://github.com/owner/repo 或 owner/repo）。");

        using var http = CreateGitHubClient();
        var release = await FetchLatestReleaseAsync(http, owner, repo, ct);
        var asset = SelectZipAsset(release.Assets, repo)
            ?? throw new InvalidDataException($"仓库 {owner}/{repo} 的最新 Release（{release.TagName}）中未找到可安装的 .zip 插件包资产。");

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
                loadedPluginIds,
                sourceKind: "github",
                repository: $"{owner}/{repo}",
                releaseTag: release.TagName,
                releaseUrl: release.HtmlUrl);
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
        var sources = ReadSources();
        if (!sources.TryGetValue(current.Id, out var source) ||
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
        var hasUpdate = false;
        if (parsedLatest is not null && Version.TryParse(current.Version, out var curVer))
        {
            hasUpdate = parsedLatest > curVer;
        }
        else if (!string.Equals(release.TagName, source.ReleaseTag, StringComparison.OrdinalIgnoreCase))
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
            zipAsset is not null);
    }

    internal InstallPluginResult InstallFromZipStream(
        Stream zipStream,
        IReadOnlyCollection<string> loadedPluginIds,
        string sourceKind = "zip",
        string? repository = null,
        string? releaseTag = null,
        string? releaseUrl = null)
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

            lock (gate)
            {
                Directory.CreateDirectory(userPluginsDir);
                var targetDir = Path.Combine(userPluginsDir, metadata.Id);
                var existed = Directory.Exists(targetDir) || loadedPluginIds.Contains(metadata.Id);
                var removeMarker = Path.Combine(stagingDir, "remove", metadata.Id + ".flag");
                if (File.Exists(removeMarker)) File.Delete(removeMarker);

                var staged = false;
                if (!existed)
                {
                    MoveDirectorySafe(tempExtract, targetDir);
                }
                else
                {
                    var stageTarget = Path.Combine(stagingDir, "install", metadata.Id);
                    Directory.CreateDirectory(Path.GetDirectoryName(stageTarget)!);
                    if (Directory.Exists(stageTarget)) Directory.Delete(stageTarget, recursive: true);
                    MoveDirectorySafe(tempExtract, stageTarget);
                    staged = true;
                }

                var sources = ReadSourcesLocked();
                sources[metadata.Id] = new DesktopPluginSourceRecord(
                    metadata.Id,
                    sourceKind,
                    repository,
                    releaseTag,
                    releaseUrl,
                    metadata.Version,
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                SaveSourcesLocked(sources);

                return new InstallPluginResult(
                    metadata,
                    PendingRestart: true,
                    Action: existed || staged ? "upgraded" : "installed",
                    Repository: repository,
                    ReleaseTag: releaseTag);
            }
        }
        finally
        {
            try { if (Directory.Exists(tempExtract)) Directory.Delete(tempExtract, recursive: true); } catch { }
        }
    }

    internal bool Uninstall(string pluginId, IReadOnlyCollection<string> loadedPluginIds)
    {
        if (!IdPattern.IsMatch(pluginId))
            throw new InvalidDataException("无效的插件 ID。");

        lock (gate)
        {
            var stagedInstall = Path.Combine(stagingDir, "install", pluginId);
            if (Directory.Exists(stagedInstall)) Directory.Delete(stagedInstall, recursive: true);

            var targetDir = Path.Combine(userPluginsDir, pluginId);
            var pendingRestart = loadedPluginIds.Contains(pluginId);

            if (Directory.Exists(targetDir))
            {
                if (!pendingRestart)
                {
                    try
                    {
                        Directory.Delete(targetDir, recursive: true);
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
            }

            var sources = ReadSourcesLocked();
            if (sources.Remove(pluginId)) SaveSourcesLocked(sources);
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
            throw new InvalidDataException($"未找到仓库 {owner}/{repo} 或该仓库尚未发布 GitHub Release。");
        if (resp.StatusCode == System.Net.HttpStatusCode.Forbidden ||
            resp.StatusCode == System.Net.HttpStatusCode.TooManyRequests)
            throw new InvalidDataException("GitHub API 请求频率受限，请稍后再试或使用本地 .zip 包安装。");
        if (!resp.IsSuccessStatusCode)
            throw new InvalidDataException($"访问 GitHub Releases 失败（HTTP {(int)resp.StatusCode}）。");

        await using var stream = await resp.Content.ReadAsStreamAsync(ct);
        var dto = await JsonSerializer.DeserializeAsync<GitHubReleaseDto>(stream, Json, ct)
            ?? throw new InvalidDataException("无法解析 GitHub Release 响应。");
        return dto;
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
        return zips.FirstOrDefault(a => a.Name.Contains("plugin", StringComparison.OrdinalIgnoreCase))
            ?? zips.FirstOrDefault(a => a.Name.Contains(repoName, StringComparison.OrdinalIgnoreCase))
            ?? zips[0];
    }

    private static Version? TryExtractVersion(string? tag)
    {
        if (string.IsNullOrWhiteSpace(tag)) return null;
        var clean = tag.Trim().TrimStart('v', 'V');
        var dash = clean.IndexOf('-');
        if (dash >= 0) clean = clean[..dash];
        return Version.TryParse(clean, out var v) && v.Build >= 0 ? v : null;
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
        catch (IOException)
        {
            // Cross-volume move fallback (e.g., Temp on C:\ -> LocalAppData on another drive)
            CopyDirectoryRecursive(source, destination);
            Directory.Delete(source, recursive: true);
        }
    }

    private static void CopyDirectoryRecursive(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), overwrite: true);
        foreach (var dir in Directory.EnumerateDirectories(source))
            CopyDirectoryRecursive(dir, Path.Combine(destination, Path.GetFileName(dir)));
    }

    private Dictionary<string, DesktopPluginSourceRecord> ReadSourcesLocked()
    {
        try
        {
            if (!File.Exists(sourcesPath)) return new(StringComparer.Ordinal);
            var parsed = JsonSerializer.Deserialize<Dictionary<string, DesktopPluginSourceRecord>>(File.ReadAllText(sourcesPath), Json);
            return parsed is null ? new(StringComparer.Ordinal) : new(parsed, StringComparer.Ordinal);
        }
        catch
        {
            return new(StringComparer.Ordinal);
        }
    }

    private void SaveSourcesLocked(Dictionary<string, DesktopPluginSourceRecord> data)
    {
        Directory.CreateDirectory(dataRoot);
        var temp = sourcesPath + "." + Guid.NewGuid().ToString("N");
        File.WriteAllText(temp, JsonSerializer.Serialize(data, Json));
        File.Move(temp, sourcesPath, overwrite: true);
    }

    private sealed record GitHubReleaseDto(
        [property: System.Text.Json.Serialization.JsonPropertyName("tag_name")] string TagName,
        [property: System.Text.Json.Serialization.JsonPropertyName("html_url")] string? HtmlUrl,
        [property: System.Text.Json.Serialization.JsonPropertyName("assets")] GitHubAssetDto[]? Assets);

    private sealed record GitHubAssetDto(
        [property: System.Text.Json.Serialization.JsonPropertyName("name")] string Name,
        [property: System.Text.Json.Serialization.JsonPropertyName("browser_download_url")] string BrowserDownloadUrl);
}
