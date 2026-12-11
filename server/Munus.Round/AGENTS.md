# 回合计划与现场控制

`Munus.Round` 以现实 UTC 毫秒推进回合。模拟时间轴由 `Munus.Time` 单独处理。两者各自使用已有的权限键。

| 请求（相对于 `/api/v1/workspaces/{workspaceId}`） | 用途 |
| --- | --- |
| `GET /rounds`、`GET /rounds/state` | 会议成员可读实际发生的回合列表，以及当前回合、任务、提交规则、倒计时和服务端采样时间。 |
| `POST /rounds` | 自由推进模式下，传 `previousRoundId` 和可选名称，开始新会期。 |
| `GET /rounds/plan`、`PUT /rounds/plan` | 管理回合者读取或发布完整有序计划。写入传 `expectedVersion` 和 `steps`。已开始的前缀由 `lockedCount` 标出，执行期间可以编辑后续项。 |
| `POST /rounds/control` | 传 `expectedVersion` 和 `action`。支持 `start`、`advance`、`pause`、`resume`、`extend`、`finish`。加时另传正整数 `seconds`。 |

`conference.rounds.manage` 同时授权编排和现场控制。各计划项具有独立的 `key`、自定义 `name` 和可选的代表任务 `task`。相同名称可多次出现。省略 `durationSeconds` 为手动推进，正整数为自动推进的现实秒数。`intake` 可选 `all`、`closed`、`templates`，后者需要本会的指令模板 ID 列表 `templateIds`。

发布后等待主席启动。发布待执行计划前已有的回合保留在历史里。每次启动一项都会追加一个实际回合及规则快照。服务器在 SQLite 写事务内复查截止时间，恢复服务时最多补一次过期推进，并从实际切换时刻开始下一项的完整计时。系统自动推进独立计入审计。SSE 快照的 `roundVersion` 变化时重新读取状态。计划结束或尚未开始时不能提交指令；此时发布空计划可恢复自由推进。

指令首次提交和退回重提同时受全会开关和现场回合规则控制。检查使用服务器处理请求时的当前回合；指令仍可单独选择是否关联某个会期。重提按原指令模板判断。暂停倒计时不会改变本回合的提交规则。

DSH 公开 `get_round_state`，管理回合者另有 `get_round_plan`、`publish_round_plan`、`control_round`。离线可通过 `munus-conference-design` Skill 起草 `{"steps":[...]}` JSON，再在回合页面打开和发布。

计划可带一个 `loop` 对象，以 `firstKey`、`lastKey` 指定连续区间，含首尾。正整数 `cycles` 为总轮数（含首轮），省略或为 null 时持续执行。未配置循环的计划顺序执行一次。区间外的计划项只执行一次。循环内的实际回合各有独立 ID、递增的 Number、带轮次的 Name 和从 1 开始的 CycleNumber。每次进入阶段都会重新开始该阶段的计时。现场操作 `exitLoop` 立即进入循环后的第一项，没有后续项时结束计划。执行中的循环设置固定，跨轮后整段已执行阶段都受 lockedCount 保护。

自动推进的审计来源为 `system`，操作账号为空。升级会保留既有回合和审计记录。旧版审计表要求每条记录都有账号；产生系统事件后若需回退，应使用升级前的备份。
