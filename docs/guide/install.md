# 下载与安装

准备会议资料、参加会议或担任主席，请下载**桌面端**。只有自建会议服务的人需要[服务端](../deployment/)。

<!--@include: ../_downloads.md-->

## 选择安装包

- **Windows**　运行 x64 安装程序。桌面窗口需要 WebView2 运行时。
- **macOS**　在「关于本机」中查看芯片。M 系列选择 Apple 芯片版，Intel 处理器选择 Intel 版。打开 PKG，按提示安装。
- **Linux**　准备 GTK 3、WebKitGTK 4.1、libnotify 和 FUSE。在下载目录为 AppImage 添加执行权限，以下以 x64 为例。ARM64 用户请替换文件名中的架构。

```bash
chmod +x Munus-Desktop-*-linux-x64.AppImage
```

双击刚下载的 AppImage 启动。所有平台的桌面安装包都已包含 Node.js。

## 第一次启动

只需处理文件时，可以跳过登录，选择模型后[开始本地对话](../assistant/)。收到会议邀请后，先向主办方确认会议服务器地址，再[登录并加入会议](../delegate/)。

## 切换会议服务器

正式版默认使用 `https://mun.bearingwall.top`。如果主办方提供了自己的地址，请在登录前完成切换。

1. 打开侧栏「更多 → 会议服务器设置」。
2. 填写可信的 HTTPS 地址，不附加 `/api` 路径。本机试运行可填 `http://127.0.0.1:5073`。
3. 点击「测试连接」。确认正常后保存，退出并重新打开 Munus，再登录该服务器的账号。

要切回默认服务，点击「恢复默认」并保存。若地址只读，请检查环境变量 `MUNUS_SERVER_URL` 和 `Munus__ServerUrl`。前者优先，两者均优先于界面设置。
