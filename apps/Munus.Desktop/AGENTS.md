# Windows 桌面端发布

在仓库根目录安装前端依赖，再构建可分发的 Windows x64 版本。

```powershell
pnpm install --frozen-lockfile
dotnet publish apps/Munus.Desktop -c Release -r win-x64 --self-contained true
```

发布目录为 `apps/Munus.Desktop/bin/Release/net10.0/win-x64/publish/`。发布目标构建前端并写入 `wwwroot/`，将本机 DSH Host、Munus 配置和生产依赖放入 `dsh-host/`。分发整个发布目录。[项目发布目标](Munus.Desktop.csproj)

目标机需要 Node.js 26 和 WebView2。双击发布目录中的 `Munus.Desktop.exe` 即可进入本地工作台。Node 不在 PATH 中时，用 `MUNUS_NODE_PATH` 指定其可执行文件。开发模式见[桌面开发](../AGENTS.md)。
