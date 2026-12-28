import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { applyRememberedLook } from './lib/appearance'

applyRememberedLook() // Welle 74: Hell/Dunkel schon vor dem ersten Bild

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// Testzugang fuer den Electron-E2E-Lauf (src/main/e2e.ts): steuert die echte UI ueber den Store.
import { getState, newSession, send, replyPermission, setMode, openSession } from './state/store'
;(window as unknown as { __forgeTest: unknown }).__forgeTest = { getState, newSession, send, replyPermission, setMode, openSession }
