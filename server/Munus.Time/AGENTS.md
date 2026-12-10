# 会议时间轴

每个会议工作区可以启用一条模拟时间轴。成员可在「会议概览」读取当前模拟时间。会议所有者和具有 `conference.timeline.manage` 权限的成员可从「会议 → 时间轴」调整时间、查看调整历史。DSH 工具为 `get_timeline`、`update_timeline` 和 `list_time_anchors`。

以下路径相对于 `/api/v1/workspaces/{workspaceId}`。

| 请求 | 行为 |
| --- | --- |
| `GET /timeline` | 返回服务端采样时间 `serverNowMs`、当前锚点、纪元日期 `simulationTime` 和版本。未启用时 `anchor` 和 `simulationTime` 为 null，版本为 0。 |
| `POST /timeline/anchors` | 传 `expectedVersion` 和 `action`。首次使用 `setTime` 指定 `time`，可传 `rate`，默认 1。之后 `setTime` 在跳时后沿用原流速。`setRate` 改变流速，0 表示暂停。`pause` 冻结当下的模拟时间，`resume` 恢复上次的正流速，默认为 1。版本过时返回 409，重新读取后决定是否仍要修改。 |
| `GET /timeline/anchors` | 按版本倒序返回 `items`，`limit` 为 1–100，默认 20，下一页传 `beforeVersion=nextBeforeVersion`。 |

公元前 450 年 7 月 28 日 08:00 可以写为以下请求。年份从 1 开始，时分秒和毫秒省略时为零。

```json
{"expectedVersion":0,"action":"setTime","time":{"era":"BCE","year":450,"month":7,"day":28,"hour":8},"rate":60}
```

SQLite 以有符号整数保存锚点的现实 UTC 毫秒和模拟历法相对 1970-01-01 的毫秒。模拟时钟采用延伸公历，所有席位看到相同的日期。[日期换算](SimulationDate.cs) 处理公元前闰年和跨纪元，范围与桌面 JavaScript Date 一致。客户端根据服务端采样在本地走时，重新读取时校准。

指令提交、重提、批改和消息发布在原写入事务里保存当时的 `simulationAtMs`。启用前或旧版的记录该值为空。跳时后历史记录仍使用写入时的值。消息的 `readableAt` 继续按现实时间判断。会期和指令提交开关独立于时间轴。[模拟时钟](ConferenceClock.cs)
