import { dispatchInstall } from './store'

/**
 * Install affordance for the "no backend, install it like an app" promise.
 *
 * Chrome/Edge expose `beforeinstallprompt`; Safari (iPad, the platform this
 * matters most on) does not, so iOS users get instructions to use Share →
 * Add to Home Screen instead. Both paths funnel into the same state so the UI
 * can show one hint.
 */

/** Not in the DOM lib yet; the shape is stable in Chromium. */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[]
  prompt: () => Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let started = false

export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia?.('(display-mode: standalone)').matches) return true
  // iOS Safari only reports standalone through its own non-standard flag.
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1)
  return ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua)
}

/** Idempotent: safe to call once from app bootstrap. */
export function startInstallCapture(): void {
  if (started || typeof window === 'undefined') return
  started = true

  if (isStandaloneDisplay()) dispatchInstall({ type: 'standalone-detected' })

  window.addEventListener('beforeinstallprompt', (event) => {
    // Without preventDefault the mini-infobar appears and the prompt is lost.
    event.preventDefault()
    deferredPrompt = event as BeforeInstallPromptEvent
    dispatchInstall({ type: 'prompt-available' })
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    dispatchInstall({ type: 'installed' })
  })
}

/**
 * Show the browser's install prompt. Resolves with what the user chose; a
 * browser that already consumed its prompt resolves to `unavailable` rather
 * than throwing, so callers only handle outcomes.
 */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable' | 'failed'> {
  const event = deferredPrompt
  if (!event) {
    dispatchInstall({ type: 'prompt-unavailable' })
    return 'unavailable'
  }
  deferredPrompt = null
  try {
    await event.prompt()
    const choice = await event.userChoice
    if (choice.outcome === 'accepted') {
      dispatchInstall({ type: 'prompt-accepted' })
      return 'accepted'
    }
    dispatchInstall({ type: 'prompt-dismissed' })
    return 'dismissed'
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'install prompt failed'
    console.warn('[pwa] install prompt failed', { reason })
    dispatchInstall({ type: 'prompt-failed', reason })
    return 'failed'
  }
}
