import { describe, expect, it } from 'vitest'
import {
  NETWORK_ONLY_PATH_PREFIXES,
  PRECACHED_FILE_PATTERNS,
  SHELL_NAVIGATION_FILE,
  isAppShellPath,
  isNetworkOnlyPath,
  networkOnlyNavigationDenylist,
  toPathname,
} from './offlineShell'

describe('offline shell contract', () => {
  it('never claims the API namespace', () => {
    expect(isNetworkOnlyPath('/api')).toBe(true)
    expect(isNetworkOnlyPath('/api/v1/search')).toBe(true)
    expect(isNetworkOnlyPath('/api/v1/health?probe=1')).toBe(true)
    expect(isNetworkOnlyPath('http://127.0.0.1:8000/api/v1/health')).toBe(true)
  })

  it('does not over-match paths that merely start with the same letters', () => {
    expect(isNetworkOnlyPath('/apiary')).toBe(false)
    expect(isNetworkOnlyPath('/apidocs')).toBe(false)
  })

  it('treats every client-side route as shell-answerable', () => {
    for (const route of ['/', '/draw', '/curate', '/benchmark', '/setup', '/record', '/m0', '/draw?import=abc']) {
      expect(isAppShellPath(route)).toBe(true)
    }
    expect(isAppShellPath('/api/v1/search')).toBe(false)
  })

  it('derives the navigation denylist from the prefix list', () => {
    const denylist = networkOnlyNavigationDenylist()
    expect(denylist).toHaveLength(NETWORK_ONLY_PATH_PREFIXES.length)
    const [apiPattern] = denylist
    expect(apiPattern?.test('/api')).toBe(true)
    expect(apiPattern?.test('/api/v1/health')).toBe(true)
    expect(apiPattern?.test('/apiary')).toBe(false)
    expect(apiPattern?.test('/draw')).toBe(false)
  })

  it('precaches the boot assets and the shell itself', () => {
    const glob = PRECACHED_FILE_PATTERNS.join(',')
    for (const extension of ['js', 'css', 'html', 'woff2', 'webmanifest']) {
      expect(glob).toContain(extension)
    }
    expect(SHELL_NAVIGATION_FILE).toBe('index.html')
  })

  it('parses absolute and relative URLs the same way', () => {
    expect(toPathname('/api/v1/x')).toBe('/api/v1/x')
    expect(toPathname('http://127.0.0.1:5173/api/v1/x')).toBe('/api/v1/x')
  })
})
