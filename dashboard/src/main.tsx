import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { applyTheme, getThemePref } from './lib/session'
import { ToastProvider } from './components/ui'

applyTheme(getThemePref())
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(getThemePref()))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)
