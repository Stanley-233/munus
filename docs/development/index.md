# 运行开发环境

准备 .NET 10 SDK、Node.js 26 和 pnpm 12.8.1。版本以仓库的 `global.json`、`.nvmrc` 和 `package.json` 为准。以下命令均在仓库根目录执行。

## 启动工作台

```bash
pnpm install --frozen-lockfile
pnpm --dir apps/desktop-web dev
```

另开终端运行 `dotnet run --project apps/Munus.Desktop`。Debug 桌面窗口连接本机 Vite 服务。仅使用本地助手时，无需启动会议后端。

需要测试多人会议时，请另行[启动会议服务](./debug)。

## 验证会议流程

```bash
dotnet build server/Munus.Server
node --test tests/conference-workflow.test.mjs
```
