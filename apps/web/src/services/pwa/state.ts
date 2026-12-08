/**
 * Pure state shapes for the PWA shell. No DOM, no service-worker calls: the
 * register/install modules only translate browser events into these events, so
 * the interesting behaviour (banner lifecycle, update hand-off) is unit tested.
 */

export type PwaLifecycle =
  | 'idle'
  | 'registering'
  | 'ready'
  /** Dev server: the worker is intentionally not generated (it would fight HMR). */
  | 'disabled'
  | 'unsupported'
  | 'failed'

export interface PwaState {
  lifecycle: PwaLifecycle
  /** A newer build is installed and waiting for permission to take over. */
  needRefresh: boolean
  /** The app shell is cached and a reload will work without the network. */
  offlineReady: boolean
  /** The user dismissed the update prompt; a newer build can ask again. */
  refreshDismissed: boolean
  /** This tab has already handed control to the new worker and is reloading. */
  reloading: boolean
  error: string | null
}

export type PwaEvent =
  | { type: 'registering' }
  | { type: 'registered' }
  | { type: 'unsupported' }
  | { type: 'disabled' }
  | { type: 'failed'; reason: string }
  | { type: 'update-available' }
  | { type: 'update-dismissed' }
  | { type: 'reload-started' }
  | { type: 'offline-ready' }
  | { type: 'offline-notice-dismissed' }

export const initialPwaState: PwaState = {
  lifecycle: 'idle',
  needRefresh: false,
  offlineReady: false,
  refreshDismissed: false,
  reloading: false,
  error: null,
}

/**
 * Events that describe "this is still true" are idempotent: repeating them must
 * not re-render the banner, and the store relies on identity to skip listeners.
 */
export function reducePwaState(state: PwaState, event: PwaEvent): PwaState {
  switch (event.type) {
    case 'registering':
      return { ...state, lifecycle: 'registering', error: null }
    case 'registered':
      if (state.lifecycle === 'ready' && state.error === null) return state
      return { ...state, lifecycle: 'ready', error: null }
    case 'unsupported':
      return { ...state, lifecycle: 'unsupported', error: null }
    case 'disabled':
      return { ...state, lifecycle: 'disabled', error: null }
    case 'failed':
      // Registration failures are logged by the caller; the UI only needs to
      // know the shell is not available for this session.
      return { ...state, lifecycle: 'failed', error: event.reason }
    case 'update-available':
      if (state.needRefresh) return state
      // A newer build always re-asks, even if an older prompt was dismissed.
      return { ...state, needRefresh: true, refreshDismissed: false }
    case 'update-dismissed':
      if (!state.needRefresh && state.refreshDismissed) return state
      return { ...state, needRefresh: false, refreshDismissed: true }
    case 'reload-started':
      if (state.reloading) return state
      return { ...state, needRefresh: false, reloading: true }
    case 'offline-ready':
      if (state.offlineReady) return state
      return { ...state, offlineReady: true }
    case 'offline-notice-dismissed':
      if (!state.offlineReady) return state
      return { ...state, offlineReady: false }
    default:
      return state
  }
}

export type InstallOutcome = 'idle' | 'accepted' | 'dismissed' | 'unavailable' | 'failed'

export interface InstallState {
  /** Chrome/Edge fired `beforeinstallprompt` and the prompt can be shown on demand. */
  canPrompt: boolean
  /** Running as an installed app (window is already standalone). */
  standalone: boolean
  outcome: InstallOutcome
}

export type InstallEvent =
  | { type: 'prompt-available' }
  | { type: 'prompt-unavailable' }
  | { type: 'prompt-accepted' }
  | { type: 'prompt-dismissed' }
  | { type: 'prompt-failed'; reason: string }
  | { type: 'installed' }
  | { type: 'standalone-detected' }

export const initialInstallState: InstallState = {
  canPrompt: false,
  standalone: false,
  outcome: 'idle',
}

export function reduceInstallState(state: InstallState, event: InstallEvent): InstallState {
  switch (event.type) {
    case 'prompt-available':
      return { ...state, canPrompt: true, outcome: 'idle' }
    case 'prompt-unavailable':
      return { ...state, canPrompt: false, outcome: 'unavailable' }
    case 'prompt-accepted':
      // The browser hides the prompt after a purchase-like decision; it will
      // not fire again until the app is uninstalled.
      return { ...state, canPrompt: false, outcome: 'accepted' }
    case 'prompt-dismissed':
      return { ...state, outcome: 'dismissed' }
    case 'prompt-failed':
      return { ...state, canPrompt: false, outcome: 'failed' }
    case 'installed':
      return { ...state, canPrompt: false, standalone: true, outcome: 'accepted' }
    case 'standalone-detected':
      return { ...state, standalone: true }
    default:
      return state
  }
}
