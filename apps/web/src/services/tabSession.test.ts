import { beforeEach, describe, expect, it, vi } from 'vitest'

// The module caches its tab id in memory on first use (a page context never
// changes identity), so each test loads a fresh module instance.
beforeEach(() => {
  sessionStorage.clear()
  vi.resetModules()
})

describe('tab session', () => {
  it('returns a stable tab id and reuses the persisted one', async () => {
    const { getTabId } = await import('./tabSession')
    const first = getTabId()
    expect(first).toBeTruthy()
    expect(getTabId()).toBe(first)
    // The id is persisted so a reload keeps updating the same pointer record.
    expect(sessionStorage.getItem('drawable-tab-id')).toBe(first)
  })

  it('adopts a tab id left by a previous load in the same tab', async () => {
    sessionStorage.setItem('drawable-tab-id', 'tab-from-earlier-load')
    const { getTabId } = await import('./tabSession')
    expect(getTabId()).toBe('tab-from-earlier-load')
    expect(getTabId()).toBe('tab-from-earlier-load')
  })

  it('tracks the resume document for client-side returns to the workspace', async () => {
    const { getResumeDocumentId, setResumeDocumentId } = await import('./tabSession')
    expect(getResumeDocumentId()).toBeNull()
    setResumeDocumentId('document-a')
    expect(getResumeDocumentId()).toBe('document-a')
  })
})
