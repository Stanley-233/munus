using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Munus.Authorization;
using Munus.Conference;
using Munus.Identity;
using Munus.Persistence;
using Munus.Round;
using Munus.Registration;
using Munus.Time;
using Munus.Workspaces;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi(SessionOpenApi.DescribeSessionAuthentication);
builder.Services.AddProblemDetails();
builder.Services.AddMunusIdentity();
builder.Services.AddWorkspaceAuthorization();
builder.Services.AddInstanceAdministration();
builder.Services.AddRegistration();
builder.Services.AddConferencePermissions();
builder.Services.AddTimelinePermissions();
builder.Services.AddConferenceRounds();

var dataDirectory = builder.Configuration["Munus:DataDirectory"] ??
    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Munus", "Server");
var databasePath = Path.Combine(Path.GetFullPath(dataDirectory), "munus.db");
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
    await scope.ServiceProvider.GetRequiredService<SignupStorage>().MigrateFilesAsync();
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
app.MapRegistration(api, workspace);

app.Run();

internal sealed record HealthResponse(string Status);
