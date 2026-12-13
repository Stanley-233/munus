// Public presentation state shared with the separately loaded DSH client plugin.
// Credentials and the authenticated API client stay inside OnlineWorkspace.
export interface ConferenceSnapshot {
  unread?: number
  username: string
  isInstanceAdministrator: boolean
  workspace: { id: string; name: string; role: string } | null
}

let snapshot: ConferenceSnapshot | null = null
const listeners = new Set<() => void>()

export function publishConference(next: ConferenceSnapshot | null) {
  if (next && next.workspace?.id === snapshot?.workspace?.id && next.username === snapshot?.username)
    next.unread = snapshot.unread
  snapshot = next
  for (const notify of listeners) notify()
}

export function publishInboxCount(workspaceId: string, unread: number) {
  if (!snapshot || snapshot.workspace?.id !== workspaceId || snapshot.unread === unread) return
  snapshot = { ...snapshot, unread }
  for (const notify of listeners) notify()
}

export const accountEvent = 'munus:open-account'
export const logoutEvent = 'munus:logout'
export const adminEvent = 'munus:open-admin'
export const conferenceEvent = 'munus:open-conference'

// The desktop and the DSH plugin run separate React roots. Only the native
// layout targets and navigation action cross this boundary.
type MeetingLayout = {
  center: HTMLElement | null
  content: HTMLElement | null
  inChat: boolean
}
let layout: MeetingLayout = { center: null, content: null, inChat: true }
const layoutListeners = new Set<() => void>()
export const getMeetingLayout = () => layout
export function subscribeMeetingLayout(listener: () => void) {
  layoutListeners.add(listener)
  return () => { layoutListeners.delete(listener) }
}
function updateLayout(next: Partial<MeetingLayout>) {
  layout = { ...layout, ...next }
  for (const listener of layoutListeners) listener()
}
let navigate: ((business: boolean) => void) | null = null
export const showMeetingContent = (business: boolean) => navigate?.(business)

Object.assign(window, {
  munusConference: {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    openServerSettings: import.meta.env.PROD
      ? () => window.dispatchEvent(new Event('munus:server-settings'))
      : undefined,
    open: () => window.dispatchEvent(new Event(accountEvent)),
    logout: () => window.dispatchEvent(new Event(logoutEvent)),
    openAdmin: () => window.dispatchEvent(new Event(adminEvent)),
    openConference: () => window.dispatchEvent(new Event(conferenceEvent)),
    attachLayout(center: HTMLElement, select: (business: boolean) => void) {
      navigate = select
      updateLayout({ center })
      return () => { navigate = null; updateLayout({ center: null, content: null }) }
    },
    setMeetingContent: (content: HTMLElement | null) => updateLayout({ content }),
    setInChat: (inChat: boolean) => { if (inChat !== layout.inChat) updateLayout({ inChat }) },
  },
})
