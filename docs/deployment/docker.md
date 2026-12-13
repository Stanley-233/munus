# 使用 Docker Compose
以下示例复用[启动会议服务](./)时初始化的数据。把解压后的程序放到 `compose.yaml` 旁的 `app/` 下，确保容器用户能读取程序、写入数据目录。先停止原来的服务。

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

启动成功后，可在本机访问 `http://127.0.0.1:5073/api/health`。要让外部代表接入，请[配置 HTTPS](./https)。
