# Munus

基于 DeepSeek Harness（DSH）的模拟联合国桌面工作台。启动后直接进入本地会话。选择存放会议文件的文件夹，即可让 Munus 助手比较本地草案、整理立场文件和会议笔记。要查公开资料，可以直接问「联大通过《2030 年可持续发展议程》时，对应的决议和草案文号是什么？请附官方链接。」内置的 `munus-resolution-search` Skill 会指导助手在线核对联合国数字图书馆等官方来源，也可在输入框键入 `/munus-resolution-search` 手动调用。

模型通过 DSH 的模型设置配置。使用远程模型时，推理需要访问对应服务。需要断网使用 Agent 时，请选择已经在本机运行的兼容模型服务。

新会话使用 DSH 原生 Agent 选择器，默认配置为通用模联助手。侧栏底部可登录 Munus 账号。登录后，在「自动化任务」下点击「会议工作台」展开第二侧栏，右侧保留当前对话。在会议栏可切换会议，点选栏目可查看会期、提交指令和阅读消息。有相应权限的会务人员也可批改指令、发布消息或管理席位与邀请。点「AI 对话」或从 DSH 左栏选择会话即可继续使用 Agent。在对话里输入 `@会议` 并选中当前会议，即可把会议名称和自己的角色加入草稿。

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

数据库有实例管理员后，服务会跳过管理员初始化，此时可以从部署环境移除这两个变量。即使已经有人注册，只要还没有实例管理员，就可以用尚未注册的用户名初始化。

任何登录用户都可在会议工作台左栏点击「创建会议」，并成为该会议的所有者。系统管理员登录后，DSH 左侧栏还会显示「系统管理」。在这个独立页面可以查看全服会议和用户、代建会议并指定所有者、创建普通账号，或为成员分配和调动会议。点「返回工作台」可继续原对话。

分配会保留用户已加入的会议。移动会结束指定来源会议的成员资格、清除原授权并撤销其在该会议中仍有剩余次数的邀请。指令、批改和消息留在原会议。移动会议所有者时须同时指定一位现有成员接任。成员已在目标会议时保留其现有席位及权限，新加入时取得普通成员身份。

## 后端 API

所有下列路径都以 `/api/v1` 为前缀。任何人都可以独立注册账号。新账号初始没有工作区，登录后可凭邀请加入一个或多个工作区，各工作区独立校验成员资格和权限。注册和登录成功都返回 `accessToken`、`expiresAt` 和 `user`。后续请求使用 `Authorization: Bearer <accessToken>`。会话有效期为 12 小时，退出登录会撤销当前会话。可把返回的令牌填入 Scalar 的 Bearer 授权设置。

| 方法和路径 | 用途 |
| --- | --- |
| `POST /auth/register` | 提交 `username`、`password` 注册账号并获取会话。响应为 `201`。用户名已被占用时返回 `409` 和 `username_taken`。 |
| `POST /auth/login` | 提交 `username`、`password`，获取会话。 |
| `GET /auth/me`、`POST /auth/logout` | 查看账号、退出当前会话。 |
| `POST /auth/resume` | 桌面窗口刷新后，使用窗口绑定和 HttpOnly 恢复凭据验证原会话，保留原到期时间，并重新加载所选会议的权限。 |
| `GET /workspaces`、`POST /workspaces` | 登录用户列出自己的会议，或提交 `name` 创建会议并成为所有者。 |
| `GET /admin/directory` | 实例管理员查看账号、会议和有效成员关系。 |
| `POST /admin/users`、`POST /admin/workspaces` | 实例管理员用 `username` 和 `password` 创建普通账号，或用 `name` 和 `ownerId` 代建会议。 |
| `POST /admin/users/{userId}/placement` | 实例管理员指定 `toWorkspaceId` 分配成员，也可传入 `fromWorkspaceId` 调动。若该用户为来源会议所有者，需一并传入 `successorId`。 |
| `GET /workspaces/{id}`、`GET /workspaces/{id}/access` | 查看当前工作区和自己的角色、权限。 |
| `GET /workspaces/{id}/members` | 所有者或权限管理员查看成员。 |
| `PUT /workspaces/{id}/permission-administrators/{userId}` | 所有者提交 `enabled` 任免权限管理员。 |
| `GET /workspaces/{id}/permissions` | 读取权限目录和推荐权限组合。 |
| `GET /workspaces/{id}/groups`、`POST /workspaces/{id}/groups` | 列出组，或提交 `name`、`permissionKeys` 创建组。 |
| `PUT /workspaces/{id}/groups/{groupId}`、`DELETE /workspaces/{id}/groups/{groupId}` | 更新完整权限列表，或删除组。 |
| `PUT /workspaces/{id}/groups/{groupId}/members/{userId}`、`DELETE /workspaces/{id}/groups/{groupId}/members/{userId}` | 调整成员的组归属。 |
| `GET /workspaces/{id}/invitations`、`POST /workspaces/{id}/invitations` | 查看邀请和使用进度，或提交可选的 `expiresInHours`、`maxUses`、`groupIds` 创建邀请。 |
| `DELETE /workspaces/{id}/invitations/{invitationId}` | 撤销邀请。 |
| `POST /invitations/accept` | 已登录用户提交 `token` 加入工作区。 |
| `POST /invitations/register` | 兼容既有客户端的合并入口，凭邀请注册并加入工作区。 |

