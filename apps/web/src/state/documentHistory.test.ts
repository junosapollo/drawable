import { describe, expect, it } from 'vitest'
import type { DrawingDocument, DrawingLayer, DrawingOperation, StrokeOperation } from '../lib/types'
import {
  DEFAULT_HISTORY_LIMITS,
  applyHistoryEntry,
  estimateHistoryBytes,
  estimateOperationBytes,
  layerClearedEntry,
  layerMovedEntry,
  layerPropertiesChangedEntry,
  operationAppendedEntry,
  titleChangedEntry,
  traceChangedEntry,
  trimFuture,
  trimPast,
  type HistoryEntry,
} from './documentHistory'

function layer(id: string, operations: DrawingOperation[] = []): DrawingLayer {
  return { id, name: id, visible: true, opacity: 1, operations }
}

function documentWith(layers: DrawingLayer[]): DrawingDocument {
  return {
    id: 'document-1',
    title: 'Untitled drawing',
    revision: 3,
    updatedAt: 1,
    layers,
    trace: { assetId: null, imageUrl: null, visible: true, opacity: 0.3, scale: 1 },
  }
}

function stroke(id: string, pointCount = 2): StrokeOperation {
  return {
    id,
    kind: 'stroke',
    tool: 'pressure',
    points: Array.from({ length: pointCount }, (_, index) => ({ x: index, y: index, pressure: 0.5, time: index })),
    size: 8,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: false,
    createdAt: 0,
  }
}

