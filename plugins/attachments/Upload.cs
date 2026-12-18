using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Munus.Plugin.Hosting;

namespace Munus.Attachments;

// Buffer the bounded multipart request before the workspace filter takes SQLite's write lock.
internal sealed record Upload<T>(T? Data, List<UploadedDocument> Files) where T : class
{
    public static async ValueTask<Upload<T>> BindAsync(HttpContext http)
    {
        var storage = http.RequestServices.GetRequiredService<IPluginFiles<AttachmentArea>>();
        var ct = http.RequestAborted;
        var invalid = new Upload<T>(null, []);
        var (data, files) = await storage.ReadFormAsync<T>(http.Request, ct, maxFiles: 5, maxJsonBytes: 1024 * 1024);
        if (data == null || files is not { Count: > 0 }) return invalid;
        var upload = new Upload<T>(data, []);
        foreach (var file in files)
        {
            if (file.Name != "files" || await storage.ReadDocumentAsync(file, ct) is not { } document)
                return invalid;
            upload.Files.Add(document);
        }
        return upload;
    }
}
