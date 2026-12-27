# 桌面端和会议服务发布

[GitHub Actions](../../.github/workflows/release.yml) 在 Windows、macOS 和 Linux 原生构建。桌面安装包包含 Web 界面、.NET 宿主、DSH Host 和与 [.nvmrc](../../.nvmrc) 一致的 Node.js。Server 包包含 ASP.NET Core、SQLite 及会议模块，可单独部署。

| 系统 | 架构 | Desktop | Server |
| --- | --- | --- | --- |
| Windows | x64 | `.exe` 安装器，使用 WebView2 | `.zip` |
| macOS | Apple Silicon | `.pkg` 安装器 | `.tar.gz` |
| Linux | x64、arm64 | `.AppImage` | `.tar.gz` |

Linux 桌面端需要 GTK 3、WebKitGTK 4.1、libnotify 和 AppImage 的 FUSE 运行环境。给 AppImage 添加执行权限后即可打开。macOS 安装包的 Developer ID 签名与公证取决于构建环境中配置的 Apple 凭据。Linux Server 启动及升级见[服务部署](../../server/Munus.Server/AGENTS.md)。

## 正式发布

1. 在要发布的提交上打稳定版标签 `vX.Y.Z` 并推送标签。标签决定程序集、安装包、更新清单和 Release 的版本号。
2. 发布说明优先读取 [CHANGELOG.md](../../CHANGELOG.md) 的同版本标题，例如 `## 0.1.0 — 2026-12-10`，也可以直接使用「未发布」的条目。两处均为空时，由 GitHub 生成发布说明。
3. 工作流拉取每个通道的上一版完整包，生成全量包、可用的差分包和更新清单。所有目标完成打包与启动测试后，才会创建同一个 GitHub Release。

手动运行工作流，或推送到 `ci/release-preview/**` 临时分支，会使用「未发布」条目并生成仅供验证的 Actions 构件。

## 本地打包与更新验证

从仓库根目录安装锁定版本的 Node、pnpm、.NET 10 SDK 和 Python 3，再在目标平台运行。以 Windows x64 为例：

```powershell
pnpm install --filter desktop-web --frozen-lockfile
dotnet tool restore
python scripts/release.py all 0.1.0 --rid win-x64 --preview
python scripts/verify-release.py win-x64 0.1.0
```

`all` 会在桌面编译结束后并行执行 Velopack 打包和服务端构建。单独构建时可换成 `desktop`、`server` 或 `server` 加 `--fdd`。验证脚本分别解压两种服务端包并检查数据库和健康接口，还会用随包的 Node.js 启动 DSH Host，检查工作台插件和客户端脚本。

桌面发布用 `pnpm deploy --prod` 安装 DSH Host 依赖，再由[裁剪脚本](../../scripts/prune-dsh-host.mjs)清理发布目录。仅由 Vite 打包到前端的库放在 `apps/desktop-web/package.json` 的 `devDependencies` 中，避免把前端依赖和冲突版本带进 Host。升级 DSH 后可在构建日志中查看 `DSH node_modules` 的文件数。

可分发的构件位于 `artifacts/release/<版本>/<rid>/`。本地更新源位于 `artifacts/feeds/<rid>/`。安装第一版，将 `MUNUS_UPDATE_DIRECTORY` 设为这个目录的绝对路径并启动应用。再用更大的版本号执行相同打包命令，即可在侧栏「更多」中检查、下载、重启并验证更新。每个平台和架构使用独立的更新清单。

正式桌面端从本仓库的公开 Releases 检查稳定版，启动时最多每 24 小时自动检查一次。用户可随时手动检查。下载完成后可主动重启或留待下次启动应用。本地会话及会议服务数据存放在版本安装目录之外。开发环境和 DSH 工具见[桌面开发](../AGENTS.md)。
