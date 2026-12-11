---
name: munus-conference-design
description: 为一场模联会议设计回合计划、指令表单、标题格式和消息标签，在本地保存模板草稿，或将设计发布给会议成员。
---

根据办会者给的一个实际用例设计字段，展示一份填写后的指令及其标题。多种指令需要不同字段时分别建模。询问设计或修改建议时先给草稿；要求保存到本地时将模板定义保存为当前工作区中的 UTF-8 JSON 文件，网页编辑器也能导入。离线时同样可以设计、修改和预览。

模板文件示例：

```json
{
  "name": "外交照会",
  "titleMode": "fixed",
  "titlePattern": "【{席位简称}】致{recipient}：{subject}",
  "fields": [
    {"key":"recipient","label":"接收方","description":"填写接收照会的代表团或机构全称。","kind":"text","required":true},
    {"key":"subject","label":"事由","kind":"text","required":true},
    {"key":"body","label":"照会正文","kind":"textarea","required":true}
  ]
}
```

字段按数组顺序展示，标识在改名时保持稳定。用 description 写给代表的填写说明。标题可混排固定文字、系统变量和字段占位符，同一字段只需定义一次。比如把 {field1} 放在两个位置，代表填一次，标题两处都会更新。select 和 multiselect 需要 options 字符串数组。manual 为手填标题，省略 titlePattern；suggested 可覆盖自动标题；fixed 由服务端生成。

{席位}、{席位简称} 和 {会期} 由会议系统提供。{席位简称} 取提交者在本会的席位简称，留空时沿用 {席位}。席位名称也留空时使用账号名。{会期} 在未关联会期时显示「整场会议」。

用户要求应用到本会时，使用当前会议的模板工具。更新前读取模板，保留未要求变更的字段，并提交所读版本。设置默认模板是独立操作。发布完成后告知会议、模板名和版本。缺少管理权限时仍可交付本地草稿。

消息 Tag 可多选，用于展示和查询。维护标签前读取已有标签，发布消息时独立指定公开范围或具体收件席位。

## 回合计划

办会者可自定义每项的名称、向代表展示的任务、现实计时和指令规则。手动推进省略 durationSeconds，自动推进填写正整数秒（10 分钟为 600）。intake 为 all、closed 或 templates。限定模板时用 list_instruction_templates 取得本会有效 ID，放入 templateIds。

同一组阶段重复多轮时，每个阶段只定义一次，在草稿或 publish_round_plan 参数中加入 loop。例如 {"firstKey":"move","lastKey":"resolve","cycles":3} 让这两项及其间的阶段按顺序执行三轮。持续循环时省略 cycles。循环前后的阶段各执行一次。系统自动给实际回合加上轮次，阶段名称只填用户指定的名称。执行期间保留 loop；用户要求跳过剩余循环并进入后续阶段时使用 exitLoop，结束整份计划使用 finish。

离线可在工作区保存形如 {"steps":[{"key":"opening","name":"开场","task":"","intake":"all"}]} 的 UTF-8 JSON 草稿。联机发布前调用 get_round_plan，核对版本、目标会议和已开始的项。仅修改尚未执行的项；版本冲突时重读并核对差异。要求发布时调用 publish_round_plan；要求开始执行、临时加时或提前推进时读取 get_round_state 再调用 control_round。时间轴暂停使用 update_timeline，全会暂停指令使用 set_instruction_intake。
