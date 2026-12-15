const $ = selector => document.querySelector(selector)
const endpoint = '/api/v1/registration/' + location.pathname.split('/').filter(Boolean).at(-1)
const form = $('form')
const status = $('#status')
const submit = $('form > button')
const error = $('[role=alert]')
const make = (tag, text) => {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  return node
}

function attachment(input) {
  input.type = 'file'
  input.accept = '.docx,.xlsx,.pdf,.png,.jpg,.jpeg'
  const picker = make('div')
  picker.className = 'attachment'
  const choose = make('label')
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(icon.namespaceURI, 'path')
  path.setAttribute('d', 'M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4')
  icon.append(path)
  const name = make('span')
  name.setAttribute('aria-live', 'polite')
  const change = make('span', '更换')
  const remove = make('button', '移除')
  remove.type = 'button'
  choose.append(icon, name, change, input)
  picker.append(choose, remove)
  const render = () => {
    const file = input.files[0]
    remove.hidden = change.hidden = !file
    picker.classList.toggle('selected', !!file)
    name.textContent = file?.name ?? '选择文件'
    if (file) {
      const size = file.size < 1048576 ? Math.ceil(file.size / 1024) + ' KB' : (file.size / 1048576).toFixed(1) + ' MB'
      name.append(make('small', size))
    }
    input.setCustomValidity(file && (!file.size || file.size > 5242880) ? '请选择非空且不超过 5 MB 的文件。' : '')
  }
  input.onchange = () => { render(); input.reportValidity() }
  remove.onclick = () => { input.value = ''; render(); input.focus() }
  render()
  return picker
}

function field(item) {
  const group = make('fieldset')
  const legend = make('legend', item.label)
  if (item.required) legend.append(make('b', ' *'))
  group.append(legend, make('p', item.description))
  if (item.kind === 'multiselect') {
    for (const choice of item.options) {
      const label = make('label')
      const box = make('input')
      box.type = 'checkbox'
      box.value = choice
      box.name = 'field-' + item.key
      label.append(box, choice)
      group.append(label)
    }
  } else {
    const input = make(item.kind === 'select' || item.kind === 'textarea' ? item.kind : 'input')
    input.name = 'field-' + item.key
    input.setAttribute('aria-label', item.label)
    input.required = item.required
    if (item.kind === 'select') {
      input.append(new Option('请选择', ''), ...item.options.map(o => new Option(o, o)))
    } else if (item.kind === 'file') {
      group.append(attachment(input), make('p', 'PDF、DOCX、XLSX、JPG 或 PNG。单个文件最多 5 MB，合计最多 10 MB。'))
    } else {
      input.maxLength = 5000
      if (item.kind === 'textarea') input.rows = 5
    }
    if (item.kind !== 'file') group.append(input)
  }
  $('#fields').append(group)
}

async function send(data) {
  const parts = new FormData(form)
  const body = new FormData()
  const values = Object.create(null)
  let total = 0
  for (const item of data.definition.fields) {
    const value = parts.get('field-' + item.key)
    if (item.kind === 'file') {
      if (!value?.name) continue
      total += value.size
      if (!value.size || value.size > 5242880 || total > 10485760) throw Error('文件为空或超出附件大小限制。')
      body.append(item.key, value)
    } else if (item.kind === 'multiselect') {
      values[item.key] = parts.getAll('field-' + item.key)
      if (item.required && !values[item.key].length) throw Error('请选择「' + item.label + '」。')
    } else values[item.key] = value
  }
  body.append('data', JSON.stringify({ version: data.version, values }))
  const response = await fetch(endpoint, { method: 'POST', body })
  if ([403, 404].includes(response.status)) throw Error('报名已关闭，请联系主办方。')
  if (response.status === 429) throw Error('提交过于频繁，请稍后再试。')
  const result = await response.json()
  if (!response.ok) throw Error(result.title || '请检查表单并重试。')
  form.hidden = true
  status.replaceChildren(make('h1', '报名已提交'), make('p', data.meeting),
    make('strong', '回执编号 ' + result.receipt), make('p', '请保存回执，等待主办方通知录取结果。'))
  status.hidden = false
  window.scrollTo(0, 0)
}

try {
  const response = await fetch(endpoint, { cache: 'no-store' })
  if (!response.ok) throw Error('报名尚未开放、已截止或链接无效，请联系主办方。')
  const data = await response.json()
  document.title = data.definition.title + ' · Munus'
  $('#meeting').textContent = data.meeting
  $('h1').textContent = data.definition.title
  $('#description').textContent = data.definition.description
  if (data.closesAt) $('#deadline').textContent = '截止时间（本地） ' + new Date(data.closesAt).toLocaleString('zh-CN')
  if (data.template) {
    const link = $('#template')
    link.href = endpoint + '/template'
    link.textContent = '下载空白表格 · ' + data.template
    link.hidden = false
  }
  for (const item of data.definition.fields) field(item)
  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.textContent = ''
    submit.disabled = true
    submit.textContent = '正在提交…'
    try { await send(data) }
    catch (err) { error.textContent = err.message }
    finally { submit.disabled = false; submit.textContent = '提交报名' }
  }
  status.hidden = true
  form.hidden = false
} catch (err) { status.textContent = err.message }
