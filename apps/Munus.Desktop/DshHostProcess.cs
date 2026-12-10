#if !DEBUG
using System.Diagnostics;
using System.Text.Json;

internal sealed record DshHostEndpoint(Uri Origin, string Secret);

internal sealed class DshHostProcess : IDisposable
{
    private const string ReadyPrefix = "MUNUS_DSH_HOST_READY:";

    private readonly object _gate = new();
    private readonly List<string> _stderrLines = [];
    private Process? _process;
    private TaskCompletionSource<DshHostEndpoint>? _readyTcs;
    private bool _disposed;

    internal void EnsureStarted()
    {
        lock (_gate)
        {
            if (_disposed || _readyTcs is not null)
            {
                return;
            }

            _readyTcs = new TaskCompletionSource<DshHostEndpoint>(TaskCreationOptions.RunContinuationsAsynchronously);

            var externalUrl = Environment.GetEnvironmentVariable("MUNUS_DSH_HOST_URL")?.Trim();
            if (!string.IsNullOrEmpty(externalUrl))
            {
                if (!TryValidateLoopbackOrigin(externalUrl, out var externalOrigin))
                {
                    _readyTcs.TrySetException(new InvalidOperationException("MUNUS_DSH_HOST_URL must be a valid http(s) URL."));
                    return;
                }

                var secret = Environment.GetEnvironmentVariable("MUNUS_DSH_HOST_SECRET") ?? string.Empty;
                _readyTcs.TrySetResult(new DshHostEndpoint(externalOrigin!, secret));
                return;
            }

            var scriptPath = ResolveBridgeScriptPath();
            if (scriptPath is null)
            {
                _readyTcs.TrySetException(new FileNotFoundException(
                    "Unable to locate apps/desktop-web/scripts/dsh-host-bridge.mjs. Set MUNUS_DSH_HOST_SCRIPT if running outside the repository."));
                return;
            }

            StartBridgeProcess(scriptPath, _readyTcs);
        }
    }

    internal async Task<DshHostEndpoint> WaitUntilReadyAsync(CancellationToken cancellationToken)
    {
        EnsureStarted();
        var tcs = _readyTcs ?? throw new ObjectDisposedException(nameof(DshHostProcess));
        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutCts.CancelAfter(TimeSpan.FromSeconds(45));
        try
        {
            return await tcs.Task.WaitAsync(timeoutCts.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new TimeoutException($"Timed out waiting for DSH host startup.{FormatDiagnostics()}");
        }
    }

    public void Dispose()
    {
        Process? processToStop;
        lock (_gate)
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            processToStop = _process;
            _process = null;
            _readyTcs?.TrySetException(new ObjectDisposedException(nameof(DshHostProcess)));
        }

        if (processToStop is null)
        {
            return;
        }

        try
        {
            if (!processToStop.HasExited)
            {
                try
                {
                    processToStop.StandardInput.Close();
                }
                catch
                {
                    // Ignore closed pipe during teardown.
                }

                if (!processToStop.WaitForExit(1500))
                {
                    processToStop.Kill(entireProcessTree: true);
                    processToStop.WaitForExit(2000);
                }
            }
        }
        catch
        {
            // Best-effort process cleanup on desktop exit.
        }
        finally
        {
            processToStop.Dispose();
        }
    }

