import { registerSW } from 'virtual:pwa-register'
import { dispatchPwa, registerUpdateHandler } from './store'

/**
 * Service-worker lifecycle. This is the only module that imports the virtual PWA
 * client, so the rest of the app (and its tests) never needs a built worker.
 *
 * Update policy — see docs/why-i-did-it/0003-offline-shell-update-handoff.md:
 * - New builds wait instead of activating, so a deploy never reloads a drawing
 *   session mid-stroke. The banner asks first.
 * - Once a new worker activates, every other open tab reloads on
 *   `controllerchange`. A tab still holding the old JS could otherwise request a
 *   lazy-route chunk that the new precache has already deleted.
 */

/** Installed apps stay open for days; poll for deploys while visible. */
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000

let registration: ServiceWorkerRegistration | null = null
let lastCheckAt = 0
let reloading = false
let started = false

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function startServiceWorker(): void {
  if (started || typeof window === 'undefined') return
  started = true

  if (!('serviceWorker' in navigator)) {
    dispatchPwa({ type: 'unsupported' })
    return
  }

  if (!import.meta.env.PROD) {
    // `vite dev` resolves `virtual:pwa-register` to a no-op stub on purpose.
    // Say so instead of showing "Preparing…" forever during development.
    dispatchPwa({ type: 'disabled' })
    return
  }

  dispatchPwa({ type: 'registering' })
  let updateServiceWorker: ((reloadPage?: boolean) => Promise<void>) | null = null

  // Registered before the worker starts: a build that is already waiting (an
  // update accepted in another tab) can fire `onNeedRefresh` immediately.
  registerUpdateHandler(async () => {
    reloading = true
    if (!updateServiceWorker) throw new Error('service worker handle missing')
    // Skip waiting; workbox-window reloads this page once the new worker
    // controls it. The reload flushes unsaved strokes via the pagehide handler.
    await updateServiceWorker(true)
  })

  try {
    updateServiceWorker = registerSW({
      immediate: true,
      onRegisteredSW(_scriptUrl, registered) {
        registration = registered ?? null
        lastCheckAt = Date.now()
        dispatchPwa({ type: 'registered' })
      },
      onRegisterError(error) {
        // Not user-actionable (private mode, blocked storage, no HTTPS): log it
        // with context and let the app keep working from IndexedDB.
        console.warn('[pwa] service worker registration failed', { reason: describe(error) })
        dispatchPwa({ type: 'failed', reason: describe(error) })
      },
      onNeedRefresh() {
        dispatchPwa({ type: 'update-available' })
      },
      onOfflineReady() {
        dispatchPwa({ type: 'offline-ready' })
      },
    })
  } catch (error) {
    console.warn('[pwa] service worker unavailable', { reason: describe(error) })
    dispatchPwa({ type: 'failed', reason: describe(error) })
    return
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // This tab did not ask for the swap: a sibling tab accepted an update, so
    // the old page is now served by a worker with a different precache.
    if (reloading) return
    reloading = true
    dispatchPwa({ type: 'reload-started' })
    window.location.reload()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (Date.now() - lastCheckAt < UPDATE_CHECK_INTERVAL_MS) return
    lastCheckAt = Date.now()
    registration?.update().catch((error: unknown) => {
      console.warn('[pwa] update check failed', { reason: describe(error) })
    })
  })
}
