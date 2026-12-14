# 启动会议服务

会议服务保存账号、会议和指令。只想参会时，直接[安装桌面端](../guide/install)即可。以下示例在 Linux 上运行单个实例，使用 SQLite 持久化。

## 选择服务端包

按系统和处理器架构下载服务端包，解压到独立目录。进入包含 `Munus.Server.dll` 的目录后，再执行下方的命令。

<!--@include: ../_server-downloads.md-->

- **自包含版**自带 .NET，Linux 仍需 glibc、ICU、OpenSSL 等系统库。
- **精简版**文件名带 `-fdd`。请用 `dotnet --list-runtimes` 检查是否已安装 10.0.x 的 `Microsoft.AspNetCore.App` 和 `Microsoft.NETCore.App`。表中横线表示该版本没有提供精简包。

## 初始化管理员

首次启动前设置独立数据目录和管理员凭据。以下 Bash 示例只监听本机，密码输入时不回显。

```bash
export Munus__DataDirectory="$HOME/munus-data"
export ASPNETCORE_URLS=http://127.0.0.1:5073
export Munus__Bootstrap__Username=admin
read -rs -p '管理员密码：' Munus__Bootstrap__Password
export Munus__Bootstrap__Password
./Munus.Server
```

精简版请将最后一行替换成 `dotnet Munus.Server.dll`。另开终端执行：

```bash
curl -fsS http://127.0.0.1:5073/api/health
```

应返回 `{"status":"ok"}`。在服务器本机用浏览器打开 [管理后台](http://127.0.0.1:5073/admin/)，使用管理员账号登录并检查[用户目录](../admin/)。后台随 Munus.Server 启动，无需安装桌面端或另开端口。

已有管理员时服务会跳过初始化。首次登录验证后停止服务，执行下列命令，随后以相同的数据目录和监听地址重新启动。

```bash
unset Munus__Bootstrap__Username Munus__Bootstrap__Password
```

需要长期运行时，可以用 [Docker Compose](./docker) 管理服务，并[配置 HTTPS](./https)。
