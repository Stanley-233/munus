using Photino.NET;
using Velopack;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        VelopackApp.Build().Run();

#if DEBUG
        RunWindow("http://127.0.0.1:5173");
#else
        var updates = new DesktopUpdates();
        using var webHost = DesktopWebHost.Create(updates);
        webHost.StartAsync().GetAwaiter().GetResult();
        try
        {
            RunWindow(webHost.Urls.Single(), window => updates.CloseWindow = window.Close);
        }
        finally
        {
            webHost.StopAsync().GetAwaiter().GetResult();
        }
#endif
    }

    private static void RunWindow(string url, Action<PhotinoWindow>? configure = null)
    {
        var window = new PhotinoWindow().SetTitle("Munus");
        if (!OperatingSystem.IsMacOS())
            window.SetIconFile(Path.Combine(AppContext.BaseDirectory, OperatingSystem.IsWindows() ? "munus.ico" : "munus.png"));
        configure?.Invoke(window);
        window.Load(url);
        window.WaitForClose();
    }
}
