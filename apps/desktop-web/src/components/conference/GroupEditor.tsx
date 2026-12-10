import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { GroupResponse, PermissionCatalogResponse } from '../../api/types.ts'

export function GroupEditor({ group, catalog, busy, onBack, onSave }: {
  group: GroupResponse | null; catalog: PermissionCatalogResponse; busy: boolean
  onBack: () => void; onSave: (name: string, keys: string[]) => void
}) {
  const [name, setName] = useState(group?.name ?? '')
  const [selected, setSelected] = useState<string[]>(group?.permissionKeys ?? [])
  const [nameError, setNameError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  const permissions = catalog.permissions.map(permission =>
    permission.key === 'workspace.invitations.manage' && permission.name === 'Manage invitations'
      ? { ...permission, name: '管理邀请', description: '创建、查看和撤销本会议的邀请。' } : permission)
  const legacy = (group?.permissionKeys ?? []).filter(key => !permissions.some(p => p.key === key))

  return <div className="roster-editor">
    <button type="button" className="roster-back meeting-text-button" disabled={busy} onClick={onBack}>
      <ArrowLeft size={16} />成员与用户组</button>
    <div className="meeting-title"><h1>{group ? `编辑用户组 · ${group.name}` : '新建用户组'}</h1></div>
    <form className="meeting-form" onSubmit={event => {
      event.preventDefault()
      if (!name.trim()) { setNameError('请输入用户组名称。'); input.current?.focus(); return }
      onSave(name.trim(), [...selected].sort())
    }}>
      <label>用户组名称<input ref={input} maxLength={100} required value={name} disabled={busy}
        aria-invalid={nameError ? true : undefined} data-testid="group-name-input"
        onChange={e => { setName(e.target.value); setNameError('') }} /></label>
      {nameError && <p role="alert">{nameError}</p>}
      {catalog.bundles.length > 0 && <section className="roster-editor-section"><h2>推荐权限组合</h2>
        {catalog.bundles.map(bundle => <div className="roster-bundle" key={bundle.key}>
          <div><strong>{bundle.name}</strong><p>{bundle.description}</p></div>
          <button type="button" className="meeting-secondary" disabled={busy}
            data-testid={`apply-bundle-${bundle.key}`}
            onClick={() => setSelected([...new Set([...bundle.permissionKeys, ...selected.filter(key => legacy.includes(key))])])}>
            采用组合</button></div>)}
      </section>}
      <section className="roster-editor-section"><h2>组内权限</h2>
        {permissions.concat(legacy.map(key => ({ key, name: '历史权限', description: key }))).map(permission =>
          <label className="roster-permission" key={permission.key}>
            <input type="checkbox" checked={selected.includes(permission.key)} disabled={busy}
              data-testid={`perm-checkbox-${permission.key}`} onChange={e => {
                setSelected(e.target.checked ? [...selected, permission.key] : selected.filter(key => key !== permission.key))
              }} /><span><strong>{permission.name}</strong><small>{permission.description}</small></span>
          </label>)}
        {!permissions.length && !legacy.length && <p className="meeting-muted">当前没有可分配的权限。</p>}
      </section>
      <div className="munus-row-end"><button type="button" className="meeting-secondary" disabled={busy} onClick={onBack}>取消</button>
        <button type="submit" className="meeting-primary" disabled={busy} data-testid="save-group-submit">
          {busy ? '保存中…' : group ? '保存更改' : '创建用户组'}</button></div>
    </form>
  </div>
}
