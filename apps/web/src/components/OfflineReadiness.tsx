import { Download, HardDriveDownload, ShieldCheck } from 'lucide-react'
import { isIosSafari, promptInstall } from '../services/pwa/install'
import { useInstallState, usePwaState } from '../services/pwa/usePwa'
import type { PwaLifecycle } from '../services/pwa/state'

function shellStatusText(lifecycle: PwaLifecycle, shellCached: boolean): string {
  switch (lifecycle) {
    case 'ready':
      // Registration precedes the precache; only claim offline reloads once the
      // worker reported the shell cached or already controls this page.
      return shellCached ? 'Ready — reloads work with no network' : 'Saving this build for offline use…'
    case 'disabled':
      return 'Built for production — run a build to test offline loading'
    case 'unsupported':
      return 'This browser has no service worker support'
    case 'failed':
      return 'Unavailable for this session — drawings still save locally'
    default:
      return 'Preparing…'
  }
}

/**
 * Settings row that makes the local-first promise visible: whether this build is
 * cached for offline use, and how to install it as an app on this device.
 * Platform differences are spelled out because the browser prompt is Chromium-
 * only; iPad users need the Share-sheet path.
 */
export function OfflineReadiness() {
  const { lifecycle, offlineReady } = usePwaState()
  const { standalone, canPrompt } = useInstallState()
  const shellCached = offlineReady || (typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller))

  return (
    <section>
      <h3>
        <HardDriveDownload size={16} aria-hidden />
        Offline
      </h3>
      <p className="settings-note">
        <ShieldCheck size={14} aria-hidden />
        {shellStatusText(lifecycle, shellCached)}
      </p>
      {standalone ? (
        <p className="settings-note">Installed app · opens full screen and keeps this tab alive.</p>
      ) : canPrompt ? (
        <button className="text-action" onClick={() => void promptInstall()}>
          <Download size={16} aria-hidden />
          Install drawable on this device
        </button>
      ) : (
        <p className="settings-note">
          {isIosSafari()
            ? 'To install: Share → Add to Home Screen. An installed app avoids Safari discarding this tab.'
            : 'To install: open the browser menu → Install app (or Add to Home Screen).'}
        </p>
      )}
    </section>
  )
}
