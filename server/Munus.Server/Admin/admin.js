const $ = selector => document.querySelector(selector)
const main = $('#console')
const login = $('#login')
const editor = $('#editor')
const dialog = $('dialog')
const results = $('#results')
const search = $('#search')
const scope = $('#scope')
const workspace = $('#workspace')
const actor = $('#actor')
const action = $('#action')
const titles = { meetings: '会议目录', users: '用户目录', plugins: '插件管理', audit: '日志审计' }
const instanceActions = {
  'administrator.login': '管理员登录', 'administrator.logout': '管理员退出',
  'account.created': '创建用户', 'conference.created': '创建会议', 'conference.owner-transferred': '移交会议所有权',
  'member.assigned': '分配成员', 'member.moved': '调动成员', 'plugin.enabled': '启用插件', 'plugin.disabled': '停用插件',
}
const conferenceActions = {
  'timeline.setTime': '设定模拟时间', 'timeline.setRate': '调整时间流速', 'timeline.pause': '暂停时间轴', 'timeline.resume': '恢复时间轴',
  'instruction-template.published': '发布指令模板', 'instruction-template.archived': '归档指令模板',
  'instruction-template.default': '设置默认指令模板', 'message-tag.created': '新建消息标签',
  'message-tag.renamed': '修改消息标签', 'message-tag.archived': '归档消息标签',
  'message-template.created': '新建消息模板', 'message-template.updated': '编辑消息模板', 'message-template.archived': '归档消息模板',
  'conference.created': '创建会议', 'conference.owner-transferred': '移交会议所有权',
  'round.plan-published': '发布回合计划', 'round.start': '启动回合计划', 'round.advance': '推进回合', 'round.finish': '结束回合计划',
  'round.pause': '暂停回合倒计时', 'round.resume': '恢复回合倒计时', 'round.extend': '回合加时', 'round.auto-advanced': '自动推进回合',
  'round.exitLoop': '跳出回合循环', 'round.started': '开始会期', 'instruction.submitted': '提交指令', 'instruction.resubmitted': '重新提交指令',
  'instruction.submission-paused': '暂停指令提交', 'instruction.submission-resumed': '恢复指令提交',
  'instruction.reviewed': '批改指令', 'message.published': '发布消息', 'message.revoked': '撤回消息',
  'registration.removed': '删除报名材料', 'registration.analyzed': '分析报名数据',
  'registration.enabled': '启用报名', 'registration.disabled': '停用报名', 'registration.saved': '保存报名草稿',
  'registration.published': '发布报名表', 'registration.reviewed': '审核报名', 'registration.exported': '导出报名名单',
  'registration.invited': '邀请报名人', 'registration.admitted': '为报名人开户',
  'member.registered': '批量注册代表', 'member.seat-changed': '更新席位', 'member.administrator-changed': '变更管理员身份',
  'member.joined': '加入会议', 'member.assigned': '分配成员', 'member.moved-in': '调入成员', 'member.moved-out': '调出成员',
  'member.group-added': '加入用户组', 'member.group-removed': '移出用户组', 'group.created': '创建用户组',
  'group.updated': '更新用户组', 'group.deleted': '删除用户组', 'invitation.created': '创建邀请', 'invitation.revoked': '撤销邀请',
}
const sources = { ui: '桌面端', agent: 'Agent', admin: '系统管理', api: 'API', system: '系统' }

let session, directory, page, save
let users = new Map(), meetings = new Map(), joined = new Map(), counts = new Map()
let pages = []
let revision = 0

