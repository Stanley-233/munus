using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Munus.Persistence;
using Munus.Plugin.Hosting;

namespace Munus.Files;

public sealed class FilePlugin : IServerPlugin
{
    public void ConfigureServices(IServiceCollection services) =>
        services.AddScoped(typeof(IPluginFiles<>), typeof(PluginFiles<>));

    // Only the caller can decide who may read a particular file.
    public void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace) { }
}

internal sealed class PluginFiles<TArea>(PlatformDb db, TArea area, ILogger<FilePlugin> logger)
    : IPluginFiles<TArea>, IAsyncDisposable where TArea : IFileArea
{
    private const int MiB = 1024 * 1024;
    private readonly string root = Regex.IsMatch(area.PluginId, @"\A[a-z0-9][a-z0-9._-]{0,127}\z")
        ? Path.Combine(Path.GetDirectoryName(db.Database.GetDbConnection().DataSource)!, area.PluginId)
        : throw new ArgumentException("Invalid plugin file area.");
    private readonly Dictionary<Guid, string> touched = [];

    private string PathFor(Guid workspaceId, Guid id) =>
        Path.Combine(root, workspaceId.ToString("N"), id.ToString("N"));

    public async Task<(T? Data, IFormFileCollection? Files)> ReadFormAsync<T>(HttpRequest request, CancellationToken ct,
        int maxFiles = 40, int maxJsonBytes = 128 * 1024) where T : class
    {
        if (!request.HasFormContentType || request.ContentLength > 11 * MiB) return default;
        var limit = request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>();
        if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = Math.Min(limit.MaxRequestBodySize ?? long.MaxValue, 11 * MiB);
        try
        {
            var form = await request.ReadFormAsync(new FormOptions
            {
                MultipartBodyLengthLimit = 5 * MiB, ValueCountLimit = maxFiles + 1, ValueLengthLimit = maxJsonBytes
            }, ct);
            if (form.Count != 1 || form["data"] is not { Count: 1 } data || data[0] is not { } json ||
                json.Length > maxJsonBytes || form.Files.Count > maxFiles || form.Files.Sum(f => f.Length) > 10 * MiB)
                return default;
            return (JsonSerializer.Deserialize<T>(json, JsonSerializerOptions.Web), form.Files);
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or BadHttpRequestException) { return default; }
    }

    public Task<UploadedDocument?> ReadDocumentAsync(IFormFile file, CancellationToken ct) =>
        DocumentUpload.ReadAsync(file, ct);

    public async Task<bool> HasRoomAsync(Guid workspaceId, long added, CancellationToken ct) =>
        added == 0 || added > 0 && added <= 256L * MiB -
            await area.Index.Where(f => f.WorkspaceId == workspaceId).SumAsync(f => f.Size, ct);

    public async Task<Guid> WriteAsync(Guid workspaceId, UploadedDocument document, CancellationToken ct)
    {
        var id = Guid.NewGuid();
        var path = PathFor(workspaceId, id);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true);
        touched.Add(id, path);
        await stream.WriteAsync(document.Bytes, ct);
        return id;
    }

    public void TrackRemoval(Guid workspaceId, Guid fileId) => touched[fileId] = PathFor(workspaceId, fileId);

    public IResult Download(HttpContext http, Guid workspaceId, Guid fileId, string name)
    {
        http.Response.Headers.CacheControl = "private, no-store";
        http.Response.Headers.XContentTypeOptions = "nosniff";
        var path = PathFor(workspaceId, fileId);
        return File.Exists(path) ? TypedResults.PhysicalFile(path, "application/octet-stream", name)
            : TypedResults.Problem(statusCode: 404, title: "附件缺失，请联系服务器管理员检查备份。");
    }

    // Startup migrations can safely retry without overwriting an existing file.
    public async Task RestoreAsync(Guid workspaceId, Guid fileId, byte[] bytes, CancellationToken ct)
    {
        var path = PathFor(workspaceId, fileId);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (File.Exists(path))
        {
            var existing = await File.ReadAllBytesAsync(path, ct);
            if (!bytes.SequenceEqual(existing))
                throw new IOException($"File differs from database copy: {path}");
            return;
        }
        await File.WriteAllBytesAsync(path + ".tmp", bytes, ct);
        File.Move(path + ".tmp", path);
    }

    // Scope disposal runs after the outer transaction, including rollback on validation errors.
    public async ValueTask DisposeAsync()
    {
        if (touched.Count == 0) return;
        var ids = touched.Keys.ToArray();
        var retained = await area.Index.Where(f => ids.Contains(f.Id)).Select(f => f.Id).ToHashSetAsync();
        foreach (var (id, path) in touched)
        {
            if (retained.Contains(id)) continue;
            try { File.Delete(path); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(ex, "Could not remove unused file {FileId}", id);
            }
        }
    }
}
