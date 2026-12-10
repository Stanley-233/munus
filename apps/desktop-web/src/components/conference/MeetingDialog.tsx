import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function MeetingDialog({ title, onClose, children, busy = false, testId }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean; testId?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="meeting-dialog" aria-label={title} data-testid={testId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <header><h2>{title}</h2><button aria-label="关闭窗口" className="meeting-icon-button" onClick={onClose} disabled={busy}><X size={17} /></button></header>
    {children}
  </dialog>
}
