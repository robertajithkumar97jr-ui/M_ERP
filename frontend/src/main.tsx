import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { registerSW } from 'virtual:pwa-register'

// Installed as a standalone home-screen PWA, this app can stay open for days
// without a real page navigation — normally the only thing that triggers a
// service-worker update check. Without polling, a bug already fixed in a
// newer deploy keeps reappearing for a user until they fully quit and
// relaunch the app. Poll while it's open and reload automatically when an
// update is found.
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return
    setInterval(() => { registration.update() }, UPDATE_CHECK_INTERVAL_MS)
  },
  onNeedRefresh() {
    updateSW(true)
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
)