邀请默认有效 24 小时，最多使用 1 次。创建时可将 `maxUses` 设为更大的正整数，让多个账号共用同一令牌。明文令牌只在创建响应中返回。每次成功加入计入 `useCount`，已有成员接受仍有名额的邀请返回 `409`，不扣次数。用完、过期、已撤销或无法核销的邀请返回 `410`。

只有会议所有者和权限管理员可以预选邀请的用户组。每次加入时，服务端都会重新检查邀请人的授权和预选组。成员加入后，可在「会务 → 成员与用户组」按账号、代表国家或组织、职务搜索，也可按用户组筛选。将成员拖到目标组即可加入，已有分组会保留。也可点击成员行的「编辑用户组」逐组勾选或移出。

业务模块可在启动时向 DI 注册 `PermissionDefinition` 和 `PermissionBundle`。工作区路由组统一校验成员资格，业务端点可通过 `RequireWorkspacePermission(key)` 声明所需权限。管理端采用权限组合时，将选中的权限键作为 `permissionKeys` 提交。已有用户组的授权以保存的权限键为准。

### 会议、指令和消息

一场会议对应一个工作区。代表的席位就是其会议成员记录，权限管理员可通过 `PUT /members/{userId}/seat` 设置席位（`representation`）、席位简称（`seatShortName`）和职务（`roleName`）。省略简称时保留已有值，传空字符串可清除。席位信息独立于权限组。以下路径均相对于 `/api/v1/workspaces/{workspaceId}`。

