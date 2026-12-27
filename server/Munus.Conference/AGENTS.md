# 会议 API

以下路径相对于 `/api/v1/workspaces/{workspaceId}`。一场会议对应一个工作区，会期按序号推进。指令和消息都可以省略 `roundId`，此时归属整场会议。开始新会期会保留已有记录的归属。会议业务时间使用 UTC Unix 毫秒。

## 会期与指令

| 方法和路径 | 请求与行为 |
| --- | --- |
| `GET /rounds`、`POST /rounds` | 返回实际回合记录或自由推进。当前回合和计划管理见[回合 API](../Munus.Round/AGENTS.md)。 |
| `GET /instructions/context` | 获取当前账号在本会的席位、权限和当前会期，供指令表单和 Agent 使用。 |
| `GET /instructions/submission-switch`、`PUT /instructions/submission-switch` | 成员可读 `{paused}`。所有者或拥有 `conference.instructions.intake.manage` 权限的成员可传 `{"paused": true}` 暂停，或传 `false` 恢复。每场会议默认允许提交。暂停期间首次提交和退回重提返回 409 和 `instruction_submission_paused`，主席可继续批改。 |
| `POST /instructions` | 有启用模板时传 `templateId`、`templateVersion`、`fieldValues`，按模板决定标题。没有启用模板时传 `title`、`content` 和可选的 `type`。 |
| `GET /instructions`、`GET /instructions/{id}` | 列表可组合 `submitterId`、`status`、`roundId` 和时间区间 `from`/`to`（UTC Unix 毫秒，含边界）筛选。详情包含按序排列的 `revisions` 和 `reviews`。代表可见自己的指令和正式反馈，有批改权限的成员可见全会指令和内部备注。 |
| `GET /instructions/submitters` | 返回当前账号在本会可见的全部指令提交者，每项包含 `userId` 和显示名 `name`，可用于筛选各页指令。 |
| `GET /instructions/search` | `query` 搜索标题和当前正文，可组合 `statuses`（可重复）、`submitterId`、`round`（`current`、`none` 或会期 ID）和时间区间 `from`/`to`（UTC Unix 毫秒，含边界）。默认最近 10 条，`limit` 为 1–30。沿用筛选条件，将 `nextCursor` 作为 `cursor` 翻页。仅计数用 `mode=count`，结果为 `total`。 |
| `POST /instructions/{id}/reviews` | 传 `expectedVersion` 和批改内容。`decision` 可取 `inProgress`、`returned`、`approved`、`rejected`、`feedbacked`。退回、驳回或标为已反馈要填写 `feedback`。可单独提交 `internalNote`，指令状态保持原值。 |
| `POST /instructions/{id}/revisions` | 退回后由原提交人传 `expectedVersion` 及修订内容。模板指令传原模板版本的 `fieldValues` 和可选手填标题，自由文本指令传 `title`、`content` 和可选的 `type`。 |

指令首次提交和重提还需满足[当前回合的提交规则](../Munus.Round/AGENTS.md)。未发布计划时沿用原有行为。

指令列表和搜索结果中的 `submittedAt`、`simulationAtMs` 分别是当前版本提交时的现实时间和模拟时间。提交时尚未启用时间轴的记录，其模拟时间为空。详情保留每一版的提交时间。

批改、内部备注和重提都会更新指令的 `version`。从详情读取 `version` 作为 `expectedVersion`，收到 409 时重读详情。重提沿用指令编号和会期，生成新一版正文，状态恢复为 `submitted`。批改记录的 `revisionNumber` 指向当时审阅的正文。[指令端点](InstructionEndpoints.cs)

## 指令模板

| 方法和路径 | 请求与行为 |
| --- | --- |
| `GET /instruction-templates`、`GET /instruction-templates/{id}` | 成员可读取启用的模板及默认项。详情默认返回当前定义，可用 `?version=N` 获取历史版本。 |
| `POST /instruction-templates`、`PUT /instruction-templates/{id}` | 传 `{definition}` 发布，更新时附上 `expectedVersion`。版本冲突返回 409。第一个模板自动成为默认项。 |
| `PUT /instruction-templates/default`、`DELETE /instruction-templates/{id}` | 传 `{id}` 设置默认项，或归档指定模板。归档后仍能读取历史版本。 |

模板 JSON 可在桌面「会议设置 → 指令模板」中打开或保存，也可由 Agent 离线起草。发布到会议后供全体成员使用。标题可组合固定文字、`{席位}`、`{席位简称}`、`{会期}` 和自定义字段。简称留空时使用席位名称，两者均留空时使用账号名。编辑器输入新的 `{field1}` 会创建对应填写项，可设置显示名和填写说明，重复引用只填一次。每次提交保存模板版本、字段值和生成的标题及正文。[模板定义](TemplateDefinition.cs)

## 消息与标签

