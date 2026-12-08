/**
 * The offline shell contract.
 *
 * This module is the single place that decides *what the service worker is
 * allowed to own*. It is imported by `pwa.config.ts` (build time) and by tests,
 * so the caching policy is verifiable without downloading a service worker.
 *
 * Invariants:
 * 1. Every file the app needs to boot and draw is precached: JS, CSS, HTML,
 *    fonts, and icons. Drawing itself never needs the network.
 * 2. `/api` is never cached and never answered with the shell. The real-search
 *    mode is an optional local FastAPI process; a cached response would look
 *    like a backend that is "still there" long after it stopped.
 * 3. Client-side routes (`/draw`, `/curate`, …) resolve to `index.html` offline,
 *    because the app uses `BrowserRouter` and has no per-route HTML on disk.
 */

/** File served for offline navigations to client-side routes. */
export const SHELL_NAVIGATION_FILE = 'index.html'

/**
 * Path prefixes that must always go to the network. Keep this list short: each
 * entry is a promise that the app degrades gracefully when it is unreachable.
 */
export const NETWORK_ONLY_PATH_PREFIXES = ['/api'] as const

/**
 * Precache globs, relative to the built `dist` folder. Fonts and icons are
 * included on purpose: a drawing app that loses its typeface or its install
 * icons when the network drops does not feel offline-first.
 */
export const PRECACHED_FILE_PATTERNS = [
  '**/*.{js,css,html,woff2,svg,png,ico,webmanifest}',
] as const

/** `pathname` portion of a URL-ish string, tolerant of absolute URLs. */
export function toPathname(value: string): string {
  try {
    return new URL(value, 'http://drawable.local').pathname
  } catch {
    return value
  }
}

export function isNetworkOnlyPath(value: string): boolean {
  const pathname = toPathname(value)
  return NETWORK_ONLY_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

/**
 * True when a navigation to this path may be answered from the precached shell
 * (a client-side route). Static assets are requested as script/style/image
 * loads, never as navigations, so they are not considered here.
 */
export function isAppShellPath(value: string): boolean {
  return !isNetworkOnlyPath(value)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Workbox matches navigation requests against these patterns before falling
 * back to the shell. Built from the prefix list so the two can never disagree.
 */
export function networkOnlyNavigationDenylist(): RegExp[] {
  return NETWORK_ONLY_PATH_PREFIXES.map(
    (prefix) => new RegExp(`^${escapeRegExp(prefix)}(/|$)`),
  )
}