| 路径 | 用法 |
| --- | --- |
| `GET /rounds`、`POST /rounds` | 会期按序号排列，最后一条是当前会期。开始第一会期提交 `{}`，推进时提交 `previousRoundId`，可选填 `name`。 |
| `GET /instruction-templates`、`GET /instruction-templates/{id}?version=N` | 成员读取可用模板或指定版本。省略版本时读取当前定义。 |
| `POST /instruction-templates`、`PUT /instruction-templates/{id}` | 提交 `{definition}` 发布模板，更新时附上 `expectedVersion`。版本冲突返回 409。 |
| `PUT /instruction-templates/default`、`DELETE /instruction-templates/{id}` | 提交 `{id}` 设置默认模板，或归档指定模板。历史版本仍可读取。 |
| `GET /message-tags`、`POST /message-tags`、`PATCH /message-tags/{id}`、`DELETE /message-tags/{id}` | 列出、新增、改名或归档消息标签。写名称时提交 `{name}`；列表可用 `includeArchived=true` 包含旧标签。 |
| `POST /instructions` | 有启用模板时提交 `templateId`、`templateVersion`、`fieldValues`，标题按模板规则处理。无模板时提交 `title`、`content` 和可选的 `type`。两种方式均可选填 `roundId`。 |
| `GET /instructions`、`GET /instructions/{id}` | 列表支持 `status`、`roundId` 筛选，刚提交和重提的指令均为 `submitted`。代表可查看自己的指令和正式反馈，拥有批改权限的成员可查看全会指令和内部备注。详情含按序排列的 `revisions` 和 `reviews`。 |
| `GET /instructions/search` | 按 `query` 搜索标题和当前正文。支持重复的 `statuses`、`submitterId`、`round`（`current`、`none` 或会期 ID）。默认返回最近 10 条摘要，`limit` 为 1–30；沿用筛选条件并传入 `cursor=上一页的 nextCursor` 翻页。`mode=count` 只返回 `total`。 |
| `POST /instructions/{id}/reviews` | 提交 `expectedVersion` 和批改内容。`decision` 可取 `inProgress`、`returned`、`approved`、`rejected`、`feedbacked`（已反馈）。退回、驳回或标为已反馈时须填写 `feedback`。`internalNote` 仅有批改权限的成员可见，也可以单独提交而保持原状态。 |
| `POST /instructions/{id}/revisions` | 退回后，原提交人提交 `expectedVersion` 和修订内容。模板指令提交原版本的 `fieldValues` 和可选手填标题，自由文本指令提交 `title`、`content`、可选的 `type`。沿用指令编号和原会期，正文修订号递增，状态回到待批。 |
| `POST /messages` | 提交 `title`、`content`、可选的 `roundId` 和 `tagIds`。公开消息指定 `audience: "conference"`，非对称消息指定 `audience: "recipients"` 和 `recipients: [{userId, readableAt?}]`。省略某人的可见时间即刻投递。 |
| `GET /messages/recipients` | 有发布权限的成员可选择当前会议的收件席位。每条结果包含用户 ID 与席位显示名称。 |
| `GET /messages/senders` | 返回当前账号可读消息的发布者，包含用户 ID 和用户名。 |
| `GET /messages`、`GET /messages/{id}`、`DELETE /messages/{id}` | 按当前账号和投递时间读取消息。列表支持用 `query` 搜索标题或正文，可与 `senderId`、`audience`、`roundId`、`tagId` 组合筛选。发送人可查看投递名单并撤回自己发布的消息。撤回后从收件人的列表和详情一起移除。 |
| `GET /audit` | 查询本会审计，支持组合筛选操作用户 `actorId`、操作类型 `action`、对象类型 `targetType` 和对象 `targetId`，按 ID 倒序返回。使用 `beforeId` 向前翻页，`limit` 取 1–200。 |
| `GET /audit/filters` | 返回本会议完整日志中出现过的操作用户和操作类型，需要查看会议审计权限。 |

进入「会议设置 → 指令模板」可新建或编辑模板、打开或保存本地 JSON 草稿，并发布给本会成员。`munus-conference-design` Skill 也可离线起草同一格式的文件。标题格式可组合 `{席位}`、`{席位简称}`、`{会期}`、固定文字和自定义字段。简称留空时使用席位名称，两者均留空时使用账号名。在编辑器输入新的 `{field1}` 会创建对应填写项。可为字段提供填写说明，代表只需填写一次，标题中的所有引用都会更新。每次提交保存具体模板版本、字段值、生成的标题与正文，退回重提沿用原版本。第一个模板自动成为默认模板。

所有者拥有「管理指令模板」`conference.instructions.templates.manage` 和「管理消息模板」`conference.messages.templates.manage`，也可在用户组分别授予。成员可以读取模板和标签。发送消息使用单独的 `conference.messages.publish` 权限；标签只用于显示和筛选。

会议 Agent 可调用 `list_instruction_templates`、`get_instruction_template`、`list_message_tags`、`list_messages`、`get_message`。管理指令模板开放 `publish_instruction_template`、`set_default_instruction_template`、`archive_instruction_template`；管理消息模板开放 `manage_message_tag`；发布消息开放 `list_message_recipients` 和 `publish_message`。所有工具绑定发起对话时的会议与账号。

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
| `server/Munus.Conference` | 会期、指令与批改、消息、模板、标签和会议审计查询 |
| `server/Munus.Authorization` | 权限管理员、用户组、权限目录和推荐权限包 |
| `server/Munus.Persistence` | SQLite 平台库、约束和迁移 |

桌面端通过 HTTP 与后端通信。身份、工作区、授权和会议模块随服务端构建与发布。将来可选装的模联业务插件放在 `plugins/`。
