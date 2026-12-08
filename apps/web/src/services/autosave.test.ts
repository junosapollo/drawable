import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAutosave, type AutosavePayload, type SaveState } from './autosave'
import type { DrawingDocument } from '../lib/types'

function payload(label: string): AutosavePayload {
  const document = { id: `document-${label}`, title: label } as DrawingDocument
  return { document, activeLayerId: 'layer-1' }
}

function harness() {
  const save = vi.fn(async (_payload: AutosavePayload) => {})
  const flushSave = vi.fn(async (_payload: AutosavePayload) => {})
  const states: SaveState[] = []
  const autosave = createAutosave({ save, flushSave, onStateChange: (state) => states.push(state) })
  return { save, flushSave, states, autosave }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('autosave controller', () => {
  it('debounces edits into a single save of the latest payload', async () => {
    const h = harness()
    h.autosave.schedule(payload('first'))
    h.autosave.schedule(payload('second'))
    expect(h.save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(h.save).toHaveBeenCalledTimes(1)
    expect(h.save).toHaveBeenCalledWith(payload('second'))
    expect(h.flushSave).not.toHaveBeenCalled()
    expect(h.states).toEqual(['saving', 'saving', 'saving', 'saved'])
  })

  it('flushes the pending payload immediately without waiting for the debounce', async () => {
    const h = harness()
    h.autosave.schedule(payload('stroke'))
    const flushed = h.autosave.flushNow()
    expect(h.flushSave).toHaveBeenCalledTimes(1)
    expect(h.flushSave).toHaveBeenCalledWith(payload('stroke'))
    await flushed
    // The debounce must be cancelled; nothing else may save later.
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.save).not.toHaveBeenCalled()
    expect(h.flushSave).toHaveBeenCalledTimes(1)
    expect(h.states.at(-1)).toBe('saved')
  })

  it('does not write anything when flushing a clean workspace', async () => {
    const h = harness()
    await h.autosave.flushNow()
    expect(h.save).not.toHaveBeenCalled()
    expect(h.flushSave).not.toHaveBeenCalled()
    expect(h.states).toEqual([])
  })

  it('keeps the payload unsaved after a failure so a later flush can retry it', async () => {
    const h = harness()
    h.flushSave.mockRejectedValueOnce(new Error('disk full'))
    h.autosave.schedule(payload('stroke'))
    await h.autosave.flushNow()
    expect(h.states.at(-1)).toBe('error')
    await h.autosave.flushNow()
    expect(h.flushSave).toHaveBeenCalledTimes(2)
    expect(h.flushSave).toHaveBeenLastCalledWith(payload('stroke'))
    expect(h.states.at(-1)).toBe('saved')
  })

  it('flushes an unsaved payload on dispose (workspace unmount)', async () => {
    const h = harness()
    h.autosave.schedule(payload('stroke'))
    h.autosave.dispose()
    expect(h.flushSave).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.save).not.toHaveBeenCalled()
  })

  it('reports only the outcome of the most recent run', async () => {
    const h = harness()
    let releaseSave: () => void = () => {}
    h.save.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseSave = resolve }))
    h.autosave.schedule(payload('old'))
    await vi.advanceTimersByTimeAsync(500)
    h.autosave.schedule(payload('new'))
    await h.autosave.flushNow()
    expect(h.states.at(-1)).toBe('saved')
    releaseSave()
    await Promise.resolve()
    // The stale debounced save settling later must not overwrite the state.
    expect(h.states.at(-1)).toBe('saved')
  })
})
