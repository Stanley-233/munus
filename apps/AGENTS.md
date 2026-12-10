# 桌面开发

`desktop-web/` 是 React、TypeScript 和 Vite 工作台，`Munus.Desktop/` 是使用 Photino 和 WebView2 的 Windows 宿主。发布命令和产物位置见 [Windows 桌面端发布](Munus.Desktop/AGENTS.md)。

## 本地运行

安装[根目录指南](../AGENTS.md)列出的工具及 WebView2，运行 `pnpm install --frozen-lockfile`。开发时让 Vite 与桌面窗口分别在两个终端运行。

```powershell
# 终端一启动 Vite 和本机 DSH Host
pnpm --dir apps/desktop-web dev
```

```powershell
# 终端二打开桌面窗口
dotnet run --project apps/Munus.Desktop
```

Debug 宿主打开 `http://127.0.0.1:5173`。联调多人会议时，另开终端运行 `dotnet run --project server/Munus.Server`。Vite 默认将 `/api/health` 和 `/api/v1` 转发到 `http://127.0.0.1:5073`，可在启动前设置 `MUNUS_SERVER_URL`。运行 `Invoke-RestMethod http://127.0.0.1:5173/api/health` 可验证代理连通性。[Vite 配置](desktop-web/vite.config.ts)

前端静态检查用 `pnpm --dir apps/desktop-web run lint`，类型检查和生产构建用 `pnpm --dir apps/desktop-web run build`。

## Agent、Skills 和会议工具

| 修改内容 | 入口 |
| --- | --- |
| 默认 Agent 的提示词、工具与 Skill 注册 | [DSH 配置](desktop-web/scripts/munus.patch.yml) |
| 联网检索联合国决议和草案 | [munus-resolution-search](desktop-web/scripts/skills/munus-resolution-search.md) |
| 设计指令模板、保存本地草稿、发布至会议 | [munus-conference-design](desktop-web/scripts/skills/munus-conference-design.md) |
| LLM 工具名称、参数、可见权限 | [会议工具定义](desktop-web/scripts/conference/tools.mjs) |
| 当前会议与账号的绑定、工具调用转发 | [桌面工具连接](desktop-web/src/dsh/instructionTools.ts) |
| 工作台和 Agent 共用的 HTTP 客户端 | [MunusClient](desktop-web/src/api/munusClient.ts) |

代表可查询、提交和重提自己的指令，用 `get_instruction_intake` 查询本会是否暂停提交。管理指令提交权限开放 `set_instruction_intake`，批改权限开放 `review_instruction`。模板、消息标签和消息发布也分别按权限开放。切换账号或会议会结束原连接，退出登录后本地会话和资料检索仍可使用。联调工具权限和会议切换时，运行[后端集成测试](../server/AGENTS.md#集成测试)。
