import type { DrawingDocument } from '../lib/types'

export type SaveState = 'saved' | 'saving' | 'error'

export interface AutosavePayload {
  document: DrawingDocument
  activeLayerId: string
}

export interface AutosaveOptions {
  /** Debounced save used for ordinary edits. */
  save: (payload: AutosavePayload) => Promise<void>
  /**
   * Urgent save used when the page hides or unloads. Persistence implements this
   * with a synchronously-created IndexedDB transaction so the write survives even
   * if the page dies before any callback runs.
   */
  flushSave: (payload: AutosavePayload) => Promise<void>
  onStateChange?: (state: SaveState) => void
  delayMs?: number
}

export interface Autosave {
  /** Remember the latest payload and schedule a debounced save. */
  schedule: (payload: AutosavePayload) => void
  /** Persist any unsaved payload immediately. Resolves when the write settles. */
  flushNow: () => Promise<void>
  /** Cancel the debounce and flush anything still unsaved (used on unmount). */
  dispose: () => void
}

export function createAutosave(options: AutosaveOptions): Autosave {
  const { save, flushSave, onStateChange, delayMs = 500 } = options
  let pending: AutosavePayload | null = null
  let timer: number | null = null
  let run = 0

  const setState = (state: SaveState) => onStateChange?.(state)

  const cancelTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }

  const commit = async (mode: 'save' | 'flush') => {
    const payload = pending
    if (!payload) return
    pending = null
    const attempt = ++run
    setState('saving')
    try {
      await (mode === 'flush' ? flushSave(payload) : save(payload))
      if (attempt === run) setState('saved')
    } catch {
      // Keep the payload unsaved so a later flush can retry it.
      pending ??= payload
      if (attempt === run) setState('error')
    }
  }

  return {
    schedule(payload) {
      pending = payload
      cancelTimer()
      setState('saving')
      timer = window.setTimeout(() => {
        timer = null
        void commit('save')
      }, delayMs)
    },
    flushNow() {
      cancelTimer()
      return commit('flush')
    },
    dispose() {
      cancelTimer()
      // Route changes unmount the workspace; an unsaved stroke must not die with it.
      if (pending) void commit('flush')
    },
  }
}
