# 下载与安装

代表和学团用的是同一个桌面端。按电脑的操作系统和处理器选择安装包即可。要搭建自己的服务，请到[会议服务部署页](../deployment/)下载服务端。

<!--@include: ../_downloads.md-->

## Windows

1. 下载 x64 版 EXE 文件，双击运行。
2. 按安装程序的提示完成安装。打开 Munus，看到左下角的【登录】就可以[登录工作台](./login)了。

如果窗口无法显示，请检查电脑上是否安装了 WebView2 运行时。

## macOS

1. 打开苹果菜单里的【关于本机】。M 系列芯片选 Apple 芯片版，Intel 处理器选 Intel 版。
2. 双击下载好的 PKG 文件，按提示安装，再从【应用程序】打开 Munus。

## Linux

1. 按处理器架构下载 x64 或 ARM64 版 AppImage。系统需要 GTK 3、WebKitGTK 4.1、libnotify 和 FUSE。
2. 在下载目录打开终端，给文件添加执行权限。以下以 x64 为例，ARM64 请将文件名中的 `x64` 换成 `arm64`。

```bash
chmod +x Munus-Desktop-*-linux-x64.AppImage
```

3. 双击下载的 AppImage 启动。

如果主办方另发了服务器地址，请在第一次登录前[切换会议服务器](./server)。要使用内置 AI 助手，请先[配置模型与 API 密钥](./models)。
