// Tab-scoped identity for workspace restore. Two kinds of state live here on purpose:
//
// - The tab id is persisted in sessionStorage so a reload keeps writing the same
//   per-tab "last document" pointer record instead of accumulating stale records.
// - The resume document id is kept in JS memory only. It must survive client-side
//   route changes (e.g. Draw → M0 → Draw via the workspace switcher) so a tab
//   returns to its own drawing, but it must NOT survive a full page load: after a
//   fresh load, bare /draw means "continue your last drawing anywhere", which the
//   restore flow and its tests rely on. sessionStorage would leak across loads and
//   change that meaning.

const TAB_ID_KEY = 'drawable-tab-id'

let memoryTabId: string | null = null
let resumeDocumentId: string | null = null

export function getTabId(): string {
  if (memoryTabId) return memoryTabId
  try {
    const existing = sessionStorage.getItem(TAB_ID_KEY)
    if (existing) {
      memoryTabId = existing
      return existing
    }
    const created = crypto.randomUUID()
    sessionStorage.setItem(TAB_ID_KEY, created)
    memoryTabId = created
    return created
  } catch {
    // Storage can be blocked (private modes, disabled cookies). Fall back to a
    // per-JS-context id so writes stay per-tab for the lifetime of this page.
    memoryTabId ??= crypto.randomUUID()
    return memoryTabId
  }
}

export function getResumeDocumentId(): string | null {
  return resumeDocumentId
}

export function setResumeDocumentId(documentId: string): void {
  resumeDocumentId = documentId
}
