# 后端开发

`Munus.Server` 负责组装 ASP.NET Core 服务、注册权限及挂载路由。工作区和会议是并列模块，共用授权与 SQLite 持久化。所有业务 API 使用 `/api/v1` 前缀。

| 任务 | 入口 |
| --- | --- |
| 启动服务、配置数据库和实例管理员、查看 OpenAPI | [服务宿主](Munus.Server/AGENTS.md) |
| 目录插件清单、依赖、服务注册与路由 | [插件开发](../docs/development/plugins.md)、[加载器](Munus.Server/PluginLoader.cs) |
| 创建会议、管理席位、邀请、用户组、调动成员 | [工作区 API 与权限](Munus.Workspaces/AGENTS.md) |
| 会议报名插件、公开收表、附件和录取入会 | [会议报名](../plugins/registration/README.md) |
| 回合编排、现场推进、回合指令规则 | [回合 API](Munus.Round/AGENTS.md) |
| 指令、模板、消息、标签、审计查询 | [会议 API](Munus.Conference/AGENTS.md) |
| 会议模拟时间、公元前日期、流速和锚点 | [时间轴 API](Munus.Time/AGENTS.md) |
| 平台数据库、实体和 EF Core 迁移 | [Munus.Persistence](Munus.Persistence/) |
| 成员资格、权限检查和写入事务 | [WorkspaceAuthorization](Munus.Authorization/WorkspaceAuthorization.cs) |

## 账号与会话

账号可独立注册，然后创建会议或凭邀请加入会议。注册和登录返回 `accessToken`、`expiresAt` 和 `user`。受保护的请求带 `Authorization: Bearer <accessToken>`，同一令牌可以在 Scalar 里使用。会话有效期为 30 天，恢复时自动滑动续期。[认证端点](Munus.Identity/IdentityModule.cs)

| 方法和路径（相对于 `/api/v1`） | 行为 |
| --- | --- |
| `POST /auth/register` | 提交 `username`、`password`。成功返回 201，重名返回 409 和 `username_taken`。 |
| `POST /auth/login` | 用户名和密码验证成功后签发会话。批量注册的账号首次登录返回 409 和 `password_change_required`，再次提交原凭据及 `newPassword` 更换密码后签发会话。 |
| `GET /auth/me`、`POST /auth/logout` | 查看当前账号，或撤销当前会话。 |
| `POST /auth/resume` | 桌面端重启或刷新时用会话绑定和 HttpOnly 凭据恢复仍有效的会话，并自动滑动续期 30 天。客户端随后重读所选会议的权限。 |

## 集成测试

安装前端依赖后，在仓库根目录执行以下命令。测试会启动独立的会议服务和 DSH Host，使用临时 SQLite 数据库验证权限、指令修订、消息筛选、审计和 Agent 工具调用。

```powershell
dotnet build server/Munus.Server
node --test tests/plugins.test.mjs
node --test tests/attachments.test.mjs
node --test tests/message-templates.test.mjs
node --test tests/conference-workflow.test.mjs tests/registration.test.mjs tests/delegate-sheet.test.mjs
```

测试默认加载 Debug 服务端。要测试 Release 构建，可将 `MUNUS_TEST_SERVER_DLL` 指向对应的 `Munus.Server.dll`。[测试入口](../tests/conference-workflow.test.mjs)