function element(tag, text = '') {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

function options(select, first, list) {
  const value = select.value
  select.replaceChildren(new Option(first, ''), ...Array.from(list, ([id, name]) => new Option(name, id)))
  select.value = value
  if (select.selectedIndex < 0) select.selectedIndex = 0
}

async function request(path, method = 'GET', body) {
  const headers = { 'X-Munus-Client': 'ui' }
  if (session) headers.Authorization = 'Bearer ' + session.accessToken
  if (sessionStorage.adminWindow) headers['X-Munus-Window'] = sessionStorage.adminWindow
  if (body) headers['Content-Type'] = 'application/json'
  const active = session
  const response = await fetch('/api/v1/' + path, {
    method, headers, body: JSON.stringify(body), cache: 'no-store',
  })
  if (response.status === 204) return
  const data = await response.json().catch(() => null)
  if (response.ok) return data
  if (response.status === 401) {
    if (active && active === session) signedOut('登录已过期，请重新登录。')
    throw Error('用户名或密码错误。')
  }
  if (response.status === 429) throw Error('尝试次数过多，请稍后再试。')
  if (response.status === 403) throw Error(data?.title || '没有操作权限。')
  throw Error(Object.values(data?.errors ?? {}).flat()[0] || data?.title || '操作失败，请刷新后重试。')
}

function signedOut(message = '') {
  revision++
  session = directory = save = null
  users.clear(); meetings.clear(); joined.clear(); counts.clear()
  delete sessionStorage.adminWindow
  dialog.close()
  for (const node of [results, $('#fields'), workspace, actor, action]) node.replaceChildren()
  main.hidden = $('#operator').hidden = true
  $('#operator strong').textContent = ''
  login.reset()
  login.hidden = false
  $('#login [role=alert]').textContent = message
  login.elements.username.focus()
}

async function signedIn(data) {
  session = data
  if (!data.user.isInstanceAdministrator) {
    await request('auth/logout', 'POST').catch(() => {})
    signedOut('此账号没有系统管理权限。')
    return
  }
  login.reset()
  login.hidden = true
  main.hidden = $('#operator').hidden = false
  $('#operator strong').textContent = data.user.username
  navigate()
}

$('#server').textContent = location.host
login.onsubmit = async event => {
  event.preventDefault()
  const button = $('#login button')
  button.disabled = true
  $('#login [role=alert]').textContent = ''
  try {
    if (crypto.randomUUID) sessionStorage.adminWindow = crypto.randomUUID()
    await signedIn(await request('auth/login', 'POST', Object.fromEntries(new FormData(login))))
  } catch (error) {
    signedOut(error.message)
  } finally { button.disabled = false }
}

$('#logout').onclick = async () => {
  try { await request('auth/logout', 'POST'); signedOut() }
  catch { if (session) $('#notice').textContent = '未能退出登录，请重试。' }
}

function navigate() {
  if (!session) return
  dialog.close()
  const hash = location.hash.slice(1)
  page = Object.hasOwn(titles, hash) ? hash : 'meetings'
  document.title = titles[page] + ' · Munus'
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + page) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  $('#console h1').textContent = titles[page]
  const directoryPage = page === 'meetings' || page === 'users'
  if (page === 'plugins') $('.title').append($('#refresh'))
  else $('.tools').append($('#refresh'))
  $('.tools').hidden = page === 'plugins'
  search.hidden = $('#create').hidden = !directoryPage
  $('#create').textContent = page === 'meetings' ? '创建会议' : '创建用户'
  search.placeholder = page === 'meetings' ? '搜索会议名称' : '搜索用户名'
  search.setAttribute('aria-label', search.placeholder)
  search.value = actor.value = action.value = ''
  scope.value = 'instance'
  workspace.value = page === 'users' ? history.state?.workspaceId ?? '' : ''
  workspace.hidden = page !== 'users'
  actor.hidden = action.hidden = page !== 'audit'
  scope.hidden = true
  refresh()
}
window.onhashchange = navigate

async function refresh() {
  const version = ++revision
  $('#notice').textContent = ''
  $('#create').disabled = true
  $('#pagination').hidden = true
  results.textContent = '正在读取…'
  try {
    const data = await request('admin/directory')
    if (version !== revision) return
    directory = data
    users = new Map(data.users.map(u => [u.id, u.username]))
    meetings = new Map(data.workspaces.map(w => [w.id, w.name]))
    counts.clear(); joined.clear()
    for (const m of data.memberships) {
      counts.set(m.workspaceId, (counts.get(m.workspaceId) ?? 0) + 1)
      if (!joined.has(m.userId)) joined.set(m.userId, [])
      joined.get(m.userId).push(m.workspaceId)
    }
    $('a[href="#meetings"] small').textContent = meetings.size
    $('a[href="#users"] small').textContent = users.size
    options(workspace, '所有会议', meetings)
    $('#create').disabled = false
    if (page === 'users' || page === 'meetings') return renderDirectory()
    const plugins = await request('admin/plugins')
    if (version !== revision) return
    if (page === 'plugins') return renderPlugins(plugins)
    scope.hidden = !plugins.some(plugin => plugin.key === 'conference-audit' && plugin.enabled)
    if (scope.hidden) scope.value = 'instance'
    options(actor, '全部操作账号', users)
    loadAudit(true)
  } catch (error) {
    if (version === revision) { results.replaceChildren(); $('#notice').textContent = error.message }
  }
}

