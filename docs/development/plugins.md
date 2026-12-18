# 插件开发

服务端启动时读取 `plugins/` 下每个子目录的 `plugin.json`，检查版本和依赖，再加载入口 DLL。官方包中的【文件】、【附件】与【会议报名】也走这条路径。开发新插件无需修改服务端入口或重新编译宿主。

## 安装已编译的插件 {#deploy}

先确认服务端支持目录插件。安装会议报名时，需要同时安装它的前置插件【文件】。

```text
Munus.Server.dll
plugins/
├── file/
│   ├── plugin.json
│   └── Munus.File.dll
└── registration/
    ├── plugin.json
    └── Munus.Registration.dll
```

1. 如果【插件管理】已列出目标插件，直接[启用](../admin/plugins)即可。新增或升级文件时，先停服并[备份程序和数据](../deployment/upgrade)。
2. 把插件文件夹放进 **`Munus.Server.dll` 同级的 `plugins/`**。不要放进数据库目录。升级时替换整个插件文件夹，把旧副本移到扫描目录之外。使用容器时，可把单个插件目录只读挂载到对应位置，挂载整个 `plugins/` 会遮住包内已有的插件。
3. 重启服务，进入【系统管理】→【插件管理】，核对插件 ID、名称和版本，再按依赖顺序启用。插件目录变动需要重启，后台启停立即生效。
4. 如果插件没有出现，检查启动日志。缺失清单、版本不兼容、入口 DLL 无效、前置缺失或存在循环依赖时，服务端跳过对应插件和依赖它的插件。多个目录声明同一 ID 时会跳过这些副本，内置插件优先保留。

::: warning 只安装可信插件
插件和服务端在同一进程中运行。后台开关限制业务接口，插件即使停用也会在启动时执行注册和初始化代码。要完全停止加载，请停服，将整个插件目录移出 `plugins/` 再启动。
:::

## 客户端查询已安装插件

登录后调用 `GET /api/v1/plugins` 或桌面端的 `await client.listPlugins()`，无需选择会议或具备管理员权限。返回数组包含所有成功加载的插件，包括已停用的插件。加载失败的目录不会出现在列表中。

每项包含 `id`、`name`、`description`、`version`、`external` 和 `enabled`。目录插件的 `external` 为 `true`，内置插件的 `version` 为 `null`。

```ts
const plugins = await client.listPlugins()
const registration = plugins.find(plugin => plugin.id === 'registration')
```

找不到 `registration` 表示服务器未加载会议报名。`registration.enabled` 只表示服务器是否启用该插件。本会是否开放报名、当前用户能否审核，仍需检查会议设置和权限。

## 编写 plugin.json

