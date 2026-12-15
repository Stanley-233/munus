using System.IO.Compression;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Munus.Persistence;

namespace Munus.Registration;

public static partial class RegistrationModule
{
    private const int MiB = 1024 * 1024;
    private const string FileError = "文件须为 PDF、DOCX、XLSX、JPG 或 PNG，单个不超过 5 MB，总共不超过 10 MB。";

    private static async Task<(T? Data, IFormFileCollection? Files)> ReadUpload<T>(HttpRequest request,
        CancellationToken ct) where T : class
    {
        if (!request.HasFormContentType || request.ContentLength > 11 * MiB) return default;
        var limit = request.HttpContext.Features.Get<IHttpMaxRequestBodySizeFeature>();
        if (limit is { IsReadOnly: false }) limit.MaxRequestBodySize = Math.Min(limit.MaxRequestBodySize ?? long.MaxValue, 11 * MiB);
        try
        {
            var form = await request.ReadFormAsync(new FormOptions
            {
                MultipartBodyLengthLimit = 5 * MiB, ValueCountLimit = 42, ValueLengthLimit = 128 * 1024
            }, ct);
            if (form["data"] is not { Count: 1 } data || data[0] is not { Length: <= 131072 } json ||
                form.Files.Sum(f => f.Length) > 10 * MiB) return default;
            return (JsonSerializer.Deserialize<T>(json, Json), form.Files);
        }
        catch (Exception e) when (e is InvalidDataException or JsonException or BadHttpRequestException) { return default; }
    }

    private static async Task<SignupFile?> ReadFileAsync(IFormFile file, Guid workspaceId, Guid? entryId, SignupStorage storage, CancellationToken ct)
    {
        var name = Path.GetFileName(file.FileName.Replace('\\', '/'));
        if (file.Length is <= 0 or > 5 * MiB || name.Length is 0 or > 150 || name.Any(char.IsControl)) return null;
        await using var stream = file.OpenReadStream();
        var bytes = new byte[file.Length];
        await stream.ReadExactlyAsync(bytes, ct);
        bool valid = Path.GetExtension(name).ToLowerInvariant() switch
        {
            ".pdf" => bytes.AsSpan().StartsWith("%PDF-"u8),
            ".png" => bytes.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
            ".jpg" or ".jpeg" => bytes.AsSpan().StartsWith(new byte[] { 255, 216, 255 }),
            ".docx" => OfficeDocument(bytes, "word/document.xml"),
            ".xlsx" => OfficeDocument(bytes, "xl/workbook.xml"),
            _ => false
        };
        if (!valid) return null;
        var record = new SignupFile(Guid.NewGuid(), workspaceId, entryId, name, bytes.Length);
        await storage.WriteAsync(record, bytes, ct);
        return record;
    }

    private static bool OfficeDocument(byte[] bytes, string part)
    {
        if (!bytes.AsSpan().StartsWith("PK"u8)) return false;
        try
        {
            using var archive = new ZipArchive(new MemoryStream(bytes));
            return archive.GetEntry("[Content_Types].xml") != null && archive.GetEntry(part) != null &&
                !archive.Entries.Any(e => e.Name.EndsWith(".bin", StringComparison.OrdinalIgnoreCase) &&
                    e.Name.StartsWith("vba", StringComparison.OrdinalIgnoreCase));
        }
        catch (InvalidDataException) { return false; }
    }

    private static async Task<bool> HasRoomAsync(PlatformDb db, Guid workspaceId, long added, CancellationToken ct) =>
        added == 0 || await db.Set<SignupFile>().Where(f => f.WorkspaceId == workspaceId)
            .SumAsync(f => f.Size, ct) + added <= 256 * MiB;

    private static async Task<IResult> DownloadAsync(Guid workspaceId, Guid id, HttpContext http, PlatformDb db,
        SignupStorage storage, CancellationToken ct) => FileResult(http, storage, await db.Set<SignupFile>().AsNoTracking()
            .SingleOrDefaultAsync(f => f.Id == id && f.WorkspaceId == workspaceId && f.EntryId != null, ct));

    private static IResult FileResult(HttpContext http, SignupStorage storage, SignupFile? file)
    {
        http.Response.Headers.CacheControl = "no-store";
        http.Response.Headers.XContentTypeOptions = "nosniff";
        if (file == null) return TypedResults.NotFound();
        var path = storage.FilePath(file.WorkspaceId, file.Id);
        return File.Exists(path) ? TypedResults.PhysicalFile(path, "application/octet-stream", file.Name)
            : TypedResults.Problem(statusCode: 404, title: "附件缺失，请联系服务器管理员检查备份。");
    }
}