describe('document history entries', () => {
  it('estimates operation bytes without walking point objects', () => {
    expect(estimateOperationBytes(stroke('a', 10))).toBe(96 + 10 * 48)
    expect(estimateOperationBytes({ id: 'r', kind: 'raster', assetId: 'asset', x: 0, y: 0, width: 1, height: 1, createdAt: 0 })).toBe(96 + 64)
  })

  it('appends on redo and removes on undo while sharing untouched layers', () => {
    const first = stroke('first')
    const second = stroke('second')
    const base = documentWith([layer('layer-1', [first]), layer('layer-2')])
    const entry = operationAppendedEntry('layer-1', second)

    const appended = applyHistoryEntry(base, entry, 'redo')
    expect(appended.layers[0]?.operations).toEqual([first, second])
    expect(appended.layers[1]).toBe(base.layers[1])
    expect(base.layers[0]?.operations).toEqual([first])

    expect(applyHistoryEntry(appended, entry, 'redo')).toBe(appended)

    const removed = applyHistoryEntry(appended, entry, 'undo')
    expect(removed.layers[0]?.operations).toEqual([first])
    expect(removed.layers[1]).toBe(base.layers[1])
  })

  it('rejects non-adjacent duplicate operation IDs on redo and removes only one matching ID on undo', () => {
    const first = stroke('dup')
    const middle = stroke('middle')
    const duplicate = stroke('dup')
    const base = documentWith([layer('layer-1', [first, middle])])

    // Non-adjacent duplicate ID on redo must be a no-op returning the exact document.
    expect(applyHistoryEntry(base, operationAppendedEntry('layer-1', duplicate), 'redo')).toBe(base)

    // Imported/pre-existing duplicate IDs: undoing when not last removes only the last match.
    const withExistingDuplicate = documentWith([layer('layer-1', [first, duplicate, middle])])
    const undone = applyHistoryEntry(withExistingDuplicate, operationAppendedEntry('layer-1', duplicate), 'undo')
    expect(undone.layers[0]?.operations).toEqual([first, middle])

    // Undoing a missing operation ID is also a no-op returning the exact document.
    expect(applyHistoryEntry(base, operationAppendedEntry('layer-1', stroke('missing')), 'undo')).toBe(base)
  })

  it('restores layer settings without touching operations', () => {
    const operations = [stroke('a')]
    const base = documentWith([layer('layer-1', operations)])
    const entry = layerPropertiesChangedEntry(
      'layer-1',
      { name: 'layer-1', visible: true, opacity: 1 },
      { name: 'Inks', visible: false, opacity: 0.4 },
    )

    const changed = applyHistoryEntry(base, entry, 'redo')
    expect(changed.layers[0]).toMatchObject({ name: 'Inks', visible: false, opacity: 0.4 })
    expect(changed.layers[0]?.operations).toBe(operations)

    const restored = applyHistoryEntry(changed, entry, 'undo')
    expect(restored.layers[0]).toMatchObject({ name: 'layer-1', visible: true, opacity: 1 })
    expect(restored.layers[0]?.operations).toBe(operations)
  })

  it('moves layers by index and reverses the move', () => {
    const base = documentWith([layer('a'), layer('b'), layer('c')])
    const entry = layerMovedEntry('a', 0, 2)
    const moved = applyHistoryEntry(base, entry, 'redo')
    expect(moved.layers.map((item) => item.id)).toEqual(['b', 'c', 'a'])
    expect(applyHistoryEntry(moved, entry, 'undo').layers.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    expect(applyHistoryEntry(base, layerMovedEntry('a', 0, 5), 'redo')).toBe(base)
  })

  it('retains the removed operations array for a clear without double-counting its bytes', () => {
    const operations = [stroke('a'), stroke('b')]
    const operationsBytes = operations.reduce((sum, operation) => sum + estimateOperationBytes(operation), 0)
    const base = documentWith([layer('layer-1', operations)])
    const entry = layerClearedEntry('layer-1', operations)
    expect(entry.bytes).toBe(128)
    expect(entry.bytes).toBeLessThan(operationsBytes)
    expect(estimateHistoryBytes([entry])).toBe(128 + operationsBytes)

    const cleared = applyHistoryEntry(base, entry, 'redo')
    expect(cleared.layers[0]?.operations).toEqual([])
    const restored = applyHistoryEntry(cleared, entry, 'undo')
    expect(restored.layers[0]?.operations).toBe(operations)
  })

  it('applies partial trace patches and leaves untouched fields alone', () => {
    const base = documentWith([layer('layer-1')])
    const entry = traceChangedEntry({ opacity: 0.3 }, { opacity: 0.6 })
    const changed = applyHistoryEntry(base, entry, 'redo')
    expect(changed.trace).toMatchObject({ opacity: 0.6, assetId: null, imageUrl: null, visible: true })
    expect(changed.layers).toBe(base.layers)
    expect(applyHistoryEntry(changed, entry, 'undo').trace.opacity).toBe(0.3)
  })

  it('applies title changes and ignores unknown layers', () => {
    const base = documentWith([layer('layer-1')])
    const entry = titleChangedEntry('Untitled drawing', 'Sketch')
    const changed = applyHistoryEntry(base, entry, 'redo')
    expect(changed.title).toBe('Sketch')
    expect(changed.layers).toBe(base.layers)
    expect(applyHistoryEntry(changed, entry, 'undo').title).toBe('Untitled drawing')
    expect(applyHistoryEntry(base, operationAppendedEntry('missing', stroke('x')), 'redo')).toBe(base)
  })
})

describe('history trimming', () => {
  const entry = (bytes: number): HistoryEntry => ({
  kind: 'operation_appended',
  layerId: 'layer-1',
  operation: stroke('a'),
  bytes,
})

  it('keeps the newest entries within the count limit', () => {
    const entries = [entry(1), entry(2), entry(3), entry(4)]
    expect(trimPast(entries, { maxEntries: 2, maxBytes: 100 })).toEqual([entries[2], entries[3]])
  })

  it('evicts the oldest past entries to satisfy the byte budget', () => {
    const entries = [entry(50), entry(50), entry(50)]
    expect(trimPast(entries, { maxEntries: 10, maxBytes: 60 })).toEqual([entries[2]])
  })

  it('always keeps the newest past entry even when it exceeds the budget alone', () => {
    const entries = [entry(50), entry(500)]
    expect(trimPast(entries, { maxEntries: 10, maxBytes: 100 })).toEqual([entries[1]])
  })

  it('drops the deepest future entries first', () => {
    const entries = [entry(1), entry(2), entry(3), entry(4)]
    expect(trimFuture(entries, { maxEntries: 2, maxBytes: 100 })).toEqual([entries[0], entries[1]])
    expect(trimFuture(entries, { maxEntries: 10, maxBytes: 6 })).toEqual([entries[0], entries[1], entries[2]])
  })

  it('exposes the documented default limits', () => {
    expect(DEFAULT_HISTORY_LIMITS).toEqual({ maxEntries: 500, maxBytes: 32 * 1024 * 1024 })
  })
})

describe('shared payload ref-counting', () => {
  it('charges shared stroke payloads once across operation_appended and layer_cleared', () => {
    const strokes = Array.from({ length: 4 }, (_, index) => stroke(`s-${index}`, 50))
    const perStroke = estimateOperationBytes(strokes[0]!)
    const appends = strokes.map((item) => operationAppendedEntry('layer-1', item))
    const clear = layerClearedEntry('layer-1', strokes)
    const entries = [...appends, clear]

    expect(estimateHistoryBytes(entries)).toBe(4 * perStroke + 128)
    expect(trimPast(entries, { maxEntries: 10, maxBytes: 4 * perStroke + 128 })).toEqual(entries)
    expect(trimFuture(entries, { maxEntries: 10, maxBytes: 4 * perStroke + 128 })).toEqual(entries)
  })

  it('keeps charging pinned operations on clear after prior appends are evicted, and releases on clear eviction', () => {
    const strokes = Array.from({ length: 4 }, (_, index) => stroke(`s-${index}`, 50))
    const perStroke = estimateOperationBytes(strokes[0]!)
    const appends = strokes.map((item) => operationAppendedEntry('layer-1', item))
    const clear = layerClearedEntry('layer-1', strokes)
    const afterClear = titleChangedEntry('Untitled', 'After clear')
    const entries = [...appends, clear, afterClear]

    // Evicting `appends` alone does not free `strokes` because `clear` still pins them;
    // `clear` itself must be evicted to drop retained bytes below maxBytes.
    expect(trimPast(entries, { maxEntries: 10, maxBytes: 4 * perStroke + 128 })).toEqual([afterClear])
    expect(estimateHistoryBytes([clear])).toBe(4 * perStroke + 128)
  })

  it('counts repeated clear entries sharing the same operations array once', () => {
    const strokes = Array.from({ length: 3 }, (_, index) => stroke(`s-${index}`, 40))
    const perStroke = estimateOperationBytes(strokes[0]!)
    const firstClear = layerClearedEntry('layer-1', strokes)
    const secondClear = layerClearedEntry('layer-1', strokes)

    expect(estimateHistoryBytes([firstClear, secondClear])).toBe(3 * perStroke + 256)
    expect(trimFuture([firstClear, secondClear], { maxEntries: 10, maxBytes: 3 * perStroke + 256 })).toEqual([
      firstClear,
      secondClear,
    ])
    expect(trimFuture([firstClear, secondClear], { maxEntries: 10, maxBytes: 3 * perStroke + 128 })).toEqual([
      firstClear,
    ])
  })
})
