using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference(options => options.WithTitle("Munus API"));
}

app.MapGet("/api/health", () => TypedResults.Ok(new HealthResponse("ok")));

app.Run();

internal sealed record HealthResponse(string Status);
