export const guide = {
  text: '开始使用', items: [
    { text: '下载与安装', link: '/guide/install' },
    { text: '配置模型与 API 密钥', link: '/guide/models' },
    { text: '注册账号', link: '/guide/register' },
    { text: '登录工作台', link: '/guide/login' },
    { text: '加入会议', link: '/guide/join' },
    { text: '更新桌面端', link: '/guide/help' },
  ],
}

const delegate = {
  text: '代表', items: [
    { text: '查找联合国文件', link: '/delegate/research' },
    { text: '查看会议概况', link: '/delegate/' },
    { text: '查看会议消息', link: '/delegate/messages' },
    { text: '提交指令', link: '/delegate/submit' },
    { text: '修改并重提指令', link: '/delegate/resubmit' },
  ],
}

const preparation = {
  collapsed: false,
  text: '学团 · 会前筹备', items: [
    { text: '创建会议', link: '/chair/' },
    { text: '分配用户组权限', link: '/chair/groups' },
    { text: '批量注册代表', link: '/chair/register' },
    { text: '邀请参会人员', link: '/chair/invite' },
    { text: '设置代表席位', link: '/chair/seat' },
  ],
}

const session = {
  collapsed: false,
  text: '学团 · 会议进行中', items: [
    { text: '调整模拟时间', link: '/chair/timeline' },
    { text: '控制回合进程', link: '/chair/rounds' },
    { text: '发布会议消息', link: '/chair/publish' },
    { text: '撤回消息', link: '/chair/revoke' },
    { text: '批改指令', link: '/chair/review' },
    { text: '暂停与恢复指令提交', link: '/chair/intake' },
  ],
}

const advanced = {
  collapsed: false,
  text: '学团 · 进阶', items: [
    { text: '设计指令模板', link: '/chair/templates' },
    { text: '用消息模板写战报', link: '/chair/message-templates' },
    { text: '编排回合计划', link: '/chair/plan' },
    { text: '用助手编辑会议', link: '/chair/agent' },
    { text: '设置消息标签', link: '/chair/tags' },
    { text: '查阅操作日志', link: '/chair/audit' },
  ],
}

const pluginOverview = { text: '概述', link: '/plugins/' }
const plugins = [{
  text: '附件', collapsed: false, items: [
    { text: '学团', collapsed: false, items: [
      { text: '发送附件与设置指令模板', link: '/plugins/attachments/chair' },
    ] },
    { text: '代表', collapsed: false, items: [
      { text: '下载与提交附件', link: '/plugins/attachments' },
    ] },
  ],
}, {
  text: '会议报名', collapsed: false, items: [
    { text: '学团', collapsed: false, items: [
      { text: '编辑并发布报名表', link: '/plugins/registration/publish' },
      { text: '审核报名与导出名单', link: '/plugins/registration/review' },
      { text: '为录取的代表办理入会', link: '/plugins/registration/admit' },
      { text: '用 AI 设计报名表', link: '/plugins/registration/design' },
      { text: '用 AI 统计志愿', link: '/plugins/registration/analyze' },
    ] },
    { text: '代表', collapsed: false, items: [
      { text: '填写报名表并上传材料', link: '/plugins/registration/apply' },
      { text: '收到录取通知后入会', link: '/plugins/registration/join' },
    ] },
  ],
}]

const admin = {
  collapsed: false,
  text: '系统管理员', items: [
    { text: '查看注册用户', link: '/admin/' },
    { text: '创建用户', link: '/admin/account' },
    { text: '查看会议成员', link: '/admin/members' },
    { text: '调整用户所属会议', link: '/admin/placement' },
    { text: '管理插件', link: '/admin/plugins' },
    { text: '查阅审计日志', link: '/admin/audit' },
  ],
}

const deployment = {
  collapsed: false,
  text: '服务部署', items: [
    { text: '启动会议服务', link: '/deployment/' },
    { text: '使用 Docker Compose', link: '/deployment/docker' },
    { text: '配置 HTTPS', link: '/deployment/https' },
    { text: '切换会议服务器', link: '/guide/server' },
    { text: '备份与升级', link: '/deployment/upgrade' },
  ],
}

const development = {
  collapsed: false,
  text: '开发参考', items: [
    { text: '运行开发环境', link: '/development/' },
    { text: '插件开发', link: '/development/plugins' },
    { text: '调试会议接口', link: '/development/debug' },
    { text: '维护手册', link: '/development/manual' },
    { text: 'API 参考', link: '/api/' },
  ],
}

export const about = {
  text: '关于', items: [
    { text: '项目介绍', link: '/about/' },
    { text: '契机', link: '/about/origin' },
    { text: '项目理念', link: '/about/philosophy' },
    { text: '更新日志', link: '/changelog' },
  ],
}

const chair = [preparation, session, advanced]
const operations = [deployment, admin, development]

const pluginChapter = { text: '插件', items: [pluginOverview] }
const pluginRoles = plugins.flatMap(plugin =>
  plugin.items.map(role => ({ text: plugin.text + ' · ' + role.text, items: role.items })))

export const contents = [delegate, ...chair, { ...pluginChapter, roles: pluginRoles }, ...operations]
export const chapters = [guide, delegate, ...chair, pluginChapter, ...pluginRoles, ...operations, about]

export const sidebar = {
  // VitePress 按前缀匹配，保留旧地址时让更具体的路径优先。
  '/guide/server': operations,
  '/guide/': [guide],
  '/delegate/': [delegate],
  '/chair/': chair,
  '/plugins/': [...pluginChapter.items, ...plugins],
  '/deployment/': operations,
  '/admin/': operations,
  '/development/': operations,
  '/api/': operations,
  '/about/': [about],
  '/changelog': [about],
}
