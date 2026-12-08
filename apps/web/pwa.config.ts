import type { VitePWAOptions } from 'vite-plugin-pwa'
import {
  PRECACHED_FILE_PATTERNS,
  SHELL_NAVIGATION_FILE,
  networkOnlyNavigationDenylist,
} from './src/lib/offlineShell'

/**
 * PWA build configuration.
 *
 * Kept out of `vite.config.ts` so the plugin wiring stays declarative and the
 * policy lives in one reviewable place. `src/lib/offlineShell.ts` owns the
 * caching rules; this file only translates them into plugin options.
 *
 * Deliberate choices:
 * - `registerType: 'prompt'` — never reload a drawing session out from under the
 *   user. The new worker waits until the app offers the update.
 * - `injectRegister: false` — registration lives in `src/services/pwa/register.ts`
 *   so the UI can react to offline-ready / update states.
 * - `manifest: false` — `public/manifest.webmanifest` is served as-is, so it is
 *   inspectable in `npm run dev` too, not only after a production build.
 */
export const pwaPluginOptions: Partial<VitePWAOptions> = {
  registerType: 'prompt',
  injectRegister: false,
  manifest: false,
  workbox: {
    globPatterns: [...PRECACHED_FILE_PATTERNS],
    // Client-side routes have no HTML on disk; offline navigations get the shell.
    navigateFallback: `/${SHELL_NAVIGATION_FILE}`,
    navigateFallbackDenylist: networkOnlyNavigationDenylist(),
    cleanupOutdatedCaches: true,
    // Paired with `registerType: 'prompt'`: no silent takeover mid-session.
    skipWaiting: false,
    clientsClaim: false,
  },
  devOptions: {
    // A service worker in dev would cache Vite's module graph and fight HMR.
    // Offline behaviour is verified against `npm run preview` in e2e instead.
    enabled: false,
    suppressWarnings: true,
  },
}
