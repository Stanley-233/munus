# 配置 HTTPS

若 Caddy 运行在宿主机上，将下例域名替换为已解析到服务器的域名。若 Caddy 也在容器内，请让两个容器加入同一网络，使用 `munus:8080` 作为上游。

```text
meet.example.org {
    header Cache-Control "no-store"
    reverse_proxy 127.0.0.1:5073
}
```

对外开放前确认是否接受公开注册。通过域名访问 `/api/health` 验证后，将 HTTPS 地址发给参会者。

实例管理员通过 `https://meet.example.org/admin/` 登录后台。如果反向代理只转发了 `/api/`，还需要转发 `/admin` 和 `/admin/*`。需要限制管理来源时，请同时限制后台网页与 `/api/v1/admin/*` 管理接口。
