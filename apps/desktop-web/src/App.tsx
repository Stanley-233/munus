import OnlineWorkspace from './OnlineWorkspace.tsx'

const dshEnabled = import.meta.env.VITE_MUNUS_DISABLE_DSH !== 'true'

export default function App() {
  return <OnlineWorkspace dshEnabled={dshEnabled} />
}
