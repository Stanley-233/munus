#if !DEBUG
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;

internal sealed class ServerSettings
{
    private readonly string path = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Munus", "server-url.txt");
    private readonly string defaultUrl;
    private readonly bool managed;
    private string saved;

    // Keep the proxy target fixed for the lifetime of this window and its credentials.
    internal Uri Active { get; }

    internal ServerSettings(string defaultUrl)
    {
        this.defaultUrl = defaultUrl;
        var configured = Environment.GetEnvironmentVariable("MUNUS_SERVER_URL")?.Trim();
        if (string.IsNullOrEmpty(configured))
            configured = Environment.GetEnvironmentVariable("Munus__ServerUrl")?.Trim();
        managed = !string.IsNullOrEmpty(configured);
        saved = defaultUrl;
        if (managed)
        {
            var uri = new Uri(configured!, UriKind.Absolute);
            if (uri.Scheme is not ("http" or "https") || uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "")
                throw new InvalidOperationException("Invalid Munus server URL in environment.");
            saved = uri.GetLeftPart(UriPartial.Authority);
        }
        else
        {
            try
            {
                if (File.Exists(path) && Parse(File.ReadAllText(path)) is { } uri)
                    saved = uri.GetLeftPart(UriPartial.Authority);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
        Active = new Uri(saved);
    }

    private static Uri? Parse(string? url) =>
        Uri.TryCreate(url?.Trim(), UriKind.Absolute, out var uri) &&
        (uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback)) &&
        uri.AbsolutePath == "/" && uri.UserInfo == "" && uri.Query == "" && uri.Fragment == ""
            ? uri : null;

    internal sealed record Input(string Url);

    internal void Map(WebApplication app)
    {
        var routes = DesktopWebHost.LocalRoutes(app, "/_munus/server");
        routes.MapGet("", Snapshot);
        routes.MapPost("", Save);
        routes.MapPost("/test", TestAsync);
    }

    private IResult Snapshot() => Results.Ok(new
    {
        active = Active.GetLeftPart(UriPartial.Authority), saved, defaultUrl, managed
    });

    private IResult Save(Input input)
    {
        if (managed) return Results.StatusCode(403);
        if (Parse(input.Url) is not { } uri) return Results.BadRequest();
        var url = uri.GetLeftPart(UriPartial.Authority);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + "." + Guid.NewGuid().ToString("N");
        File.WriteAllText(temp, url);
        File.Move(temp, path, overwrite: true);
        saved = url;
        return Snapshot();
    }

    private static async Task<IResult> TestAsync(Input input, IHttpClientFactory factory, CancellationToken token)
    {
        if (Parse(input.Url) is not { } uri) return Results.BadRequest();
        using var client = factory.CreateClient("Munus.Server");
        client.Timeout = TimeSpan.FromSeconds(6);
        client.MaxResponseContentBufferSize = 8192;
        try
        {
            using var response = await client.GetAsync(new Uri(uri, "/api/health"), token);
            if (response.IsSuccessStatusCode &&
                JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsByteArrayAsync(token)) is
                    { ValueKind: JsonValueKind.Object } body &&
                body.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.String && status.ValueEquals("ok"))
                return Results.Ok();
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or JsonException) { }
        return Results.StatusCode(502);
    }
}
#endif