function table(labels, rows) {
  const table = element('table')
  const head = table.createTHead().insertRow()
  for (const label of labels) head.append(element('th', label))
  const body = table.createTBody()
  for (const values of rows) {
    const row = body.insertRow()
    for (const [index, value] of values.entries()) {
      const cell = row.insertCell()
      cell.dataset.label = labels[index]
      cell.append(value)
    }
  }
  results.replaceChildren(table)
  if (!rows.length) results.append(element('p', '没有符合条件的记录。'))
}

function button(label, onClick) {
  const node = element('button', label)
  node.onclick = onClick
  return node
}

function renderDirectory() {
  if (!directory) return
  const match = text => text.toLowerCase().includes(search.value.trim().toLowerCase())
  if (page === 'meetings') {
    table(['会议名称', '所有者', '成员数', '操作'], directory.workspaces.filter(w => match(w.name)).map(w =>
      [w.name, users.get(w.ownerId), counts.get(w.id) ?? 0, button('查看成员', () => {
        history.pushState({ workspaceId: w.id }, '', '#users')
        navigate()
      })]))
  } else {
    table(['用户名', '加入的会议', '账号类型', '操作'], directory.users
      .filter(u => match(u.username) && (!workspace.value || joined.get(u.id)?.includes(workspace.value)))
      .map(u => {
        const adjust = button('调整会议', () => placement(u))
        adjust.disabled = !meetings.size
        return [u.username, joined.get(u.id)?.map(id => meetings.get(id)).join('、') || '尚未加入会议',
          u.isInstanceAdministrator ? '系统管理员' : '普通用户', adjust]
      }))
  }
}

function renderPlugins(plugins) {
  const names = new Map(plugins.map(p => [p.key, p.name]))
  table(['插件', '功能与依赖', '当前状态', '操作'], plugins.map(plugin => {
    const label = plugin.enabled ? '停用' : '启用'
    const name = element('strong', plugin.name)
    name.append(element('small', plugin.key + (plugin.external ? ' · v' + plugin.version : ' · 内置')))
    const details = element('div', plugin.description)
    if (plugin.minServerVersion) details.append(element('small', '最低服务端版本：' + plugin.minServerVersion))
    if (plugin.dependencies.length) details.append(element('small', '前置插件：' + plugin.dependencies.map(id => names.get(id)).join('、')))
    if (plugin.blockedReason) details.append(element('small', plugin.blockedReason))
    const toggle = button(label, () => {
      openEditor(label + '「' + plugin.name + '」', label, () =>
        request('admin/plugins/' + encodeURIComponent(plugin.key), 'PUT', { enabled: !plugin.enabled }))
      $('#fields').append(element('p', plugin.description), element('p', '更改对整台服务器立即生效。'))
    })
    toggle.disabled = !!plugin.blockedReason
    return [name, details, plugin.enabled ? '已启用' : '已停用', toggle]
  }))
}

const size = 30
async function loadAudit(reset = false) {
  if (reset) pages = []
  const version = ++revision
  const conferences = scope.value === 'conferences'
  workspace.hidden = !conferences
  options(action, '全部操作类型', Object.entries(conferences ? conferenceActions : instanceActions))
  const params = new URLSearchParams({ limit: size + 1 })
  if (actor.value) params.set('actorId', actor.value)
  if (action.value) params.set('action', action.value)
  if (conferences && workspace.value) params.set('workspaceId', workspace.value)
  if (pages.length) params.set('beforeId', pages.at(-1))
  $('#notice').textContent = ''
  $('#pagination').hidden = true
  results.textContent = '正在读取…'
  try {
    const rows = await request('admin/audit' + (conferences ? '/conferences' : '') + '?' + params)
    if (version !== revision) return
    const headers = ['时间', '操作账号', '操作类型', '对象']
    if (conferences) headers.push('会议', '来源')
    table(headers, rows.slice(0, size).map(e => {
      const row = [new Date(e.occurredAt).toLocaleString('zh-CN', { hour12: false }),
        users.get(e.actorId) ?? e.actorId ?? '系统', conferenceActions[e.action] ?? instanceActions[e.action] ?? e.action]
      if (!conferences) return [...row, e.target]
      const target = e.targetType === 'member' ? users.get(e.targetId) : meetings.get(e.targetId)
      return [...row, target ?? e.targetId, meetings.get(e.conferenceId), sources[e.source] ?? e.source]
    }))
    $('#pagination').hidden = !pages.length && rows.length <= size
    $('#pagination span').textContent = '第 ' + (pages.length + 1) + ' 页'
    $('#prev').disabled = !pages.length
    $('#next').disabled = rows.length <= size
    $('#next').onclick = () => { pages.push(rows[size - 1].id); loadAudit() }
    $('#prev').onclick = () => { pages.pop(); loadAudit() }
  } catch (error) {
    if (version === revision) { results.replaceChildren(); $('#notice').textContent = error.message }
  }
}
$('#refresh').onclick = refresh
search.oninput = renderDirectory
workspace.onchange = () => page === 'users' ? renderDirectory() : loadAudit(true)
actor.onchange = action.onchange = () => loadAudit(true)
scope.onchange = () => { action.value = ''; workspace.value = ''; loadAudit(true) }