下面是随服务端分发的[报名插件清单](https://github.com/Stanley-233/munus/blob/main/plugins/registration/plugin.json)。每个目录都必须有自己的清单。

<<< ../../plugins/registration/plugin.json

| 字段 | 约定 |
| --- | --- |
| `id` | 必填。以小写英文字母或数字开头，后续可使用小写英文字母、数字、点、下划线和短横线，最多 128 个字符。它决定接口路径和数据库开关键，升级时保持不变。 |
| `name` | 必填。管理后台显示的名称。 |
| `version` | 必填。插件自身版本，使用三段数字。 |
| `minServerVersion` | 必填。最低服务端版本，按主、次、补丁版本逐段比较，等于该版本也能加载。 |
| `entryAssembly` | 当前目录只有一个 DLL 时可以省略。多个 DLL 时填写入口文件名，不含路径。 |
| `description` | 可选。说明用途和停用影响。 |
| `dependencies` | 可选。前置插件 ID 数组，可引用内置插件。默认空数组。 |

## 前置插件与停用限制

例如，名单统计插件在清单中声明 `"dependencies": ["registration"]`。服务端先加载会议报名，再加载名单统计。管理员也要先启用会议报名，才能启用名单统计。

**只要名单统计仍在已加载的依赖图上，会议报名就不能停用。** 即使先停用名单统计，也要将它的目录移出 `plugins/` 并重启服务，才能解除依赖。若有其他插件仍依赖会议报名，限制继续生效。后台会显示阻止操作的原因，直接调用管理接口也会收到 HTTP 409。

依赖声明控制加载顺序和开关，不会自动共享其他插件的私有程序集。插件升级后若新增尚未启用的前置插件，业务接口会被阻止，直至前置条件满足。

## 实现插件入口

使用 .NET 10 类库，引用 [Munus.Plugin.Hosting](https://github.com/Stanley-233/munus/tree/main/server/Munus.Plugin.Hosting)。入口 DLL 中提供一个公开、非抽象、有无参构造函数的 `IServerPlugin` 实现。宿主从清单注册插件信息，不需要再注册 `PluginDefinition`。

```csharp
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Routing;
using Munus.Plugin.Hosting;

public sealed class ExamplePlugin : IServerPlugin
{
    public void MapEndpoints(RouteGroupBuilder pages, RouteGroupBuilder api, RouteGroupBuilder workspace)
    {
        api.MapGet("/ping", () => new { ok = true });
    }
}
```

如果清单 ID 为 `example`，启用后登录用户可访问 `GET /api/v1/example/ping`。完整实现可参考[会议报名入口](https://github.com/Stanley-233/munus/blob/main/plugins/registration/RegistrationModule.cs)。

- `ConfigureServices` 在宿主构建前注册服务和权限。会议报名分别声明管理报名表和审核报名两项权限。
- `InitializeAsync` 在数据库迁移后运行。会议报名在这里把旧版附件迁移到数据目录。现有报名表结构与迁移仍由 `Munus.Persistence` 管理。
- `MapEndpoints` 接收三个已绑定实例开关的路由组。`pages` 从根路径开始，`api` 位于 `/api/v1/{id}`，两者默认要求登录，公开页和收表接口需显式调用 `AllowAnonymous()`。`workspace` 位于 `/api/v1/workspaces/{workspaceId}/{id}`，继承成员资格检查。敏感操作还需分别检查操作权限。
- 需要处理停用的插件可注册 `IPluginShutdown`。会议报名在开关更新的同一事务内撤下已发布的表单，保留材料。重新启用后需再次发布。

## 在插件界面用消息模板发战报

[消息模板](../chair/message-templates)是会议核心功能，插件无需声明额外依赖。以战斗结算界面为例，先用当前账号请求 `GET /api/v1/workspaces/{workspaceId}/message-templates`，让学团选择模板。按会议保存模板 ID，避免靠名称查找。列表返回每个模板的 `id`、`version`、`name`、`title` 和 `content`。

用户点击发送时，把结算结果按字段名传给原消息接口。下面的示例使用桌面工作台的 `MunusClient`，假设已选中【海战战报】。

```ts
await client.conference(workspaceId).publish({
  templateId: template.id,
  templateVersion: template.version,
  fieldValues: { 地点: battle.location, 胜方: battle.winner, 战况: battle.summary },
  audience: 'conference',
})
```

其他客户端用当前成员的 Bearer 令牌向 `POST /api/v1/workspaces/{workspaceId}/messages` 提交相同 JSON。发送需要【发布会议消息】权限。投递给指定席位时，改用 `audience: "recipients"`，并提交 `recipients: [{ userId }]`。不要同时提交手写标题和正文。

字段名区分大小写，支持 1–64 个汉字、英文字母、数字、下划线、点或连字符。编号占位符 `{1}` 对应键 `"1"`。字段值用字符串，服务端只替换一次。漏传字段返回 400。传入的版本已过期时返回 409，此时重新读取模板并核对战报。省略版本时使用发送时的最新模板。归档的模板返回 404。

## 在插件中使用文件服务

在清单中声明 `"dependencies": ["file"]`，项目引用 `Munus.Plugin.Hosting`。共享[文件契约](https://github.com/Stanley-233/munus/blob/main/server/Munus.Plugin.Hosting/IPluginFiles.cs)由宿主加载，具体实现由【文件】注册。业务插件无需打包 `Munus.File.dll`。

1. 实现 `IFileArea`，用自己的插件 ID 作为 `PluginId`。让 `Index` 返回本插件所有文件的 EF Core 查询，包含文件 ID、工作区 ID 和大小。即使文件当前对用户不可见，也应计入索引。
2. 在 `ConfigureServices` 中用 `services.AddScoped<MyFileArea>()` 注册，端点注入 `IPluginFiles<MyFileArea>`。用 `ReadFormAsync` 读取 multipart 表单中的 JSON 字段 `data` 和文件，用 `ReadDocumentAsync` 校验文件。
3. 在写事务中调用 `HasRoomAsync` 校验本批总大小，再用 `WriteAsync` 写入文件，将返回的 ID、文件名、大小和业务关联一同保存。删除记录前调用 `TrackRemoval`。请求结束时，文件服务查询已提交的索引，清理回滚或删除后没有关联的文件。
4. 下载前在业务插件内验证工作区、业务记录和文件归属，再调用 `Download`。文件服务不提供可绕过业务权限的通用下载地址。

可参考[附件插件](https://github.com/Stanley-233/munus/blob/main/plugins/attachments/AttachmentsPlugin.cs)。它复用消息和指令端点，按消息投递状态或指令批改权限检查访问。每个插件在每场会议中单独计算 256 MB 配额。

## 构建和验证

在[开发环境](./)的仓库根目录运行以下命令。服务端构建和发布时分别将 DLL 和清单复制到 `plugins/file/`、`plugins/attachments/`、`plugins/registration/`。

```bash
dotnet build server/Munus.Server
node --test tests/plugins.test.mjs
node --test tests/attachments.test.mjs
node --test tests/message-templates.test.mjs
node --test tests/registration.test.mjs
```

开发其他插件时，单独构建插件项目，将清单、入口 DLL 和所需私有依赖放入同一个目录。先用独立数据目录[启动测试实例](../deployment/)，验证未启用、已启用、缺少权限和依赖方仍存在时的行为，再部署到正式实例。
