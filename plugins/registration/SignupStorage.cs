using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Munus.Persistence;
using Munus.Plugin.Hosting;

namespace Munus.Registration;

internal sealed class SignupStorage(PlatformDb db) : IFileArea
{
    public string PluginId => "registration";
    public IQueryable<FileReference> Index => db.Set<SignupFile>()
        .Select(f => new FileReference { Id = f.Id, WorkspaceId = f.WorkspaceId, Size = f.Size });

    // The schema migration stages old blobs until all files are written. A failed
    // startup keeps the staging table so the next startup can safely repeat the copy.
    public async Task MigrateFilesAsync(IPluginFiles<SignupStorage> files)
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
                await files.RestoreAsync(reader.GetGuid(0), reader.GetGuid(1), (byte[])reader.GetValue(2), CancellationToken.None);
            }
        }
        await db.Database.ExecuteSqlRawAsync("DROP TABLE SignupFileMigration");
        await transaction.CommitAsync();
    }
}
