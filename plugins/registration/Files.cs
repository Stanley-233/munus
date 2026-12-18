using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Munus.Persistence;
using Munus.Plugin.Hosting;

namespace Munus.Registration;

public static partial class RegistrationModule
{
    private const string FileError = "文件须为 PDF、DOCX、XLSX、JPG 或 PNG，单个不超过 5 MB，总共不超过 10 MB";

    private static async Task<SignupFile?> ReadFileAsync(IFormFile file, Guid workspaceId, Guid? entryId,
        IPluginFiles<SignupStorage> storage, CancellationToken ct)
    {
        if (await storage.ReadDocumentAsync(file, ct) is not { } upload) return null;
        var id = await storage.WriteAsync(workspaceId, upload, ct);
        return new SignupFile(id, workspaceId, entryId, upload.Name, upload.Bytes.Length);
    }

    private static async Task<IResult> DownloadAsync(Guid workspaceId, Guid id, HttpContext http, PlatformDb db,
        IPluginFiles<SignupStorage> storage, CancellationToken ct) => FileResult(http, storage, await db.Set<SignupFile>().AsNoTracking()
            .SingleOrDefaultAsync(f => f.Id == id && f.WorkspaceId == workspaceId && f.EntryId != null, ct));

    private static IResult FileResult(HttpContext http, IPluginFiles<SignupStorage> storage, SignupFile? file) =>
        file == null ? TypedResults.NotFound() : storage.Download(http, file.WorkspaceId, file.Id, file.Name);
}
