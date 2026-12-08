import '@fontsource-variable/inter'
import './styles/global.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { TooltipProvider } from '@radix-ui/react-tooltip'
import { App } from './App'
import { bootstrapOfflineShell } from './services/pwa/bootstrap'

// Registered before render: the install prompt and the worker both start early,
// and a failure here must never block the workspace.
bootstrapOfflineShell()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <TooltipProvider delayDuration={500} skipDelayDuration={200}>
        <App />
      </TooltipProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
