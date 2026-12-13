import '@fontsource/manrope/800.css'
import '@deepseek-ai/dsh-client-ui-theme/brand-font.css'
import './styles/munus.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