    private void StartBridgeProcess(string scriptPath, TaskCompletionSource<DshHostEndpoint> tcs)
    {
        var nodeExecutable = Environment.GetEnvironmentVariable("MUNUS_NODE_PATH")?.Trim();
        if (string.IsNullOrEmpty(nodeExecutable))
        {
            var bundled = Path.Combine(AppContext.BaseDirectory, "runtime", OperatingSystem.IsWindows() ? "node.exe" : "node");
            nodeExecutable = File.Exists(bundled) ? bundled : "node";
        }

        var workingDirectory = Path.GetDirectoryName(Path.GetDirectoryName(scriptPath)) ?? AppContext.BaseDirectory;
        var startInfo = new ProcessStartInfo
        {
            FileName = nodeExecutable,
            WorkingDirectory = workingDirectory,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        startInfo.ArgumentList.Add(scriptPath);
        startInfo.Environment["MUNUS_EXIT_ON_STDIN_CLOSE"] = "1";
        if (Path.IsPathFullyQualified(nodeExecutable))
        {
            var nodeDirectory = Path.GetDirectoryName(nodeExecutable);
            startInfo.Environment["PATH"] = nodeDirectory + Path.PathSeparator + Environment.GetEnvironmentVariable("PATH");
        }

        var process = new Process
        {
            StartInfo = startInfo,
            EnableRaisingEvents = true,
        };

        process.OutputDataReceived += (_, args) => HandleStdoutLine(args.Data, tcs);
        process.ErrorDataReceived += (_, args) => HandleStderrLine(args.Data);
        process.Exited += (_, _) => HandleProcessExit(process, tcs);

        try
        {
            if (!process.Start())
            {
                tcs.TrySetException(new InvalidOperationException("Failed to start Node process for DSH host."));
                process.Dispose();
                return;
            }

            _process = process;
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
        }
        catch (Exception ex)
        {
            tcs.TrySetException(new InvalidOperationException($"Failed to launch DSH host via '{nodeExecutable}': {ex.Message}", ex));
            process.Dispose();
        }
    }

    private void HandleStdoutLine(string? line, TaskCompletionSource<DshHostEndpoint> tcs)
    {
        if (string.IsNullOrEmpty(line) || !line.StartsWith(ReadyPrefix, StringComparison.Ordinal))
        {
            return;
        }

        try
        {
            using var doc = JsonDocument.Parse(line.AsMemory(ReadyPrefix.Length));
            var root = doc.RootElement;
            var originText = root.GetProperty("origin").GetString();
            var secret = root.GetProperty("secret").GetString();
            if (!TryValidateLoopbackOrigin(originText, out var origin) || string.IsNullOrEmpty(secret))
            {
                tcs.TrySetException(new InvalidOperationException("DSH host emitted an invalid readiness payload."));
                return;
            }

            tcs.TrySetResult(new DshHostEndpoint(origin!, secret));
        }
        catch (Exception ex)
        {
            tcs.TrySetException(new InvalidOperationException("Unable to parse DSH host readiness output.", ex));
        }
    }

    private void HandleStderrLine(string? line)
    {
        if (string.IsNullOrWhiteSpace(line))
        {
            return;
        }

        lock (_gate)
        {
            _stderrLines.Add(line);
            if (_stderrLines.Count > 20)
            {
                _stderrLines.RemoveAt(0);
            }
        }
    }

    private void HandleProcessExit(Process process, TaskCompletionSource<DshHostEndpoint> tcs)
    {
        int exitCode;
        try
        {
            exitCode = process.ExitCode;
        }
        catch
        {
            exitCode = -1;
        }

        lock (_gate)
        {
            if (ReferenceEquals(_process, process))
            {
                _process = null;
                if (!_disposed && tcs.Task.IsCompletedSuccessfully)
                {
                    _readyTcs = null;
                }
            }
        }

        tcs.TrySetException(new InvalidOperationException(
            $"DSH host exited unexpectedly with code {exitCode}.{FormatDiagnostics()}"));
    }

    private string FormatDiagnostics()
    {
        lock (_gate)
        {
            return _stderrLines.Count == 0
                ? string.Empty
                : $" Last stderr: {string.Join(" | ", _stderrLines)}";
        }
    }

    private static bool TryValidateLoopbackOrigin(string? raw, out Uri? uri)
    {
        uri = null;
        if (!Uri.TryCreate(raw, UriKind.Absolute, out var parsed))
        {
            return false;
        }

        if ((parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps) ||
            !string.IsNullOrEmpty(parsed.UserInfo) ||
            !string.IsNullOrEmpty(parsed.Query) ||
            !string.IsNullOrEmpty(parsed.Fragment))
        {
            return false;
        }

        uri = new Uri(parsed.GetLeftPart(UriPartial.Authority));
        return true;
    }

    private static string? ResolveBridgeScriptPath()
    {
        var configured = Environment.GetEnvironmentVariable("MUNUS_DSH_HOST_SCRIPT")?.Trim();
        if (!string.IsNullOrEmpty(configured))
        {
            var full = Path.GetFullPath(configured);
            return File.Exists(full) ? full : null;
        }

        var packaged = Path.Combine(AppContext.BaseDirectory, "dsh-host", "scripts", "dsh-host-bridge.mjs");
        if (File.Exists(packaged)) return packaged;

        foreach (var startDir in new[] { AppContext.BaseDirectory, Directory.GetCurrentDirectory() })
        {
            var found = SearchUpwards(startDir, Path.Combine("apps", "desktop-web", "scripts", "dsh-host-bridge.mjs"));
            if (found is not null)
            {
                return found;
            }
        }

        return null;
    }

    private static string? SearchUpwards(string startDirectory, string relativePath)
    {
        var current = new DirectoryInfo(Path.GetFullPath(startDirectory));
        while (current is not null)
        {
            var candidate = Path.Combine(current.FullName, relativePath);
            if (File.Exists(candidate))
            {
                return candidate;
            }
            current = current.Parent;
        }
        return null;
    }
}
#endif
