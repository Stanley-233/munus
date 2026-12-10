# Munus

基于 DeepSeek Harness（DSH）的模拟联合国桌面工作台。启动后直接进入本地会话。选择存放会议文件的文件夹，即可让 Munus 助手比较本地草案、整理立场文件和会议笔记。要查公开资料，可以直接问「联大通过《2030 年可持续发展议程》时，对应的决议和草案文号是什么？请附官方链接。」内置的 `munus-resolution-search` Skill 会指导助手在线核对联合国数字图书馆等官方来源，也可在输入框键入 `/munus-resolution-search` 手动调用。

模型通过 DSH 的模型设置配置。使用远程模型时，推理需要访问对应服务。需要断网使用 Agent 时，请选择已经在本机运行的兼容模型服务。

新会话使用 DSH 原生 Agent 选择器，默认配置为通用模联助手。侧栏底部可登录 Munus 账号。登录后，点击侧栏的会议名称可展开会议面板，切换工作区或按权限管理成员和邀请。在对话里输入 `@会议` 并选中当前会议，即可把会议名称和自己的角色加入草稿。

登录并选中会议后，可以直接在对话里问「本会期还有多少条关于预算的指令待批？」。Munus 会议插件提供 `list_instruction`、`get_instruction`、`submit_instruction` 和 `resubmit_instruction`，具备批改权限的成员还可使用 `review_instruction`。代表可以看正式反馈和重提，主席团可以写内部备注。切换会议或账号会结束原会议的工具连接，退出登录后继续使用本地助手和资料检索 Skill。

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

### 会议、指令和消息

一场会议对应一个工作区。代表的席位就是其会议成员记录，权限管理员可通过 `PUT /members/{userId}/seat` 设置 `representation` 和 `roleName`。这两个显示字段独立于权限组。以下路径均相对于 `/api/v1/workspaces/{workspaceId}`。

| 路径 | 用法 |
| --- | --- |
| `GET /rounds`、`POST /rounds` | 会期按序号排列，最后一条是当前会期。开始第一会期提交 `{}`，推进时提交 `previousRoundId`，可选填 `name`。 |
| `POST /instructions` | 成员提交 `title`、`content`，可选填 `type`、`roundId`。首个正文修订号为 1。 |
| `GET /instructions`、`GET /instructions/{id}` | 列表支持 `status`、`roundId` 筛选，刚提交和重提的指令均为 `submitted`。代表可查看自己的指令和正式反馈，拥有批改权限的成员可查看全会指令和内部备注。详情含按序排列的 `revisions` 和 `reviews`。 |
| `GET /instructions/search` | 按 `query` 搜索标题和当前正文。支持重复的 `statuses`、`submitterId`、`round`（`current`、`none` 或会期 ID）。默认返回最近 10 条摘要，`limit` 为 1–30；沿用筛选条件并传入 `cursor=上一页的 nextCursor` 翻页。`mode=count` 只返回 `total`。 |
| `POST /instructions/{id}/reviews` | 提交 `expectedVersion` 和批改内容。`decision` 可取 `inProgress`、`returned`、`approved`、`rejected`、`feedbacked`（已反馈）。退回、驳回或标为已反馈时须填写 `feedback`。`internalNote` 仅有批改权限的成员可见，也可以单独提交而保持原状态。 |
| `POST /instructions/{id}/revisions` | 退回后，原提交人提交 `expectedVersion` 和完整的新正文（`title`、`content`、可选的 `type`）。沿用指令编号和原会期，正文修订号递增，状态回到待批。 |
| `POST /messages` | 提交 `title`、`content`、可选的 `roundId`。全会公告指定 `audience: "conference"`，定向消息指定 `audience: "recipients"` 和 `recipients: [{userId, readableAt?}]`。省略某人的可见时间即刻投递。 |
| `GET /messages`、`GET /messages/{id}`、`DELETE /messages/{id}` | 按当前账号和投递时间读取消息，发送人可查看投递名单并撤回自己发布的消息。撤回后从收件人的列表和详情一起移除。 |
| `GET /audit` | 查询本会审计，支持 `actorId`、`targetType`、`targetId`，按 ID 倒序返回。使用 `beforeId` 向前翻页，`limit` 取 1–200。 |

申请批改时，`expectedVersion` 取自指令详情的 `version`。每次批改、内部备注或重提都会更新它。旧版本写入返回 HTTP 409，应重新读取详情。批改里的 `revisionNumber` 始终指向当时审阅的正文。指令和消息省略 `roundId` 时都归整场会议，会期推进保留原归属。会议业务时间字段使用 UTC Unix 毫秒。

把需要履行主席职责的成员加入拥有 `conference.chair` 推荐权限组合的组，即可推进会期、批改指令和发布消息。审计查看权限 `conference.audit.read` 可另行分配。业务变更与审计事件同事务落库。审计保存认证账号、动作、目标及关联记录 ID。可通过 `X-Munus-Client` 声明调用来源为 `ui` 或 `agent`，默认值为 `api`，该标签仅用于展示。

运行以下命令可用临时 SQLite 数据库验证会议流程、分页和审计。集成测试还会启动隔离的 DSH Host，用脚本化模型响应验证实际工具调用、席位权限和会议切换。

```powershell
dotnet build server/Munus.Server
node --test tests/conference-workflow.test.mjs
```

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
