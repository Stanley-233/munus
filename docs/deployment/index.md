# 部署会议服务

会议服务保存账号、会议和指令。只想参会时，直接[安装桌面端](../guide/install)即可。以下示例在 Linux 上运行单个实例，使用 SQLite 持久化。

## 选择服务端包

打开[下载表](../guide/install)，按操作系统和 CPU 架构选择 `Munus-Server`。解压到独立程序目录，进入包含 `Munus.Server.dll` 的目录。

| 版本 | 运行条件 | 启动命令 |
| --- | --- | --- |
| 自包含 | 自带 .NET，Linux 仍需 glibc、ICU、OpenSSL 等系统库 | `./Munus.Server` |
| 精简版（文件名含 `-fdd`） | 已安装 ASP.NET Core 10 运行时 | `dotnet Munus.Server.dll` |

精简版可用 `dotnet --list-runtimes` 检查。应同时看到 10.0.x 的 `Microsoft.AspNetCore.App` 和 `Microsoft.NETCore.App`。若下载表显示「本版未提供」，请选择自包含包。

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

精简版请替换最后一行。另开终端执行：

```bash
curl -fsS http://127.0.0.1:5073/api/health
```

应返回 `{"status":"ok"}`。桌面端[切换到本机地址](../guide/install#切换会议服务器)后，使用管理员账号登录并检查「系统管理」。

已有管理员时服务会跳过初始化。首次登录验证后停止服务，执行下列命令，随后以相同的数据目录和监听地址重新启动。

```bash
unset Munus__Bootstrap__Username Munus__Bootstrap__Password
```

## 使用 Docker Compose

以下示例复用上一步初始化的数据。把解压后的程序放到 `compose.yaml` 旁的 `app/` 下，确保容器用户能读取程序、写入数据目录。先停止上一步的服务。

```yaml
services:
  munus:
    image: mcr.microsoft.com/dotnet/runtime-deps:10.0-noble
    user: "${MUNUS_UID}:${MUNUS_GID}"
    working_dir: /app
    entrypoint: ["/app/Munus.Server"]
    environment:
      ASPNETCORE_URLS: http://0.0.0.0:8080
      Munus__DataDirectory: /data
      HOME: /data
    volumes:
      - ./app:/app:ro
      - ${HOME}/munus-data:/data
    ports:
      - "127.0.0.1:5073:8080"
    restart: unless-stopped
```

```bash
export MUNUS_UID=$(id -u) MUNUS_GID=$(id -g)
docker compose up -d
docker compose logs --tail 50
```

使用 FDD 时，把镜像换成 `mcr.microsoft.com/dotnet/aspnet:10.0-noble`，入口换成 `["dotnet", "Munus.Server.dll"]`。宿主机安装的运行时不会自动进入容器。

## 接入 HTTPS

若 Caddy 运行在宿主机上，将下例域名替换为已解析到服务器的域名。若 Caddy 也在容器内，请让两个容器加入同一网络，使用 `munus:8080` 作为上游。

```text
meet.example.org {
    header Cache-Control "no-store"
    reverse_proxy 127.0.0.1:5073
}
```

对外开放前确认是否接受公开注册。通过域名访问 `/api/health` 验证后，将 HTTPS 地址发给参会者。

## 备份与升级

1. 停止服务。Compose 部署可执行 `docker compose stop munus`。
2. 备份整个数据目录，包括 `munus.db` 和同目录中的相关文件。保留旧程序包。
3. 用新包替换程序目录，保留原数据目录。重启后服务会自动执行数据库迁移。
4. 检查健康接口和管理员登录，核对会议目录。回退时先停服，再一并恢复升级前的程序和数据。
