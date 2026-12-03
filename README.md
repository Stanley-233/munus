# Munus

面向模拟联合国的 AI 原生桌面工作台。

## 本地开发

需要 .NET 10 SDK、Node.js 24 LTS 和 pnpm 12.8.1。Windows 桌面宿主通过 Photino 使用 WebView2。

在仓库根目录安装依赖并构建。

```powershell
dotnet build Munus.slnx
pnpm install --frozen-lockfile
pnpm --dir apps/desktop-web build
```

在三个终端中各运行一条命令。

```powershell
dotnet run --project server/Munus.Server
pnpm --dir apps/desktop-web dev
dotnet run --project apps/Munus.Desktop
```

Photino 打开 Vite 的 `http://127.0.0.1:5173`，React 改动通过 Vite HMR 更新。Vite 将 `/api` 代理到 ASP.NET 的 `http://127.0.0.1:5073`。打开桌面窗口后，「服务已连接」表示健康检查通过，也可用 PowerShell 验证。

```powershell
Invoke-RestMethod http://127.0.0.1:5173/api/health
```

使用 Rider 的 `Munus.Server: http` 配置或上述命令启动后，可打开 [Scalar API 文档](http://127.0.0.1:5073/scalar) 和 [OpenAPI JSON](http://127.0.0.1:5073/openapi/v1.json)。两个文档入口仅在 `Development` 环境启用。

## 发布 Windows 桌面端

在仓库根目录安装前端依赖，再发布桌面项目。

```powershell
pnpm install --frozen-lockfile
dotnet publish apps/Munus.Desktop -c Release -r win-x64 --self-contained true
```

发布命令会运行 Vite 构建，并把前端放入发布目录的 `wwwroot`。从 `apps/Munus.Desktop/bin/Release/net10.0/win-x64/publish` 启动 `Munus.Desktop.exe`。Release 在本机随机端口提供静态页面。启动 `Munus.Server` 后，页面会通过 `5073` 端口检查后端连接。Debug 开发时继续使用 Vite HMR。

## 工程结构

| 路径 | 职责 |
| --- | --- |
| `apps/desktop-web` | React、TypeScript 和 Vite |
| `apps/Munus.Desktop` | Photino 窗口和 Velopack 启动入口 |
| `core/Munus.Kernel` | 插件注册、生命周期和操作分发 |
| `core/Munus.Plugin.Abstractions` | 宿主与插件共享的注册契约 |
| `server/Munus.Server` | ASP.NET 宿主和服务装配 |
| `server/Munus.Identity` | 实例账号、登录和会话 |
| `server/Munus.Workspaces` | 工作区、所有者、成员和邀请 |
| `server/Munus.Authorization` | 权限管理员、用户组、权限目录和推荐权限包 |

桌面端通过 HTTP 与后端通信。当前仓库提供开发宿主、健康检查和三个服务端平台模块的工程骨架。身份、工作区和授权随服务端构建与发布。将来可选装的模联业务插件放在 `plugins/`。
