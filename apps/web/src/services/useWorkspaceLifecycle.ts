import { useEffect, useMemo, useRef, useState } from 'react'
import { countDocumentStrokes } from '../lib/drawing'
import type { DrawingDocument } from '../lib/types'
import { useDocumentStore, useDocumentStoreApi } from '../state/documentStore'
import { useSearchStore } from '../state/searchStore'
import { useUiStore } from '../state/uiStore'
import { createAutosave } from './autosave'
import { getFrontendServices } from './frontendServices'
import { cleanupExpiredImports, clearRecoveryBuffer, flushDocument, loadDocument, materializeStagedImport, requestPersistentStorage, saveDocument, type LoadedDocument } from './persistence'
import { prepareSnapshot } from './snapshotClient'
import { acquireDocumentLease, type DocumentLease } from './documentLock'
import { getResumeDocumentId, setResumeDocumentId } from './tabSession'

export function useWorkspaceLifecycle() {
  const document = useDocumentStore((state) => state.document)
  const hasHydrated = useDocumentStore((state) => state.hasHydrated)
  const setHydrated = useDocumentStore((state) => state.setHydrated)
  const replaceDocument = useDocumentStore((state) => state.replaceDocument)
  const activeLayerId = useDocumentStore((state) => state.activeLayerId)
  const setResolvedTraceImage = useDocumentStore((state) => state.setResolvedTraceImage)
  const generation = useSearchStore((state) => state.generation)
  const drawing = useSearchStore((state) => state.drawing)
  const textHint = useSearchStore((state) => state.textHint)
  const invalidate = useSearchStore((state) => state.invalidate)
  const setLoading = useSearchStore((state) => state.setLoading)
  const setResponse = useSearchStore((state) => state.setResponse)
  const setError = useSearchStore((state) => state.setError)
  const theme = useUiStore((state) => state.theme)
  const storeApi = useDocumentStoreApi()
  const [restoreCandidate, setRestoreCandidate] = useState<LoadedDocument | null>(null)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [notice, setNotice] = useState<string | null>(null)
  const previousRevision = useRef(document.revision)
  const lease = useRef<DocumentLease | null>(null)
  const activationVersion = useRef(0)

  const autosave = useMemo(() => createAutosave({
    save: (payload) => saveDocument(payload.document, payload.activeLayerId),
    flushSave: (payload) => flushDocument(payload.document, payload.activeLayerId),
    onStateChange: setSaveState,
  }), [])

  const setDocumentUrl = (documentId: string) => {
    const url = new URL(window.location.href)
    const mode = url.searchParams.get('mode')
    url.search = ''
    if (mode) url.searchParams.set('mode', mode)
    url.searchParams.set('document', documentId)
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
  }

  const activateDocument = async (loaded: LoadedDocument) => {
    const activation = ++activationVersion.current
    let next = loaded
    let nextLease = await acquireDocumentLease(next.document.id)
    if (activation !== activationVersion.current) {
      nextLease.release()
      return
    }
    if (!nextLease.acquired) {
      nextLease.release()
      next = {
        ...next,
        document: { ...structuredClone(next.document), id: `document-${crypto.randomUUID()}`, updatedAt: Date.now() },
      }
      nextLease = await acquireDocumentLease(next.document.id)
      setNotice('This drawing was already open, so drawable created an independent copy.')
    }
    if (activation !== activationVersion.current) {
      nextLease.release()
      return
    }
    lease.current?.release()
    lease.current = nextLease
    replaceDocument(next.document, next.activeLayerId)
    setDocumentUrl(next.document.id)
    setResumeDocumentId(next.document.id)
    setHydrated(true)
  }

  useEffect(() => {
    let active = true
    const load = async () => {
      // Best-effort: without persistent storage the browser may evict the
      // drawing database under storage pressure.
      void requestPersistentStorage()
      void cleanupExpiredImports().catch(() => undefined)
      const parameters = new URLSearchParams(window.location.search)
      const importToken = parameters.get('import')
      // The URL pins a tab to its drawing across reloads; the in-tab resume id
      // covers client-side returns (workspace switcher). A bare load without
      // either falls back to "the last drawing saved anywhere".
      const requestedDocument = parameters.get('document') ?? getResumeDocumentId() ?? undefined
      const saved = importToken ? await materializeStagedImport(importToken) : await loadDocument(requestedDocument)
      if (!active) return
      if (importToken && !saved) {
        setNotice('This import link has expired. Return to the original tab and choose the file again.')
        const blank = useDocumentStore.getState().document
        await activateDocument({ document: blank, activeLayerId: 'layer-1' })
        return
      }
      const hasInk = saved?.document.layers.some((layer) => layer.operations.length)
      if (saved && hasInk && !importToken) {
        // Pin the offer to this tab before the user decides: a refresh must
        // re-offer this drawing even if another tab saves in the meantime.
        setResumeDocumentId(saved.document.id)
        setDocumentUrl(saved.document.id)
        setRestoreCandidate(saved)
      } else if (saved) {
        await activateDocument(saved)
        if (importToken) setNotice('Imported sketch opened as a new local drawing.')
      } else {
        const blank = useDocumentStore.getState().document
        await activateDocument({ document: blank, activeLayerId: 'layer-1' })
      }
    }
    void load().catch(() => {
      if (active) {
        setNotice('Local recovery storage could not be opened. Drawing remains available, but autosave may be unavailable.')
        setHydrated(true)
      }
    })
    return () => { active = false; activationVersion.current += 1; lease.current?.release(); lease.current = null }
    // Startup must run once per mounted workspace; store changes are handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setHydrated])

  useEffect(() => {
    if (!hasHydrated) return
    let scheduled: { document: DrawingDocument; activeLayerId: string } | null = null
    const schedule = () => {
      const state = storeApi.getState()
      if (scheduled?.document === state.document && scheduled.activeLayerId === state.activeLayerId) return
      scheduled = { document: state.document, activeLayerId: state.activeLayerId }
      autosave.schedule(scheduled)
    }
    schedule()
    // Subscribe instead of tracking `document` through render effects so an edit
    // that lands right before pagehide reaches the flush synchronously, without
    // waiting for React to flush effects.
    return storeApi.subscribe(schedule)
  }, [autosave, hasHydrated, storeApi])

  useEffect(() => {
    // The 500 ms debounce alone loses strokes when the tab closes, hides (tab
    // switch, app switch, screen lock), navigates, or the workspace unmounts, so
    // flush the pending save at those boundaries. beforeunload is the only hook
    // that still runs early enough for an IndexedDB write to commit during page
    // teardown; pagehide/visibilitychange cover mobile and tab switches where
    // unload events are unreliable but the page stays alive.
    const flush = () => { void autosave.flushNow() }
    const onVisibilityChange = () => {
      if (globalThis.document.visibilityState === 'hidden') void autosave.flushNow()
    }
    window.addEventListener('beforeunload', flush)
    window.addEventListener('pagehide', flush)
    globalThis.document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
      globalThis.document.removeEventListener('visibilitychange', onVisibilityChange)
      autosave.dispose()
    }
  }, [autosave])

  useEffect(() => {
    if (!hasHydrated || !document.trace.assetId || document.trace.imageUrl) return
    const controller = new AbortController()
    getFrontendServices().assets.resolveTrace(document.trace.assetId, controller.signal).then((imageUrl) => {
      if (imageUrl) setResolvedTraceImage(imageUrl)
      else setNotice('The saved trace reference is unavailable; the drawing opened without it.')
    }).catch(() => setNotice('The saved trace reference is unavailable; the drawing opened without it.'))
    return () => controller.abort()
  }, [document.trace.assetId, document.trace.imageUrl, hasHydrated, setResolvedTraceImage])

  useEffect(() => {
    if (previousRevision.current !== document.revision) {
      previousRevision.current = document.revision
      invalidate(false)
    }
  }, [document.revision, invalidate])

  useEffect(() => {
    if (drawing || !hasHydrated) return
    const controller = new AbortController()
    const requestRevision = document.revision
    const requestGeneration = generation
    const timer = window.setTimeout(() => {
      setLoading(true)
      prepareSnapshot(document, requestGeneration, controller.signal).then((snapshot) => {
        if (snapshot.revision !== requestRevision || snapshot.generation !== requestGeneration) throw new DOMException('Snapshot superseded', 'AbortError')
        return getFrontendServices().search.search({
          documentId: document.id,
          image: snapshot.image,
          revision: requestRevision,
          generation: requestGeneration,
          strokeCount: countDocumentStrokes(document.layers),
          textHint,
        }, controller.signal)
      }).then((response) => {
        const current = useSearchStore.getState()
        const currentDocument = useDocumentStore.getState().document
        if (!current.drawing && currentDocument.id === document.id && current.generation === response.generation && currentDocument.revision === response.revision) setResponse(response)
      }).catch((error: unknown) => {
        if (controller.signal.aborted || error instanceof DOMException && error.name === 'AbortError') return
        setError(error instanceof Error ? error.message : 'Reference search failed.')
      })
    }, 350)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [document.id, document.revision, drawing, generation, hasHydrated, setError, setLoading, setResponse, textHint])

  useEffect(() => {
    if (theme !== 'system') return
    const query = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { globalThis.document.documentElement.dataset.theme = query.matches ? 'dark' : 'light' }
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [theme])

  const restore = () => {
    if (restoreCandidate) void activateDocument(restoreCandidate)
    setRestoreCandidate(null)
  }
  const discard = () => {
    if (restoreCandidate) clearRecoveryBuffer(restoreCandidate.document.id)
    setRestoreCandidate(null)
    const blank = useDocumentStore.getState().document
    void activateDocument({ document: blank, activeLayerId: 'layer-1' })
  }

  return { saveState, restoreCandidate: restoreCandidate?.document ?? null, restore, discard, notice, dismissNotice: () => setNotice(null) }
}
