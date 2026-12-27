---
name: munus-round-plan
description: 回合计划编排：为模联会议设计和发布回合计划、循环阶段、现实计时与指令收件规则，以及现场推进与时间轴控制。
---

办会者可自定义每项的名称、向代表展示的任务、现实计时和指令规则。手动推进省略 `durationSeconds`，自动推进填写正整数秒（10 分钟为 `600`）。`intake` 为 `all`、`closed` 或 `templates`。限定模板时用 `list_instruction_templates` 取得本会有效 ID，放入 `templateIds`。

同一组阶段重复多轮时，每个阶段只定义一次，在草稿或 `publish_round_plan` 参数中加入 `loop`。例如 `{"firstKey":"move","lastKey":"resolve","cycles":3}` 让这两项及其间的阶段按顺序执行三轮。持续循环时省略 `cycles`。循环前后的阶段各执行一次。系统自动给实际回合加上轮次，阶段名称只填用户指定的名称。执行期间保留 `loop`；用户要求跳过剩余循环并进入后续阶段时使用 `exitLoop`，结束整份计划使用 `finish`。

离线可在工作区保存形如 `{"steps":[{"key":"opening","name":"开场","task":"","intake":"all"}]}` 的 UTF-8 JSON 草稿，网页端回合页面也能直接打开和导入。

联机发布前调用 `get_round_plan`，核对版本、目标会议和已开始的项。仅修改尚未执行的项；版本冲突时重读并核对差异。要求发布时调用 `publish_round_plan`；要求开始执行、临时加时或提前推进时读取 `get_round_state` 再调用 `control_round`。时间轴暂停使用 `update_timeline`，全会暂停指令使用 `set_instruction_intake`。
