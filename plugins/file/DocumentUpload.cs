using System.IO.Compression;
using Microsoft.AspNetCore.Http;
using Munus.Plugin.Hosting;

namespace Munus.Files;

internal static class DocumentUpload
{
    public static async Task<UploadedDocument?> ReadAsync(IFormFile file, CancellationToken ct)
    {
        var name = Path.GetFileName(file.FileName.Replace('\\', '/'));
        if (file.Length is <= 0 or > 5 * 1024 * 1024 || name.Length is 0 or > 150 || name.Any(char.IsControl)
            || name.IndexOfAny([':', '<', '>', '"', '|', '?', '*']) >= 0) return null;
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
        return valid ? new UploadedDocument(name, bytes) : null;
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
}
