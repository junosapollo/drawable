import { startInstallCapture } from './install'
import { startServiceWorker } from './register'

/**
 * Single entry point for the offline shell, called once from `main.tsx` before
 * React renders. Both steps are idempotent and must never throw into app boot:
 * a browser without service workers still gets a fully working local-first app.
 */
export function bootstrapOfflineShell(): void {
  try {
    startInstallCapture()
    startServiceWorker()
  } catch (error) {
    console.warn('[pwa] offline shell bootstrap failed', {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
}
