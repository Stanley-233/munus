import { DshWorkbenchHost } from './dsh/DshWorkbenchHost.tsx'
import OnlineWorkspace from './OnlineWorkspace.tsx'

export default function App() {
  return (
    <main className="munus-shell">
      <DshWorkbenchHost />
      <OnlineWorkspace />
    </main>
  )
}
