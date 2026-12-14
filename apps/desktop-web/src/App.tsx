import ServerSettings from './components/ServerSettings.tsx'
import { useState } from 'react'
import { DshWorkbenchHost } from './dsh/DshWorkbenchHost.tsx'
import OnlineWorkspace from './OnlineWorkspace.tsx'

export default function App() {
  const [surface, setSurface] = useState<'chat' | 'conference'>('chat')
  return (
    <main className="munus-shell">
      <DshWorkbenchHost />
      {import.meta.env.PROD && <ServerSettings />}
      <OnlineWorkspace surface={surface} setSurface={setSurface} />
    </main>
  )
}
