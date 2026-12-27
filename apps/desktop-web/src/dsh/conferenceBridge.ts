// Public presentation state shared with the separately loaded DSH client plugin
// (used for the `@会议` mention trigger inside the AI chat composer).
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

Object.assign(window, {
  munusConference: {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  },
})
