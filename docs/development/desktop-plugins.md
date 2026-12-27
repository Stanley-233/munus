# 桌面端插件开发

`Munus.Desktop` 支持与服务端目录插件对等的本地桌面插件体系。桌面插件运行在用户本机进程内，自带独立数据目录（可用于本地 SQLite 持久化），离线也可直接运行；联机登录 Munus 会议时，可通过受控宿主桥接按需读取会议信息、时间轴、回合或发布公开消息。

## 安装与分发（GitHub 仓库 / 本地 `.zip`）

用户无需手动寻找本地目录，可在 Munus Desktop 左下角 **「更多 → 桌面插件管理」** 直接安装：

1. **从 GitHub 仓库安装**：输入 `https://github.com/<owner>/<repo>` 或 `<owner>/<repo>`，桌面端自动查询该仓库最新 GitHub Release 中的 `.zip` 资产，下载后校验 `plugin.json`、`minDesktopVersion` 与安全路径，安装或暂存待重启生效（并支持后续「检查更新」一键升级）。
2. **从本地 `.zip` 安装**：离线或内网环境可直接导入包含 `plugin.json`（位于根目录或单层子目录）的 `.zip` 压缩包。
3. **重启自动生效**：已加载插件的升级或卸载会先写入 `desktop-plugins-staging/`，在 Munus 下一次启动加载任何插件 DLL 前自动完成替换，避免 Windows 文件锁冲突；卸载不会删除 `plugin-data/<pluginId>/` 中的本地业务数据。

## 目录与安装位置

桌面端启动时扫描以下插件目录（每插件一个子目录，包含 `plugin.json` 与入口 DLL）：

1. 程序目录同级 `desktop-plugins/`
2. 用户数据目录 `%LocalAppData%\Munus\desktop-plugins\`（跨自动更新保留）
3. 开发或测试时可通过环境变量 `MUNUS_DESKTOP_PLUGINS_DIR` 指定插件目录（多个路径用系统路径分隔符分隔）

每个插件的数据目录固定为 `%LocalAppData%\Munus\plugin-data\<pluginId>\`，由 `DesktopPluginContext.DataDirectory` 传入。

## 编写 `plugin.json`

```json
{
  "id": "example-desktop",
  "name": "示例桌面插件",
  "version": "0.1.0",
  "minDesktopVersion": "0.3.0",
  "description": "本机独立运行并支持副屏投屏的桌面插件。",
  "entryAssembly": "ExampleDesktopPlugin.dll",
  "workbench": [
    {
      "id": "main",
      "label": "示例主持台",
      "icon": "landmark",
      "entry": "index.html"
    }
  ],
  "munusDataScopes": [
    "conference.read",
    "timeline.read",
    "rounds.read",
    "messages.read",
    "messages.publish"
  ]
}
```

## 实现 `IDesktopPlugin`

引用 `apps/Munus.Desktop.Plugin.Hosting`（.NET 10 类库），提供一个公开无参构造的 `IDesktopPlugin` 实现：

- `ConfigureServices(services, context)`：注册插件私有服务与本地数据库仓储（可使用 `Microsoft.Data.Sqlite`，依赖由独立 `AssemblyLoadContext` 解析）。
- `InitializeAsync(services, context, ct)`：初始化本地数据库表结构或预置数据。
- `MapEndpoints(ui, api, display)`：
  - `ui`（`/_munus/plugins/{id}/ui`）：嵌入 Munus 侧栏沙箱的工作台静态资源。
  - `api`（`/_munus/plugins/{id}/api`）：受宿主 Origin 校验保护的本地读写 API 与 SSE。
  - `display`（`/_munus/plugins/{id}/display`）：**独立投屏端口**上的只读展示页与脱敏 SSE（与主工作台物理端口隔离，无法触达操作接口或 Munus 会话）。

## 前端沙箱桥接协议（`munus-desktop-plugin-v1`）

工作台页面运行在无 `allow-same-origin` 的受限 `<iframe>` 中，通过 `window.parent.postMessage` 与宿主通信：

- 发送 `{ protocol: 'munus-desktop-plugin-v1', type: 'ready' }` 后接收宿主 `init` 与后续 `context` 推送（含主题令牌、是否联机会议及 `displayOrigin`）。
- 通过 `{ protocol: 'munus-desktop-plugin-v1', type: 'rpc', id, method, params }` 调用宿主方法：
  - `plugin.fetch` / `plugin.sse.open` / `plugin.sse.close`：调用本插件的 `/api` 与 SSE；
  - `display.open` / `display.getUrl` / `clipboard.copy`：一键弹出独立无操作栏的 `Munus.Desktop --display` 副屏窗口或复制本机只读投屏链接；
  - `munus.getContext` / `munus.getTimeline` / `munus.getRounds` / `munus.listMessages` / `munus.publishMessage`：按清单声明的 `munusDataScopes` 访问当前已登录 Munus 会议的信息数据。
