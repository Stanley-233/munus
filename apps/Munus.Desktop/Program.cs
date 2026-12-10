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
        using var webHost = DesktopWebHost.Create();
        webHost.StartAsync().GetAwaiter().GetResult();
        try
        {
            RunWindow(webHost.Urls.Single());
        }
        finally
        {
            webHost.StopAsync().GetAwaiter().GetResult();
        }
#endif
    }

    private static void RunWindow(string url)
    {
        var window = new PhotinoWindow()
            .SetTitle("Munus")
            .SetIconFile(Path.Combine(AppContext.BaseDirectory, "munus.ico"))
            .Load(url);

        window.WaitForClose();
    }
}
