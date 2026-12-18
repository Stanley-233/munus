# 工作区、成员与权限

本模块管理工作区、席位、邀请和实例级成员调动。用户组端点由 [Munus.Authorization](../Munus.Authorization/GroupEndpoints.cs) 提供，宿主将它们挂载到同一工作区。以下路径以 `/api/v1` 为前缀。

## 工作区与席位

| 方法和路径 | 行为 |
| --- | --- |
| `GET /plugins` | 登录即可查询服务器已加载的全部插件，包括停用的插件。返回 `id`、`name`、`description`、`version`、`external` 和实例级 `enabled`。 |
| `GET /workspaces`、`POST /workspaces` | 登录用户列出自己的会议，或提交 `name` 创建会议并成为所有者。 |
| `GET /workspaces/{workspaceId}`、`GET /workspaces/{workspaceId}/access` | 成员读取会议及自己在本会的角色和权限。 |
| `POST /workspaces/{workspaceId}/members/register` | 需要 `workspace.members.register`。提交 1–100 条 `rows`，每条含 `username`、初始 `password` 和可选的席位字段、`groupId`。默认仅校验，`confirm: true` 时整批创建并入会。仅所有者和权限管理员可以指定用户组。 |
| `GET /workspaces/{workspaceId}/members`、`PUT /workspaces/{workspaceId}/members/{userId}/seat` | 所有者或权限管理员查看成员、编辑席位。写入字段为席位 `representation`、席位简称 `seatShortName` 和职务 `roleName`。省略简称保留现有值，传空字符串清除。 |

一名代表在一场会议的成员记录就是该代表的席位。桌面端「会务 → 成员与用户组」可按账号、席位、简称、职务或用户组筛选成员。拖动成员即可加入一个组，也可在成员行的「编辑用户组」中调整多个组。

## 用户组与权限

下列路径相对于 `/api/v1/workspaces/{workspaceId}`。

| 方法和路径 | 行为 |
| --- | --- |
| `PUT /permission-administrators/{userId}` | 所有者提交 `enabled` 任免权限管理员。 |
| `GET /permissions` | 所有者或权限管理员读取权限目录和推荐组合。 |
| `GET /groups`、`POST /groups` | 列出组，或提交 `name` 和 `permissionKeys` 创建组。 |
| `PUT /groups/{groupId}`、`DELETE /groups/{groupId}` | 更新组名及完整权限列表，或删除组。 |
| `PUT /groups/{groupId}/members/{userId}`、`DELETE /groups/{groupId}/members/{userId}` | 将成员加入或移出指定组。 |

业务模块在启动时向 DI 注册 `PermissionDefinition` 和 `PermissionBundle`。工作区路由组先校验成员资格，端点通过 `RequireWorkspacePermission(key)` 声明业务权限。管理端采用推荐组合时提交具体的 `permissionKeys`，已有用户组按保存的键授权。

## 邀请

| 方法和路径（相对于 `/api/v1`） | 行为 |
| --- | --- |
| `GET /workspaces/{workspaceId}/invitations`、`POST /workspaces/{workspaceId}/invitations` | 查看邀请和使用进度，或提交可选的 `expiresInHours`、`maxUses`、`groupIds` 创建邀请。 |
| `DELETE /workspaces/{workspaceId}/invitations/{invitationId}` | 撤销邀请。 |
| `POST /invitations/accept` | 已登录用户提交 `token` 加入会议。 |
| `POST /invitations/register` | 兼容已有客户端，凭邀请注册并加入会议。 |

邀请默认有效 24 小时，可用 1 次。有效期可设为 1–168 小时，`maxUses` 可设为正整数。明文令牌只在创建时返回，每次成功加入计入 `useCount`。已有成员使用仍有名额的邀请时返回 409，并保留剩余次数。邀请用完、过期、撤销或无法核销时返回 410。

管理邀请需要 `workspace.invitations.manage`。所有者和权限管理员可以预选加入的组，服务在每次核销前重新检查邀请人的授权及预选组。[邀请端点](InvitationEndpoints.cs)

## 实例管理

| 方法和路径（相对于 `/api/v1`） | 行为 |
| --- | --- |
| `GET /admin/directory` | 查看全服账号、会议和有效的成员关系。 |
| `GET /admin/plugins`、`PUT /admin/plugins/{key}` | 列出已加载插件及依赖关系，提交 `{"enabled":true}` 启用，传 `false` 停用。前置未启用或仍有插件依赖停用目标时返回 409。状态存入实例数据库。 |
| `GET /admin/audit` | 查询实例管理员登录、退出、开户、建会、成员调动和插件启停记录。 |
| `GET /admin/audit/conferences` | 启用 `conference-audit` 后可跨会议查询操作摘要，可传 `workspaceId`。两种日志均支持 `actorId`、`action`、`beforeId`、`limit`（1–200，默认 50）。 |
| `POST /admin/users`、`POST /admin/workspaces` | 使用 `username`、`password` 创建普通账号，或用 `name`、`ownerId` 代建会议。 |
| `POST /admin/users/{userId}/placement` | 传 `toWorkspaceId` 分配会议。另传 `fromWorkspaceId` 可调动成员，调动来源会议所有者时还需传入本会另一成员的 `successorId`。 |

分配保留已有会议。调动会结束来源会议的成员资格、清除原授权，并撤销该成员在来源会议创建的未用完邀请。历史指令、批改和消息保存在原会议。成员已在目标会议时保留原席位和权限，新加入时取得普通成员身份。[实例管理端点](InstanceAdminEndpoints.cs)
