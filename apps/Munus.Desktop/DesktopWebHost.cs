#if !DEBUG
using System.Net;
using System.Net.Http.Headers;
using System.Net.WebSockets;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

internal static class DesktopWebHost
{
    private const string DshSecretHeader = "x-munus-dsh-secret";
    private const string DefaultMunusServerUrl = "http://127.0.0.1:5073";

    private static readonly HashSet<string> HopByHopHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Connection",
        "Keep-Alive",
        "Proxy-Authenticate",
        "Proxy-Authorization",
        "TE",
        "Trailer",
        "Transfer-Encoding",
        "Upgrade",
        "Host",
    };

    private static readonly HashSet<string> ContentHeaderNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Allow",
        "Content-Disposition",
        "Content-Encoding",
        "Content-Language",
        "Content-Length",
        "Content-Location",
        "Content-MD5",
        "Content-Range",
        "Content-Type",
        "Expires",
        "Last-Modified",
    };

    private static readonly HashSet<string> DshStrippedRequestHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "Authorization",
        "Origin",
        "Cookie",
        "Sec-Fetch-Site",
    };

    internal static WebApplication Create(DesktopUpdates updates)
    {
        var webRoot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
        var indexPath = Path.Combine(webRoot, "index.html");
        if (!File.Exists(indexPath))
        {
            throw new FileNotFoundException("The packaged Munus frontend is missing.", indexPath);
        }

        var munusServerUri = ResolveTrustedServerUri();
        var listenPort = ResolveListenPort();

        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
        {
            ContentRootPath = AppContext.BaseDirectory,
            WebRootPath = webRoot
        });

        builder.Configuration.Sources.Clear();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, listenPort));

        builder.Services.AddHttpClient("Munus.Server", client =>
        {
            client.BaseAddress = munusServerUri;
            client.Timeout = TimeSpan.FromSeconds(30);
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            UseProxy = false,
            UseCookies = false,
            AllowAutoRedirect = false,
            AutomaticDecompression = DecompressionMethods.None,
        });

        builder.Services.AddHttpClient("Munus.DshHost", client =>
        {
            client.Timeout = TimeSpan.FromSeconds(120);
        }).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler
        {
            UseProxy = false,
            AllowAutoRedirect = false,
            AutomaticDecompression = DecompressionMethods.None,
        });

        builder.Services.AddSingleton<DshHostProcess>();

        var app = builder.Build();

        var dshHost = app.Services.GetRequiredService<DshHostProcess>();
        var lifetime = app.Services.GetRequiredService<IHostApplicationLifetime>();
        lifetime.ApplicationStarted.Register(() => dshHost.EnsureStarted());
        lifetime.ApplicationStopping.Register(() => dshHost.Dispose());
        updates.Map(app);
        lifetime.ApplicationStarted.Register(() => _ = Task.Run(() => updates.CheckAsync(automatic: true)));

        app.UseWebSockets();
        app.UseDefaultFiles();
        app.UseStaticFiles();

        app.MapGet("/api/health", CheckBackendHealthAsync);
        app.Map("/api/v1", ForwardMunusApiAsync);
        app.Map("/api/v1/{**path}", ForwardMunusApiAsync);

        app.Map("/_dsh/boot", ForwardDshBootAsync);
        app.Map("/plugins/{**path}", ForwardDshHttpAsync);
        app.Map("/api/remote.mux", ForwardDshWebSocketAsync);
        app.Map("/api/munus-conference", ForwardDshWebSocketAsync);
        app.Map("/api", ForwardDshHttpAsync);
        app.Map("/api/{**path}", ForwardDshHttpAsync);

        return app;
    }

    private static Uri ResolveTrustedServerUri()
    {
        var configured = Environment.GetEnvironmentVariable("MUNUS_SERVER_URL")?.Trim();
        if (string.IsNullOrEmpty(configured))
        {
            configured = Environment.GetEnvironmentVariable("Munus__ServerUrl")?.Trim();
        }
        if (string.IsNullOrEmpty(configured))
        {
            configured = DefaultMunusServerUrl;
        }

        if (!Uri.TryCreate(configured, UriKind.Absolute, out var parsed) ||
            (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps) ||
            !string.IsNullOrEmpty(parsed.UserInfo) ||
            !string.IsNullOrEmpty(parsed.Query) ||
            !string.IsNullOrEmpty(parsed.Fragment))
        {
            throw new InvalidOperationException($"Invalid configured Munus server URL: '{configured}'.");
        }

        var authority = parsed.GetLeftPart(UriPartial.Authority);
        return new Uri(authority);
    }

    private static int ResolveListenPort()
    {
        var configured = Environment.GetEnvironmentVariable("MUNUS_DESKTOP_WEB_PORT")?.Trim();
        if (string.IsNullOrEmpty(configured))
        {
            return 0;
        }

        if (!int.TryParse(configured, out var port) || port < 0 || port > 65535)
        {
            throw new InvalidOperationException($"Invalid MUNUS_DESKTOP_WEB_PORT: '{configured}'.");
        }

        return port;
    }

    private static async Task<IResult> CheckBackendHealthAsync(
        IHttpClientFactory clientFactory, CancellationToken cancellationToken)
    {
        try
        {
            using var client = clientFactory.CreateClient("Munus.Server");
            using var response = await client.GetAsync("/api/health", cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                return Results.StatusCode((int)response.StatusCode);
            }

            var content = await response.Content.ReadAsByteArrayAsync(cancellationToken);
            return Results.Bytes(content, "application/json");
        }
        catch (HttpRequestException)
        {
            return Results.StatusCode(StatusCodes.Status502BadGateway);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return Results.StatusCode(StatusCodes.Status504GatewayTimeout);
        }
    }

    private static async Task ForwardMunusApiAsync(
        HttpContext context, IHttpClientFactory clientFactory)
    {
        using var client = clientFactory.CreateClient("Munus.Server");
        var relativeTarget = $"{context.Request.Path.Value}{context.Request.QueryString.Value}";
        await ForwardHttpExchangeAsync(
            context,
            client,
            new Uri(relativeTarget, UriKind.Relative),
            stripHeaders: null,
            extraHeaders: null,
            forceNoStoreCache: false);
    }

    private static async Task ForwardDshBootAsync(
        HttpContext context, IHttpClientFactory clientFactory, DshHostProcess dshHost)
    {
        if (!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method))
        {
            context.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
            return;
        }

        DshHostEndpoint endpoint;
        try
        {
            endpoint = await dshHost.WaitUntilReadyAsync(context.RequestAborted);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !context.RequestAborted.IsCancellationRequested)
        {
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            context.Response.Headers.CacheControl = "no-store";
            await context.Response.WriteAsJsonAsync(new { error = ex.Message }, context.RequestAborted);
            return;
        }

        using var client = clientFactory.CreateClient("Munus.DshHost");
        var targetUri = new Uri(endpoint.Origin, "/_munus/boot-injections");
        await ForwardHttpExchangeAsync(
            context,
            client,
            targetUri,
            stripHeaders: DshStrippedRequestHeaders,
            extraHeaders: new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                [DshSecretHeader] = endpoint.Secret,
            },
            forceNoStoreCache: true);
    }

    private static async Task ForwardDshHttpAsync(
        HttpContext context, IHttpClientFactory clientFactory, DshHostProcess dshHost)
    {
        DshHostEndpoint endpoint;
        try
        {
            endpoint = await dshHost.WaitUntilReadyAsync(context.RequestAborted);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !context.RequestAborted.IsCancellationRequested)
        {
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            context.Response.Headers.CacheControl = "no-store";
            await context.Response.WriteAsJsonAsync(new { error = ex.Message }, context.RequestAborted);
            return;
        }

        using var client = clientFactory.CreateClient("Munus.DshHost");
        var relativeTarget = $"{context.Request.Path.Value}{context.Request.QueryString.Value}";
        var targetUri = new Uri(endpoint.Origin, relativeTarget);
        var isPluginPath = context.Request.Path.StartsWithSegments("/plugins");

        await ForwardHttpExchangeAsync(
            context,
            client,
            targetUri,
            stripHeaders: DshStrippedRequestHeaders,
            extraHeaders: new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
            {
                [DshSecretHeader] = endpoint.Secret,
            },
            forceNoStoreCache: isPluginPath);
    }

    private static async Task ForwardDshWebSocketAsync(
        HttpContext context, DshHostProcess dshHost)
    {
        if (context.Request.Path == "/api/munus-conference" &&
            context.Request.Headers.Origin != $"{context.Request.Scheme}://{context.Request.Host}")
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            return;
        }
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        DshHostEndpoint endpoint;
        try
        {
            endpoint = await dshHost.WaitUntilReadyAsync(context.RequestAborted);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !context.RequestAborted.IsCancellationRequested)
        {
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            await context.Response.WriteAsJsonAsync(new { error = ex.Message }, context.RequestAborted);
            return;
        }

        using var upstreamSocket = new ClientWebSocket();
        upstreamSocket.Options.Proxy = null;
        upstreamSocket.Options.SetRequestHeader(DshSecretHeader, endpoint.Secret);
        foreach (var protocol in context.WebSockets.WebSocketRequestedProtocols)
        {
            upstreamSocket.Options.AddSubProtocol(protocol);
        }

        var wsScheme = endpoint.Origin.Scheme == Uri.UriSchemeHttps ? "wss" : "ws";
        var targetBuilder = new UriBuilder(endpoint.Origin)
        {
            Scheme = wsScheme,
            Path = context.Request.Path.Value,
            Query = context.Request.QueryString.HasValue ? context.Request.QueryString.Value![1..] : string.Empty,
        };

        try
        {
            await upstreamSocket.ConnectAsync(targetBuilder.Uri, context.RequestAborted);
        }
        catch (WebSocketException)
        {
            context.Response.StatusCode = StatusCodes.Status502BadGateway;
            return;
        }
        catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
        {
            context.Response.StatusCode = StatusCodes.Status504GatewayTimeout;
            return;
        }

        using var clientSocket = await context.WebSockets.AcceptWebSocketAsync(upstreamSocket.SubProtocol);
        using var linkCts = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);

        var clientToUpstream = PumpWebSocketAsync(clientSocket, upstreamSocket, linkCts);
        var upstreamToClient = PumpWebSocketAsync(upstreamSocket, clientSocket, linkCts);
        await Task.WhenAll(clientToUpstream, upstreamToClient);
    }

    private static async Task PumpWebSocketAsync(
        WebSocket source, WebSocket destination, CancellationTokenSource linkCts)
    {
        var buffer = new byte[16 * 1024];
        try
        {
            while (!linkCts.IsCancellationRequested &&
                   source.State is WebSocketState.Open or WebSocketState.CloseReceived)
            {
                var result = await source.ReceiveAsync(buffer, linkCts.Token);
                if (result.MessageType == WebSocketMessageType.Close)
                {
                    if (destination.State is WebSocketState.Open or WebSocketState.CloseReceived)
                    {
                        await destination.CloseOutputAsync(
                            result.CloseStatus ?? WebSocketCloseStatus.NormalClosure,
                            result.CloseStatusDescription,
                            CancellationToken.None);
                    }
                    break;
                }

                await destination.SendAsync(
                    new ArraySegment<byte>(buffer, 0, result.Count),
                    result.MessageType,
                    result.EndOfMessage,
                    linkCts.Token);
            }
        }
        catch
        {
            linkCts.Cancel();
        }
    }

    private static async Task ForwardHttpExchangeAsync(
        HttpContext context,
        HttpClient client,
        Uri targetUri,
        HashSet<string>? stripHeaders,
        IReadOnlyDictionary<string, string>? extraHeaders,
        bool forceNoStoreCache)
    {
        using var upstreamRequest = new HttpRequestMessage(new HttpMethod(context.Request.Method), targetUri);
        var hasBody = context.Request.ContentLength is > 0 ||
                      context.Request.Headers.ContainsKey("Transfer-Encoding");
        var methodAllowsEmptyContent = HttpMethods.IsPost(context.Request.Method) ||
                                       HttpMethods.IsPut(context.Request.Method) ||
                                       HttpMethods.IsPatch(context.Request.Method);

        if (hasBody)
        {
            upstreamRequest.Content = new StreamContent(context.Request.Body);
        }
        else if (methodAllowsEmptyContent && context.Request.Headers.ContainsKey("Content-Type"))
        {
            upstreamRequest.Content = new ByteArrayContent([]);
        }

        foreach (var header in context.Request.Headers)
        {
            if (HopByHopHeaders.Contains(header.Key))
            {
                continue;
            }
            if (stripHeaders is not null && stripHeaders.Contains(header.Key))
            {
                continue;
            }
            if (ContentHeaderNames.Contains(header.Key))
            {
                upstreamRequest.Content?.Headers.TryAddWithoutValidation(header.Key, header.Value.ToArray());
                continue;
            }

            upstreamRequest.Headers.TryAddWithoutValidation(header.Key, header.Value.ToArray());
        }

        if (extraHeaders is not null)
        {
            foreach (var pair in extraHeaders)
            {
                upstreamRequest.Headers.Remove(pair.Key);
                upstreamRequest.Headers.TryAddWithoutValidation(pair.Key, pair.Value);
            }
        }

        HttpResponseMessage upstreamResponse;
        try
        {
            upstreamResponse = await client.SendAsync(
                upstreamRequest,
                HttpCompletionOption.ResponseHeadersRead,
                context.RequestAborted);
        }
        catch (HttpRequestException)
        {
            if (!context.Response.HasStarted)
            {
                context.Response.StatusCode = StatusCodes.Status502BadGateway;
            }
            return;
        }
        catch (OperationCanceledException) when (!context.RequestAborted.IsCancellationRequested)
        {
            if (!context.Response.HasStarted)
            {
                context.Response.StatusCode = StatusCodes.Status504GatewayTimeout;
            }
            return;
        }

        using (upstreamResponse)
        {
            var statusCode = (int)upstreamResponse.StatusCode;
            context.Response.StatusCode = statusCode;

            CopyResponseHeaders(context.Response, upstreamResponse.Headers, stripSetCookie: stripHeaders is not null);
            CopyResponseHeaders(context.Response, upstreamResponse.Content.Headers, stripSetCookie: stripHeaders is not null);

            if (forceNoStoreCache)
            {
                context.Response.Headers.CacheControl = "no-store";
            }

            var hasResponseBody = !HttpMethods.IsHead(context.Request.Method) &&
                                  statusCode is not (StatusCodes.Status204NoContent
                                      or StatusCodes.Status205ResetContent
                                      or StatusCodes.Status304NotModified);

            if (hasResponseBody)
            {
                await using var stream = await upstreamResponse.Content.ReadAsStreamAsync(context.RequestAborted);
                await stream.CopyToAsync(context.Response.Body, context.RequestAborted);
            }
        }
    }

    private static void CopyResponseHeaders(
        HttpResponse destination, HttpHeaders headers, bool stripSetCookie)
    {
        foreach (var header in headers)
        {
            if (HopByHopHeaders.Contains(header.Key))
            {
                continue;
            }
            if (stripSetCookie && header.Key.Equals("Set-Cookie", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }
            destination.Headers[header.Key] = header.Value.ToArray();
        }
    }
}
#endif
