# 调试会议接口

在仓库根目录启动开发服务。

```bash
dotnet run --project server/Munus.Server
```

开发配置默认监听 `http://127.0.0.1:5073`。打开本机的 `/scalar` 可调试接口，`/openapi/v1.json` 提供原始规范。Vite 默认将会议请求转发到这个服务。

1. 请求 `GET /api/health` 检查服务状态。
2. 使用测试账号调用 `POST /api/v1/auth/login`，从响应中取得 `accessToken`。
3. 使用 `Authorization: Bearer <accessToken>` 请求 `GET /api/v1/auth/me`，确认当前身份。测试结束后调用 `POST /api/v1/auth/logout`。

[在线 API 参考](../api/)展示主分支构建时的接口定义，可能领先已发布版本。在线页面关闭了试发请求按钮，调试请使用本机开发实例。
