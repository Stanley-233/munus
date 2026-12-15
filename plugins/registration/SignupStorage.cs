using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using Munus.Persistence;

namespace Munus.Registration;

public sealed class SignupStorage(PlatformDb db, ILogger<SignupStorage> logger) : IAsyncDisposable
{
    private readonly string root = Path.Combine(Path.GetDirectoryName(db.Database.GetDbConnection().DataSource)!, "registration");
    private readonly List<SignupFile> touched = [];

    internal string FilePath(Guid workspace, Guid file) =>
        Path.Combine(root, workspace.ToString("N"), file.ToString("N"));

    internal void Track(IEnumerable<SignupFile> files) => touched.AddRange(files);

    internal async Task WriteAsync(SignupFile file, byte[] bytes, CancellationToken ct)
    {
        var path = FilePath(file.WorkspaceId, file.Id);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, true);
        touched.Add(file);
        await stream.WriteAsync(bytes, ct);
    }

    // Requests may run inside the workspace authorization transaction. Only remove files
    // after the outer commit or rollback, based on the rows that actually survived it.
    public async ValueTask DisposeAsync()
    {
        if (touched.Count == 0) return;
        var ids = touched.Select(f => f.Id).ToArray();
        var retained = await db.Set<SignupFile>().Where(f => ids.Contains(f.Id)).Select(f => f.Id).ToHashSetAsync();
        foreach (var file in touched.Where(f => !retained.Contains(f.Id)))
        {
            try { File.Delete(FilePath(file.WorkspaceId, file.Id)); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(e, "Could not remove unused registration file {FileId}", file.Id);
            }
        }
    }

    // The schema migration stages old blobs until all files are written. A failed
    // startup keeps the staging table so the next startup can safely repeat the copy.
    public async Task MigrateFilesAsync()
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = transaction.GetDbTransaction();
        command.CommandText = "SELECT 1 FROM sqlite_schema WHERE name = 'SignupFileMigration' AND type = 'table'";
        if (await command.ExecuteScalarAsync() == null) return;
        command.CommandText = "SELECT WorkspaceId, Id, Bytes FROM SignupFileMigration";
        await using (var reader = await command.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                var path = FilePath(reader.GetGuid(0), reader.GetGuid(1));
                var bytes = (byte[])reader.GetValue(2);
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                if (File.Exists(path))
                {
                    var existing = await File.ReadAllBytesAsync(path);
                    if (!bytes.SequenceEqual(existing))
                        throw new IOException($"Registration file differs from database copy: {path}");
                    continue;
                }
                await File.WriteAllBytesAsync(path + ".tmp", bytes);
                File.Move(path + ".tmp", path);
            }
        }
        await db.Database.ExecuteSqlRawAsync("DROP TABLE SignupFileMigration");
        await transaction.CommitAsync();
    }
}
