using System.Diagnostics;
using System.Reflection;
using Microsoft.AspNetCore.Http;
using Photino.NET;
using Velopack;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        if (TryParseDisplayMode(args, out var displayUrl, out var displayTitle))
        {
            RunWindow(displayUrl!, displayTitle ?? "Munus 投屏", window =>
            {
                // WinToast otherwise registers a Start menu shortcut for each display title.
                if (OperatingSystem.IsWindows()) window.SetNotificationsEnabled(false);
                window.SetMaximized(true);
            });
            return;
        }

        if (args.Contains("--headless-host", StringComparer.Ordinal))
        {
            RunHeadlessHost();
            return;
        }

        VelopackApp.Build().Run();

#if DEBUG
        var host = DesktopPluginHost.StartDebugHostAsync().GetAwaiter().GetResult();
        Console.WriteLine(DesktopPluginHost.FormatReadyMessage(host));
        var shouldRelaunch = false;
        try
        {
            RunWindow("http://127.0.0.1:5173", "Munus", window =>
            {
                host.RestartWindow = () =>
                {
                    shouldRelaunch = true;
                    window.Close();
                };
            });
        }
        finally
        {
            host.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
        if (shouldRelaunch) RelaunchSelf();
#else
        var updates = new DesktopUpdates();
        var host = DesktopWebHost.StartAsync(updates).GetAwaiter().GetResult();
        var shouldRelaunch = false;
        try
        {
            RunWindow(host.MainOrigin.AbsoluteUri, "Munus", window =>
            {
                updates.CloseWindow = window.Close;
                host.RestartWindow = () =>
                {
                    shouldRelaunch = true;
                    window.Close();
                };
            });
        }
        finally
        {
            host.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
        if (shouldRelaunch) RelaunchSelf();
#endif
    }

    private static void RelaunchSelf()
    {
        var appImage = OperatingSystem.IsLinux() ? Environment.GetEnvironmentVariable("APPIMAGE")?.Trim() : null;
        var launchPath = !string.IsNullOrEmpty(appImage) && File.Exists(appImage)
            ? appImage
            : Environment.ProcessPath;
        if (string.IsNullOrEmpty(launchPath)) return;

        var info = new ProcessStartInfo { FileName = launchPath, UseShellExecute = false };
        info.Environment["MUNUS_WAIT_PID"] = Environment.ProcessId.ToString();
        if (string.Equals(Path.GetFileNameWithoutExtension(launchPath), "dotnet", StringComparison.OrdinalIgnoreCase) &&
            Assembly.GetEntryAssembly()?.Location is { } entryDll)
        {
            info.ArgumentList.Add(entryDll);
        }
        Process.Start(info);
    }

    private static void RunHeadlessHost()
    {
        RunningDesktopHost host;
#if DEBUG
        host = DesktopPluginHost.StartDebugHostAsync().GetAwaiter().GetResult();
#else
        var updates = new DesktopUpdates();
        host = DesktopWebHost.StartAsync(updates).GetAwaiter().GetResult();
#endif
        using var shutdown = new ManualResetEventSlim(false);
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            shutdown.Set();
        };
        if (string.Equals(Environment.GetEnvironmentVariable("MUNUS_EXIT_ON_STDIN_CLOSE"), "1", StringComparison.Ordinal))
        {
            _ = Task.Run(() =>
            {
                try
                {
                    while (Console.In.ReadLine() is not null) { }
                }
                catch { }
                shutdown.Set();
            });
        }

        try
        {
            Console.WriteLine(DesktopPluginHost.FormatReadyMessage(host));
            Console.Out.Flush();
            shutdown.Wait();
        }
        finally
        {
            host.DisposeAsync().AsTask().GetAwaiter().GetResult();
        }
    }

    private static bool TryParseDisplayMode(string[] args, out string? url, out string? title)
    {
        url = null;
        title = null;
        for (var i = 0; i < args.Length; i++)
        {
            if (args[i] == "--display" && i + 1 < args.Length)
            {
                url = args[++i];
            }
            else if (args[i] == "--title" && i + 1 < args.Length)
            {
                title = args[++i];
            }
        }
        if (url is null) return false;
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttp ||
            !uri.IsLoopback ||
            !DesktopPluginHost.IsDisplayPath(new PathString(uri.AbsolutePath)))
        {
            throw new InvalidOperationException("Display window URL must be a loopback Munus plugin display endpoint.");
        }
        return true;
    }

    private static void RunWindow(string url, string title, Action<PhotinoWindow>? configure = null)
    {
        var window = new PhotinoWindow().SetTitle(title);
        if (!OperatingSystem.IsMacOS())
            window.SetIconFile(Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "munus.ico" : "munus.png"));
        configure?.Invoke(window);
        window.Load(url);
        window.WaitForClose();
    }
}