消息模板按会议保存。拥有管理消息模板或发布会议消息权限的成员用 `GET /message-templates` 读取可用模板。管理者用 `POST /message-templates` 提交 `{name,title,content}`，用 `PUT /message-templates/{id}` 追加 `expectedVersion` 更新，或用 `DELETE /message-templates/{id}` 归档。只保留当前版本。

发布时可以用 `templateId` 和 `fieldValues` 代替 `title`、`content`，可选的 `templateVersion` 与当前版本不符时返回 409。占位符如 `{1}`、`{胜方}`，字段值为字符串，缺少对应键时返回 400。消息保存替换结果，标签、附件和投递范围沿用普通消息规则。

| 方法和路径 | 请求与行为 |
| --- | --- |
| `GET /message-tags`、`POST /message-tags`、`PATCH /message-tags/{id}`、`DELETE /message-tags/{id}` | 列出、创建、改名或归档标签。写名称时传 `{name}`。列表支持 `includeArchived=true`。 |
| `POST /messages` | 传 `title`、`content` 和可选的 `roundId`、`tagIds`。公开消息使用 `audience: "conference"`，非对称消息使用 `audience: "recipients"` 并传 `recipients: [{userId, readableAt?}]`。省略收件人的可见时间即刻投递。 |
| `GET /messages/recipients`、`GET /messages/senders` | 前者供有发布权限的成员选择收件席位，返回用户 ID 与显示名。后者返回当前账号能读到的消息发布者 ID 和用户名。 |
| `GET /messages`、`GET /messages/{id}`、`DELETE /messages/{id}` | 按账号和投递时间读取消息。`query` 搜索标题或正文，可与 `senderId`、`audience`、`roundId`、`tagId` 及时间区间 `from`/`to`（UTC Unix 毫秒，含边界）组合筛选。发送人可查看投递名单，有发布权限时可撤回自己发出的消息。撤回后收件人无法从列表或详情读取。 |
| `PUT /messages/{id}/read` | 打开可读消息后标为本账号已读，重复调用返回 204。自己发布的消息不计未读。列表和详情返回 `unread`，查询本身不会改变已读状态。 |
| `GET /events` | 成员使用 Bearer 凭据订阅当前会议的 SSE。连接建立时返回该账号的收件快照，之后在可见状态变化时推送新快照。重连直接恢复当前状态。 |

快照包含本账号可见范围内的投递数 `delivered`、撤回数 `revoked`、未读数 `unread`、收到的非对称消息累计数 `directDelivered`、最新未读非对称消息 ID `latestDirectId` 和时间轴版本 `timelineVersion`。非对称消息按收件人的现实 UTC `readableAt` 生效，到期前撤回就取消该席位的投递。读者需使用消息详情接口取得正文。已有可见消息在首次标记已读前计入未读；首次连接只恢复未读标记。

## 附件插件

指令模板的 `definition.allowAttachments` 默认为 `false`。只有明确设置为 `true` 的模板版本允许附带文件。无模板、未开放的模板提交文件返回 400 和 `instruction_attachments_not_allowed`。重提使用原始模板版本，和新发布版本无关。消息无需模板。

启用 `file` 和 `attachments` 后，带文件的提交在原路径前加 `/attachments`，支持 `POST /attachments/messages`、`POST /attachments/instructions` 和 `POST /attachments/instructions/{id}/revisions`。表单使用 multipart，`data` 为原请求的 JSON 字符串，`files` 为可重复的文件字段。无文件时继续使用原 JSON 接口。

`GET /attachments/{kind}/{id}` 列出附件，`kind` 为 `messages` 或 `instructions`。返回的 `revisionNumber` 对消息为空，指令按版本区分。下载时再追加 `/{fileId}`，每次重新检查正文可见性。

## 权限与审计

会议所有者可以管理指令模板、消息模板和消息标签。指令模板使用 `conference.instructions.templates.manage`，消息模板和标签共用 `conference.messages.templates.manage`。标签用于展示和筛选。发布消息需要 `conference.messages.publish`。主席团推荐组合 `conference.chair` 包含推进会期、管理指令提交、批改指令和发布消息。操作日志另需 `conference.audit.read`。[权限注册](ConferenceEndpoints.cs)

| 方法和路径 | 请求与行为 |
| --- | --- |
| `GET /audit` | 按 ID 倒序查询，可组合 `actorId`、`action`、`targetType`、`targetId` 和时间区间 `from`/`to`（UTC Unix 毫秒，含边界）。用 `beforeId` 向前翻页，`limit` 为 1–200。 |
| `GET /audit/filters` | 返回本会完整日志中出现的操作用户和操作类型。 |

业务变更与审计事件同事务落库，记录认证账号、动作、目标和关联记录 ID。调用方可通过 `X-Munus-Client` 声明展示来源 `ui` 或 `agent`，默认值为 `api`。
