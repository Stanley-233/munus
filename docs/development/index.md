# 本地开发

准备 .NET 10 SDK、Node.js 26 和 pnpm 12.8.1。版本以仓库的 `global.json`、`.nvmrc` 和 `package.json` 为准。以下命令均在仓库根目录执行。

## 启动工作台

```bash
pnpm install --frozen-lockfile
pnpm --dir apps/desktop-web dev
```

另开终端运行 `dotnet run --project apps/Munus.Desktop`。Debug 桌面窗口连接本机 Vite 服务。仅使用本地助手时，无需启动会议后端。

## 调试会议接口

```bash
dotnet run --project server/Munus.Server
```

开发配置默认监听 `http://127.0.0.1:5073`。打开本机的 `/scalar` 可调试接口，`/openapi/v1.json` 提供原始规范。Vite 默认将会议请求转发到这个服务。

1. 请求 `GET /api/health` 检查服务状态。
2. 使用测试账号调用 `POST /api/v1/auth/login`，从响应中取得 `accessToken`。
3. 使用 `Authorization: Bearer <accessToken>` 请求 `GET /api/v1/auth/me`，确认当前身份。测试结束后调用 `POST /api/v1/auth/logout`。

[在线 API 参考](../api/)展示主分支构建时的接口定义，可能领先已发布版本。在线页面关闭了试发请求按钮，调试请使用本机开发实例。

## 验证会议流程

```bash
dotnet build server/Munus.Server
node --test tests/conference-workflow.test.mjs
```

## 维护文档

安装 Python 3.13 和已登录的 GitHub CLI 后，执行 `pnpm --dir docs dev` 预览，或执行 `pnpm --dir docs build` 生成静态站点。构建过程读取最新正式版的文件清单，使用临时数据库启动本地服务，导出 OpenAPI 与 Scalar 资源后关闭服务。

[仓库开发指南](https://github.com/Stanley-233/munus/blob/main/AGENTS.md) · [打包与发布](https://github.com/Stanley-233/munus/blob/main/apps/Munus.Desktop/AGENTS.md)
