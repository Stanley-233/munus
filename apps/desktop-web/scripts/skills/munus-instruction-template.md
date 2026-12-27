---
name: munus-instruction-template
description: 指令模板设计：为模联会议设计、修改、预览和发布指令表单模板，或在本地保存可导入工作台的 JSON 草稿。
---

根据办会者给的一个实际用例设计字段，展示一份填写后的指令及其标题。多种指令需要不同字段时分别建模。询问设计或修改建议时先给草稿；要求保存到本地时将模板定义保存为当前工作区中的 UTF-8 JSON 文件，网页编辑器也能导入。离线时同样可以设计、修改和预览。

模板文件示例：

```json
{
  "name": "外交照会",
  "titleMode": "fixed",
  "allowAttachments": false,
  "titlePattern": "【{席位简称}】致{recipient}：{subject}",
  "fields": [
    {"key":"recipient","label":"接收方","description":"填写接收照会的代表团或机构全称。","kind":"text","required":true},
    {"key":"subject","label":"事由","kind":"text","required":true},
    {"key":"body","label":"照会正文","kind":"textarea","required":true}
  ]
}
```

新模板默认关闭附件。办会者明确需要代表上传文件时，将对应模板的 `allowAttachments` 设为 `true`。更新已有模板时保留原设置，除非办会者要求修改。实际上传还需要服务器启用【附件】插件。

字段按数组顺序展示，标识在改名时保持稳定。用 `description` 写给代表的填写说明。标题可混排固定文字、系统变量和字段占位符，同一字段只需定义一次。比如把 `{field1}` 放在两个位置，代表填一次，标题两处都会更新。`select` 和 `multiselect` 需要 `options` 字符串数组。`manual` 为手填标题，省略 `titlePattern`；`suggested` 可覆盖自动标题；`fixed` 由服务端生成。

`{席位}`、`{席位简称}` 和 `{会期}` 由会议系统提供。`{席位简称}` 取提交者在本会的席位简称，留空时沿用 `{席位}`。席位名称也留空时使用账号名。`{会期}` 在未关联会期时显示「整场会议」。

用户要求应用到本会时，使用当前会议的模板工具。更新前读取模板，保留未要求变更的字段，并提交所读版本。设置默认模板是独立操作。发布完成后告知会议、模板名和版本。缺少管理权限时仍可交付本地草稿。
