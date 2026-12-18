# 会议服务启动与管理

## 启动服务

在 [GitHub Releases](https://github.com/Stanley-233/munus/releases) 下载对应架构的 `Munus-Server` 包。Linux x64 与 arm64 分别提供自包含的 tar.gz。解压并进入包目录，将 `Munus__DataDirectory` 指向持久目录，通过 `ASPNETCORE_URLS` 设置监听地址后启动 `./Munus.Server`。Linux 目标使用 glibc，需安装系统的 ICU、OpenSSL 等 .NET 运行时原生依赖。升级时停止服务，备份数据目录，用新版程序和同一数据目录重新启动。

提供 `-fdd` 包的版本也可复用已安装的 ASP.NET Core 10 运行时。用 `dotnet --list-runtimes` 确认目标架构有 `Microsoft.AspNetCore.App` 和 `Microsoft.NETCore.App` 10.0.x。解压匹配平台的 `-fdd` 包，在包目录运行 `dotnet Munus.Server.dll`，数据目录和监听地址配置与自包含版相同。容器部署 FDD 包时使用 ASP.NET Core 10 运行时镜像，宿主机的运行时不会自动进入容器。

在仓库根目录运行 `dotnet run --project server/Munus.Server`，也可使用 Rider 的 `Munus.Server: http` 配置。开发配置监听 `http://127.0.0.1:5073`，用 `Invoke-RestMethod http://127.0.0.1:5073/api/health` 检查服务。[启动配置](Properties/launchSettings.json)

服务启动时在当前用户的本地应用数据目录 `Munus/Server` 下创建或打开 `munus.db` 并执行 EF Core 迁移。设置 `Munus__DataDirectory` 可指定其他目录。[宿主入口](Program.cs)

## 初始化实例管理员

在同一个 PowerShell 7.1+ 终端设置下列环境变量并启动服务。使用尚未注册的用户名，密码长度为 1–256 个字符。

```powershell
$env:Munus__Bootstrap__Username = 'admin'
$env:Munus__Bootstrap__Password = Read-Host 'Munus 管理员密码' -MaskInput
dotnet run --project server/Munus.Server
```

只要数据库中还没有实例管理员，就可以在下次启动时初始化，即使已有普通账号。数据库已有实例管理员时，服务会跳过初始化，部署环境可移除这两个变量。浏览器打开 [系统管理](http://127.0.0.1:5073/admin/) 后使用实例管理员账号登录。[初始化逻辑](../Munus.Identity/IdentityModule.cs)

后台页面位于 [Admin](Admin/)，作为嵌入资源随服务发布，修改后重新构建 Server。反向代理需转发 `/admin`、`/admin/*` 与 `/api/*`。实例管理 API 统一校验实例管理员权限，详见[工作区管理](../Munus.Workspaces/AGENTS.md#实例管理)。

## 批量注册额度

`Munus__Registration__DailyLimitPerUser` 控制每个操作账号在所有会议中滚动 24 小时内能批量注册的代表总数，默认 500，设为 0 可关闭批量注册。每次最多 100 人，预览不消耗额度。

## 目录插件

启动时扫描程序目录下的 `plugins/*/plugin.json`，按依赖顺序加载。目录变更后重启。清单、入口、发布和验证步骤见[插件开发](../../docs/development/plugins.md)。构建随附【文件】、【附件】和【会议报名】。后台先启用【文件】，再按需启用其余两项。消息和指令附件保存在数据目录的 `attachments/`，上传需允许至少 11 MB 请求体。禁止公开映射数据目录。

## 会议报名

后台【插件管理】可启用[会议报名](../../plugins/registration/README.md)。公开收表页面位于 `/apply/{publicId}`，请转发 `/apply/*` 和 `/api/*`，并为附件上传预留至少 11 MB 的请求体大小。空白表和报名附件存放在数据目录下的 `registration/`。禁止将此目录映射为公开静态资源。停服后备份整个数据目录。

## 查看 API

开发环境提供 [Scalar 交互文档](http://127.0.0.1:5073/scalar) 和 [OpenAPI JSON](http://127.0.0.1:5073/openapi/v1.json)。在 Scalar 中使用登录响应的 `accessToken` 进行 Bearer 授权。

宿主将会议业务路由挂在已校验成员资格的工作区路由组下。账号会话、工作区管理和会议业务的入口见[后端开发](../AGENTS.md)。
