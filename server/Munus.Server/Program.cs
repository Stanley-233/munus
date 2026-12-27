using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Conference;
using Munus.Identity;
using Munus.Persistence;
using Munus.Round;
using Munus.Server;
using Munus.Time;
using Munus.Workspaces;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi(SessionOpenApi.DescribeSessionAuthentication);
builder.Services.AddProblemDetails();
builder.Services.AddMunusIdentity();
builder.Services.AddWorkspaceAuthorization();
builder.Services.AddInstanceAdministration();
builder.Services.AddConferencePermissions();
builder.Services.AddTimelinePermissions();
builder.Services.AddConferenceRounds();
using var startupLogs = LoggerFactory.Create(logging => logging.AddSimpleConsole());
var plugins = PluginLoader.Load(builder.Services, startupLogs.CreateLogger("Munus.Plugins"));

var dataDirectory = Path.GetFullPath(builder.Configuration["Munus:DataDirectory"] ??
    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Munus", "Server"));
var keysDirectory = Path.Combine(dataDirectory, "keys");
Directory.CreateDirectory(keysDirectory);
builder.Services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(keysDirectory))
    .SetApplicationName("Munus.Server");
var databasePath = Path.Combine(dataDirectory, "munus.db");
var connectionString = new SqliteConnectionStringBuilder
{
    DataSource = databasePath,
    ForeignKeys = true
}.ToString();
builder.Services.AddDbContext<PlatformDb>(options => options.UseSqlite(connectionString));

var app = builder.Build();
app.Services.GetRequiredService<PermissionCatalog>();
app.Services.GetRequiredService<PluginCatalog>();

Directory.CreateDirectory(Path.GetDirectoryName(databasePath)!);
await using (var scope = app.Services.CreateAsyncScope())
{
    await scope.ServiceProvider.GetRequiredService<PlatformDb>().Database.MigrateAsync();
    foreach (var plugin in plugins.Values) await plugin.InitializeAsync(scope.ServiceProvider);
    await IdentityModule.InitializeAdministratorAsync(scope.ServiceProvider, app.Configuration);
}

app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseRouting();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference(options => options.WithTitle("Munus API"));
}

app.MapGet("/api/health", () => TypedResults.Ok(new HealthResponse("ok")));
app.MapAdminPage();

var api = app.MapGroup("/api/v1");
api.MapPluginCatalog();
api.MapInstanceAdminEndpoints();
api.MapIdentityEndpoints();
api.MapInvitationRedemptionEndpoints();

var workspaces = api.MapGroup("/workspaces");
workspaces.MapWorkspaceCollectionEndpoints();
var workspace = workspaces.MapGroup("/{workspaceId:guid}").RequireWorkspaceMembership();
workspace.MapWorkspaceMemberEndpoints();
workspace.MapInvitationManagementEndpoints();
workspace.MapGroupEndpoints();
workspace.MapConferenceEndpoints();
workspace.MapTimelineEndpoints();
workspace.MapRoundEndpoints();
app.MapPlugins(api, workspace, plugins);

app.Run();

internal sealed record HealthResponse(string Status);