function openEditor(title, submit, onSave) {
  $('#fields').replaceChildren()
  $('#dialog-title').textContent = title
  $('#editor [role=alert]').textContent = ''
  $('#save').textContent = submit
  save = onSave
  // Build all fields before the browser chooses the initial focus.
  queueMicrotask(() => dialog.showModal())
}

function field(label, name, type = 'text') {
  const wrapper = element('label', label)
  const node = element(type === 'select' ? 'select' : 'input')
  node.name = name
  node.required = true
  if (type !== 'select') {
    node.type = type
    node.maxLength = type === 'password' ? 256 : page === 'users' ? 64 : 100
    node.autocomplete = type === 'password' ? 'new-password' : 'off'
  }
  wrapper.append(node)
  $('#fields').append(wrapper)
  return node
}

$('#create').onclick = () => {
  if (page === 'meetings') {
    openEditor('创建会议', '创建会议', data => request('admin/workspaces', 'POST', data))
    field('会议名称', 'name')
    const owner = field('会议所有者', 'ownerId', 'select')
    options(owner, '选择所有者', users)
    owner.value = session.user.id
  } else {
    openEditor('创建用户', '创建用户', data => request('admin/users', 'POST', data))
    field('用户名', 'username')
    field('密码', 'password', 'password')
  }
}

function placement(user) {
  openEditor('调整会议 · ' + user.username, '加入会议', data =>
    request('admin/users/' + user.id + '/placement', 'POST', data))
  const from = field('来源会议', 'fromWorkspaceId', 'select')
  const to = field('目标会议', 'toWorkspaceId', 'select')
  const successor = field('来源会议的接任所有者', 'successorId', 'select')
  const warning = element('p', '移动后，用户将失去来源会议的访问权限。已提交的指令和消息保留在原会议。')
  $('#fields').append(warning)
  const ids = joined.get(user.id) ?? []
  from.required = false
  options(from, '直接加入，保留现有会议', ids.map(id => [id, meetings.get(id)]))
  from.onchange = () => {
    const movingOwner = directory.workspaces.some(w => w.id === from.value && w.ownerId === user.id)
    const targets = [...meetings].filter(([id]) => from.value ? id !== from.value : !ids.includes(id))
    to.value = successor.value = ''
    options(to, targets.length ? '选择会议' : '没有可选的目标会议', targets)
    successor.disabled = successor.parentElement.hidden = !movingOwner
    const candidates = [...users].filter(([id]) => id !== user.id && joined.get(id)?.includes(from.value))
    options(successor, candidates.length ? '选择现有成员' : '请先为来源会议添加其他成员', candidates)
    warning.hidden = !from.value
    $('#save').textContent = from.value ? '移动成员' : '加入会议'
  }
  from.onchange()
}

$('#cancel').onclick = () => dialog.close()
dialog.oncancel = event => { if ($('#save').disabled) event.preventDefault() }
dialog.onclose = () => { $('#fields').replaceChildren(); save = null }
editor.onsubmit = async event => {
  event.preventDefault()
  if ($('#save').disabled) return
  $('#save').disabled = $('#cancel').disabled = true
  const data = Object.fromEntries(new FormData(editor))
  if (data.fromWorkspaceId === '') data.fromWorkspaceId = null
  try {
    await save(data)
    dialog.close()
    refresh()
  } catch (error) {
    $('#editor [role=alert]').textContent = error.message
  } finally {
    $('#save').disabled = $('#cancel').disabled = false
  }
}

if (sessionStorage.adminWindow) {
  try { await signedIn(await request('auth/resume', 'POST')) }
  catch { signedOut('请重新登录。') }
} else signedOut()
