internal static class AdminPage
{
    public static void MapAdminPage(this WebApplication app)
    {
        Map("/admin", "index.html", "text/html; charset=utf-8");
        Map("/admin/admin.css", "admin.css", "text/css; charset=utf-8");
        Map("/admin/admin.js", "admin.js", "text/javascript; charset=utf-8");
        Map("/admin/brand.svg", "brand.svg", "image/svg+xml");
        Map("/admin/brand-dark.svg", "brand-dark.svg", "image/svg+xml");

        void Map(string route, string name, string type)
        {
            app.MapGet(route, (HttpContext http) =>
            {
                var headers = http.Response.Headers;
                headers.CacheControl = "no-store";
                headers.XContentTypeOptions = "nosniff";
                headers.ContentSecurityPolicy = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'";
                return TypedResults.Stream(typeof(AdminPage).Assembly.GetManifestResourceStream("Admin." + name)!, type);
            }).ExcludeFromDescription();
        }
    }
}
