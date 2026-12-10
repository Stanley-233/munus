// Public presentation state shared with the separately loaded DSH client plugin.
// Credentials and the authenticated API client stay inside OnlineWorkspace.
export interface ConferenceSnapshot {
  username: string
  workspace: { id: string; name: string; role: string } | null
}

let snapshot: ConferenceSnapshot | null = null
const listeners = new Set<() => void>()

export function publishConference(next: ConferenceSnapshot | null) {
  snapshot = next
  for (const notify of listeners) notify()
}

export const accountEvent = 'munus:open-account'
Object.assign(window, {
  munusConference: {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open: () => window.dispatchEvent(new Event(accountEvent)),
  },
})
