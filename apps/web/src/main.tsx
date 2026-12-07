import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { Toaster } from './components/ui/sonner'
import { TooltipProvider } from './components/ui/tooltip'

const rootElement = document.getElementById('root')

if (!rootElement) throw new Error('Root element #root is missing from index.html')

// Dark mode follows the system; there is no toggle in the UI (design.md section 2).
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
const applyColorScheme = () => document.documentElement.classList.toggle('dark', darkQuery.matches)
applyColorScheme()
darkQuery.addEventListener('change', applyColorScheme)

createRoot(rootElement).render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <App />
      <Toaster position="top-right" />
    </TooltipProvider>
  </StrictMode>,
)
