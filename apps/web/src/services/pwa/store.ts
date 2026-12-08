import {
  initialInstallState,
  initialPwaState,
  reduceInstallState,
  reducePwaState,
  type InstallEvent,
  type InstallState,
  type PwaEvent,
  type PwaState,
} from './state'

/**
 * Minimal observable state container. The app uses zustand for document and UI
 * state, but the PWA shell must also work before React mounts (the install
 * prompt can fire early) and in tests without a provider, so this stays a plain
 * subscribe/getSnapshot pair for `useSyncExternalStore`.
 */
function createObservable<S, E>(initial: S, reduce: (state: S, event: E) => S) {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: (): S => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispatch: (event: E): void => {
      const next = reduce(state, event)
      if (next === state) return
      state = next
      for (const listener of listeners) listener()
    },
  }
}

const pwaObservable = createObservable<PwaState, PwaEvent>(initialPwaState, reducePwaState)
const installObservable = createObservable<InstallState, InstallEvent>(initialInstallState, reduceInstallState)

export const subscribePwa = pwaObservable.subscribe
export const getPwaSnapshot = pwaObservable.get
export const dispatchPwa = pwaObservable.dispatch

export const subscribeInstall = installObservable.subscribe
export const getInstallSnapshot = installObservable.get
export const dispatchInstall = installObservable.dispatch

/**
 * The service worker itself is wired in `register.ts`, which imports a virtual
 * module that only exists inside a Vite build. The UI talks to it through this
 * single late-bound handler so components (and their tests) never load it.
 */
type UpdateHandler = () => void | Promise<void>
let updateHandler: UpdateHandler | null = null

export function registerUpdateHandler(handler: UpdateHandler | null): void {
  updateHandler = handler
}

/**
 * Accept a waiting update. The page reloads, which fires `pagehide`, so the
 * existing unload-safe autosave flush still runs and no stroke is lost.
 */
export function requestAppUpdate(): void {
  if (getPwaSnapshot().reloading) return
  pwaObservable.dispatch({ type: 'reload-started' })
  const handler = updateHandler
  if (!handler) {
    reloadPage()
    return
  }
  // A rejected handler must still leave the user on a working build.
  void Promise.resolve()
    .then(() => handler())
    .catch((error: unknown) => {
      console.warn('[pwa] applying update failed', {
        reason: error instanceof Error ? error.message : String(error),
      })
      reloadPage()
    })
}

export function dismissAppUpdate(): void {
  pwaObservable.dispatch({ type: 'update-dismissed' })
}

export function dismissOfflineNotice(): void {
  pwaObservable.dispatch({ type: 'offline-notice-dismissed' })
}

function reloadPage(): void {
  if (typeof window !== 'undefined') window.location.reload()
}
