# Munus

基于 DeepSeek Harness（DSH）的模拟联合国桌面工作台。启动后直接进入本地会话。选择存放会议文件的本地文件夹，即可让同一个 Munus 助手准备议题、整理立场文件和会议笔记。例如，问「这几版草案对资金来源的表述有什么不同？」时，助手可以调用内置的 `munus-resolution-search` Skill，列出相应文件、条款和引文。

模型通过 DSH 的模型设置配置。使用远程模型时，推理需要访问对应服务。需要断网使用 Agent 时，请选择已经在本机运行的兼容模型服务。

新会话使用 DSH 原生 Agent 选择器，默认配置为通用模联助手。侧栏底部可登录 Munus 账号。登录后，点击侧栏的会议名称可展开会议面板，切换工作区或按权限管理成员和邀请。在对话里输入 `@会议` 并选中当前会议，即可把会议名称和自己的角色加入草稿。退出登录后，会议入口和引用候选会隐藏。代表指令的待批列表与批改属于后续功能。

## 本地开发

需要 .NET 10 SDK、Node.js 26 LTS 和 pnpm 12.8.1。Windows 桌面宿主通过 Photino 使用 WebView2。

在仓库根目录安装依赖并构建。

```powershell
dotnet build Munus.slnx
pnpm install --frozen-lockfile
pnpm --dir apps/desktop-web build
```

日常本地开发在两个终端中分别启动前端和桌面窗口。

```powershell
pnpm --dir apps/desktop-web dev
dotnet run --project apps/Munus.Desktop
```

Photino 打开 Vite 的 `http://127.0.0.1:5173`。Vite 自动启动本机 DSH Host 并代理会话连接。Munus 随附的 Agent 配置和 Skills 位于 `apps/desktop-web/scripts`。

开发联机功能时，另行启动会议服务，再用工作台侧栏的账号入口登录。Vite 将 `/api/health` 和 `/api/v1` 转发到默认的 `http://127.0.0.1:5073`。

```powershell
dotnet run --project server/Munus.Server
```

会议服务健康检查可用 PowerShell 验证。

```powershell
Invoke-RestMethod http://127.0.0.1:5173/api/health
```

使用 Rider 的 `Munus.Server: http` 配置或上述命令启动后，可打开 [Scalar API 文档](http://127.0.0.1:5073/scalar) 和 [OpenAPI JSON](http://127.0.0.1:5073/openapi/v1.json)。两个文档入口仅在 `Development` 环境启用。

## 初始化实例管理员

服务启动时会创建 SQLite 文件并执行迁移。默认数据目录是当前用户的本地应用数据目录下的 `Munus/Server`。可通过 `Munus__DataDirectory` 指定独立目录。

首次启动时，在同一个 PowerShell 终端设置管理员用户名和密码。密码需要 1–256 个字符。

```powershell
$env:Munus__Bootstrap__Username = 'admin'
$env:Munus__Bootstrap__Password = Read-Host 'Munus 管理员密码' -MaskInput
dotnet run --project server/Munus.Server
```

数据库有实例管理员后，服务会跳过管理员初始化，此时可以从部署环境移除这两个变量。即使已经有人注册，只要还没有实例管理员，就可以用尚未注册的用户名初始化。实例管理员可以创建工作区并成为该工作区的所有者。

## 后端 API

所有下列路径都以 `/api/v1` 为前缀。任何人都可以独立注册账号。新账号初始没有工作区，登录后可凭邀请加入一个或多个工作区，各工作区独立校验成员资格和权限。注册和登录成功都返回 `accessToken`、`expiresAt` 和 `user`。后续请求使用 `Authorization: Bearer <accessToken>`。会话有效期为 12 小时，退出登录会撤销当前会话。可把返回的令牌填入 Scalar 的 Bearer 授权设置。

| 方法和路径 | 用途 |
| --- | --- |
| `POST /auth/register` | 提交 `username`、`password` 注册账号并获取会话。响应为 `201`。用户名已被占用时返回 `409` 和 `username_taken`。 |
| `POST /auth/login` | 提交 `username`、`password`，获取会话。 |
| `GET /auth/me`、`POST /auth/logout` | 查看账号、退出当前会话。 |
| `GET /workspaces`、`POST /workspaces` | 列出已加入的工作区，或由实例管理员提交 `name` 创建。 |
| `GET /workspaces/{id}`、`GET /workspaces/{id}/access` | 查看当前工作区和自己的角色、权限。 |
| `GET /workspaces/{id}/members` | 所有者或权限管理员查看成员。 |
| `PUT /workspaces/{id}/permission-administrators/{userId}` | 所有者提交 `enabled` 任免权限管理员。 |
| `GET /workspaces/{id}/permissions` | 读取权限目录和推荐权限组合。 |
| `GET /workspaces/{id}/groups`、`POST /workspaces/{id}/groups` | 列出组，或提交 `name`、`permissionKeys` 创建组。 |
| `PUT /workspaces/{id}/groups/{groupId}`、`DELETE /workspaces/{id}/groups/{groupId}` | 更新完整权限列表，或删除组。 |
| `PUT /workspaces/{id}/groups/{groupId}/members/{userId}`、`DELETE /workspaces/{id}/groups/{groupId}/members/{userId}` | 调整成员的组归属。 |
| `GET /workspaces/{id}/invitations`、`POST /workspaces/{id}/invitations` | 查看邀请，或提交可选的 `expiresInHours`、`groupIds` 创建邀请。 |
| `DELETE /workspaces/{id}/invitations/{invitationId}` | 撤销邀请。 |
| `POST /invitations/accept` | 已登录用户提交 `token` 加入工作区。 |
| `POST /invitations/register` | 兼容既有客户端的合并入口，凭邀请注册并加入工作区。 |

邀请默认有效 24 小时，创建响应会返回一次性 `token`。只有工作区所有者和权限管理员能预选用户组。拥有 `workspace.invitations.manage` 的其他成员可以创建普通邀请。服务端在核销时重新检查邀请人授权和预选组，重复使用、过期或无法核销的邀请返回 `410`，已在该工作区的用户接受有效邀请返回 `409`。

业务模块可在启动时向 DI 注册 `PermissionDefinition` 和 `PermissionBundle`。工作区路由组统一校验成员资格，业务端点可通过 `RequireWorkspacePermission(key)` 声明所需权限。管理端采用权限组合时，将选中的权限键作为 `permissionKeys` 提交。已有用户组的授权以保存的权限键为准。

## 发布 Windows 桌面端

在仓库根目录安装前端依赖，再发布桌面项目。

```powershell
pnpm install --frozen-lockfile
dotnet publish apps/Munus.Desktop -c Release -r win-x64 --self-contained true
```

发布目录中的 `wwwroot` 包含前端，`dsh-host` 包含本机 DSH Host、生产依赖和 Munus 配置。运行机器需要 Node.js 26 和 WebView2，可用 `MUNUS_NODE_PATH` 指定 Node 可执行文件。从 `apps/Munus.Desktop/bin/Release/net10.0/win-x64/publish` 启动 `Munus.Desktop.exe` 即可进入本地工作台。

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
| `server/Munus.Persistence` | SQLite 平台库、约束和迁移 |

桌面端通过 HTTP 与后端通信。身份、工作区和授权随服务端构建与发布。将来可选装的模联业务插件放在 `plugins/`。
