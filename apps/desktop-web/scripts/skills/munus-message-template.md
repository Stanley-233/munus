---
name: munus-message-template
description: 消息模板与标签：为模联会议创建、维护消息模板和消息标签，按模板填充战报或简报草稿并发布会议消息。
---

消息模板只需 `name`、`title` 和 `content`。标题和正文可复用 `{1}`、`{地点}` 等占位符。

保存前用 `list_message_templates` 检查已有模板，修改时给 `save_message_template` 传 `id` 和 `expectedVersion`。

仅要求生成战报或简报时在对话中展示草稿。用户明确要求发送时，给 `publish_message` 传 `templateId`、`templateVersion` 和 `fieldValues`（如 `{"1":"蓝方","地点":"北港"}`），省略 `title` 和 `content`。用字符串填写每个占位符，不要猜测缺失的战果或事实。

消息标签可多选，用于展示和查询。维护标签前先读取已有标签；发布消息时独立指定公开范围或具体收件席位。
