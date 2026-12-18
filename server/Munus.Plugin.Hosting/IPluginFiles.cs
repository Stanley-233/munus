using Microsoft.AspNetCore.Http;

namespace Munus.Plugin.Hosting;

public sealed record FileReference
{
    public required Guid Id { get; init; }
    public required Guid WorkspaceId { get; init; }
    public required long Size { get; init; }
}
public sealed record UploadedDocument(string Name, byte[] Bytes);

/// <summary>Business plugins own metadata and access rules. Index must include all retained files, even hidden ones.</summary>
public interface IFileArea
{
    string PluginId { get; }
    IQueryable<FileReference> Index { get; }
}

/// <summary>Scoped file operations provided by the "file" directory plugin.</summary>
public interface IPluginFiles<TArea> where TArea : IFileArea
{
    Task<(T? Data, IFormFileCollection? Files)> ReadFormAsync<T>(HttpRequest request, CancellationToken ct,
        int maxFiles = 40, int maxJsonBytes = 128 * 1024) where T : class;
    Task<UploadedDocument?> ReadDocumentAsync(IFormFile file, CancellationToken ct);
    Task<bool> HasRoomAsync(Guid workspaceId, long added, CancellationToken ct);
    Task<Guid> WriteAsync(Guid workspaceId, UploadedDocument document, CancellationToken ct);
    void TrackRemoval(Guid workspaceId, Guid fileId);
    IResult Download(HttpContext http, Guid workspaceId, Guid fileId, string name);
    Task RestoreAsync(Guid workspaceId, Guid fileId, byte[] bytes, CancellationToken ct);
}
