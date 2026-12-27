using System.Diagnostics;
using System.Reflection;

internal sealed class DesktopDisplayManager : IDisposable
{
    private readonly Lock gate = new();
    private readonly List<Process> children = [];
    private Uri? displayOrigin;

    internal Uri DisplayOrigin => displayOrigin ?? throw new InvalidOperationException("Display origin has not been initialized.");

    internal void SetDisplayOrigin(Uri origin) => displayOrigin = origin;

    internal bool TryBuildDisplayUrl(string pluginId, string? relativePath, out Uri? url)
    {
        url = null;
        if (displayOrigin is null || string.IsNullOrWhiteSpace(pluginId)) return false;

        var raw = (relativePath ?? "").Trim();
        var queryOrHashIndex = raw.IndexOfAny(['?', '#']);
        var pathPart = queryOrHashIndex >= 0 ? raw[..queryOrHashIndex] : raw;
        var suffix = queryOrHashIndex >= 0 ? raw[queryOrHashIndex..] : "";

        if (pathPart.StartsWith('/') || pathPart.Contains('\\') || pathPart.Contains(':'))
            return false;
        if (pathPart.Length > 0 && pathPart.Split('/').Any(s => s is "." or ".."))
            return false;

        var fullRelative = $"/_munus/plugins/{pluginId}/display" +
            (pathPart.Length > 0 ? "/" + pathPart : "/") + suffix;
        url = new Uri(displayOrigin, fullRelative);
        return true;
    }

    internal Uri OpenWindow(string pluginId, string? relativePath, string? title)
    {
        if (!TryBuildDisplayUrl(pluginId, relativePath, out var url) || url is null)
            throw new ArgumentException("Invalid display URL.");

        var processPath = Environment.ProcessPath
            ?? throw new InvalidOperationException("Cannot determine desktop executable path.");

        var startInfo = new ProcessStartInfo
        {
            FileName = processPath,
            UseShellExecute = false,
        };

        var fileName = Path.GetFileNameWithoutExtension(processPath);
        if (string.Equals(fileName, "dotnet", StringComparison.OrdinalIgnoreCase))
        {
            var entryDll = Assembly.GetEntryAssembly()?.Location
                ?? throw new InvalidOperationException("Cannot determine desktop entry assembly.");
            startInfo.ArgumentList.Add(entryDll);
        }

        startInfo.ArgumentList.Add("--display");
        startInfo.ArgumentList.Add(url.AbsoluteUri);
        if (!string.IsNullOrWhiteSpace(title))
        {
            startInfo.ArgumentList.Add("--title");
            startInfo.ArgumentList.Add(title.Trim());
        }

        var child = Process.Start(startInfo)
            ?? throw new InvalidOperationException("Failed to start display window process.");

        lock (gate)
        {
            children.RemoveAll(p => p.HasExited);
            children.Add(child);
        }
        return url;
    }

    public void Dispose()
    {
        lock (gate)
        {
            foreach (var child in children)
            {
                try
                {
                    if (!child.HasExited) child.Kill(entireProcessTree: true);
                }
                catch { }
                finally
                {
                    child.Dispose();
                }
            }
            children.Clear();
        }
    }
}
