import '@fontsource-variable/mona-sans/wdth.css'
import '@fontsource/spectral/latin-400.css'
import '@fontsource/spectral/latin-500.css'
import '@fontsource/spectral/latin-ext-400.css'
import './styles/base.css'
import './styles/components.css'
import './styles/screens.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js').catch(() => {})
// Demande au navigateur de ne pas effacer les données locales tout seul.
void navigator.storage?.persist?.().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
