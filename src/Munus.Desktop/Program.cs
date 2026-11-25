using Photino.NET;
using Velopack;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        VelopackApp.Build().Run();

        var window = new PhotinoWindow()
            .SetTitle("Munus")
            .Load("http://127.0.0.1:5173");

        window.WaitForClose();
    }
}
