import { useEffect } from 'react'
import { RefreshCw, WifiOff, X } from 'lucide-react'
import { dismissAppUpdate, dismissOfflineNotice, requestAppUpdate } from '../services/pwa/store'
import { usePwaState } from '../services/pwa/usePwa'

/** Long enough to read once, short enough not to become furniture. */
const OFFLINE_NOTICE_MS = 12_000

/**
 * The only PWA chrome in the workspace. Two moments are worth interrupting for:
 * a build is waiting to take over, or the shell just became usable offline.
 * Registration failures stay silent here — they are logged, not actionable.
 */
export function PwaUpdateBanner() {
  const { needRefresh, offlineReady, reloading } = usePwaState()

  useEffect(() => {
    if (!offlineReady || needRefresh) return
    const timer = window.setTimeout(dismissOfflineNotice, OFFLINE_NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [offlineReady, needRefresh])

  if (needRefresh) {
    return (
      <div className="pwa-banner" role="status" aria-live="polite">
        <RefreshCw size={16} aria-hidden />
        <p>
          <strong>Update ready</strong>
          <span>Reload to finish updating. Your drawing is saved on this device.</span>
        </p>
        <button className="button button--primary" onClick={requestAppUpdate} disabled={reloading}>
          {reloading ? 'Reloading…' : 'Reload'}
        </button>
        <button className="pwa-banner__dismiss" aria-label="Remind me later" onClick={dismissAppUpdate}>
          <X size={15} aria-hidden />
        </button>
      </div>
    )
  }

  if (offlineReady) {
    return (
      <div className="pwa-banner" role="status" aria-live="polite">
        <WifiOff size={16} aria-hidden />
        <p>
          <strong>Ready offline</strong>
          <span>drawable now opens without a network or the dev server.</span>
        </p>
        <button className="pwa-banner__dismiss" aria-label="Dismiss offline notice" onClick={dismissOfflineNotice}>
          <X size={15} aria-hidden />
        </button>
      </div>
    )
  }

  return null
}
