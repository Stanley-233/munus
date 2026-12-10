# Munus 仓库开发指南

Munus 提供本地 DSH 助手和可选的联机会议工作台。本地会话可直接启动。登录后，会议操作使用当前账号在所选会议中的权限。产品用法见 [README](README.md)。

## 按任务查阅

| 任务 | 从这里开始 |
| --- | --- |
| 启动桌面开发环境，修改界面、Agent、Skills 或工具 | [桌面开发](apps/AGENTS.md) |
| 发布跨平台桌面端和会议服务、验证自动更新 | [打包与发布](apps/Munus.Desktop/AGENTS.md) |
| 修改后端 API、数据模型或运行会议集成测试 | [后端开发](server/AGENTS.md) |
| 部署会议服务、初始化实例管理员 | [服务启动与管理员配置](server/Munus.Server/AGENTS.md) |
| 修改共享权限契约 | [插件契约](core/Munus.Plugin.Abstractions/Permissions.cs) |

## 构建

各指南中的命令均从仓库根目录执行。使用 .NET 10 SDK、Node.js 26 和 pnpm 12.8.1。版本配置见 [global.json](global.json)、[.nvmrc](.nvmrc) 和 [package.json](package.json)。

```powershell
pnpm install --frozen-lockfile
dotnet build Munus.slnx -c Release
```

[Munus.slnx](Munus.slnx) 列出桌面宿主、服务端模块和 `core/` 下的内核及插件契约项目。
