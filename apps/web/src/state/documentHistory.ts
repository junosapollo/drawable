import type { DrawingDocument, DrawingLayer, DrawingOperation, TraceState } from '../lib/types'

type LayerSettings = Pick<DrawingLayer, 'name' | 'visible' | 'opacity'>
type TracePatch = Partial<Pick<TraceState, 'assetId' | 'imageUrl' | 'visible' | 'opacity' | 'scale'>>

export interface HistoryLimits {
  maxEntries: number
  maxBytes: number
}

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = {
  maxEntries: 500,
  maxBytes: 32 * 1024 * 1024,
}

export type HistoryEntry = { bytes: number } & (
  | { kind: 'operation_appended'; layerId: string; operation: DrawingOperation }
  | { kind: 'layer_properties_changed'; layerId: string; before: LayerSettings; after: LayerSettings }
  | { kind: 'layer_moved'; layerId: string; from: number; to: number }
  | { kind: 'layer_cleared'; layerId: string; operations: DrawingOperation[] }
  | { kind: 'title_changed'; before: string; after: string }
  | {
      kind: 'trace_changed'
      // Only the fields the command actually wrote. `imageUrl` is included for
      // setTrace/clearTrace and deliberately excluded from updateTrace so a
      // later setResolvedTraceImage() is not clobbered by redo.
      before: TracePatch
      after: TracePatch
    }
)

const POINT_BYTES = 48 // conservative: 4 numbers plus per-point object overhead
const OPERATION_OVERHEAD = 96

export function estimateOperationBytes(operation: DrawingOperation): number {
  if (operation.kind === 'stroke') {
    return OPERATION_OVERHEAD + operation.points.length * POINT_BYTES
  }
  return OPERATION_OVERHEAD + 64
}

function patchLength(patch: TracePatch): number {
  return (patch.imageUrl?.length ?? 0) + (patch.assetId?.length ?? 0)
}

export function operationAppendedEntry(layerId: string, operation: DrawingOperation): HistoryEntry {
  return {
    kind: 'operation_appended',
    layerId,
    operation,
    bytes: estimateOperationBytes(operation),
  }
}

export function layerPropertiesChangedEntry(
  layerId: string,
  before: LayerSettings,
  after: LayerSettings,
): HistoryEntry {
  return {
    kind: 'layer_properties_changed',
    layerId,
    before,
    after,
    bytes: 128 + 2 * (before.name.length + after.name.length),
  }
}

export function layerMovedEntry(layerId: string, from: number, to: number): HistoryEntry {
  return { kind: 'layer_moved', layerId, from, to, bytes: 128 }
}

const CLEAR_ENTRY_BYTES = 128

export function layerClearedEntry(layerId: string, operations: DrawingOperation[]): HistoryEntry {
  // Charge only the clear record's own metadata overhead; shared operation objects
  // and immutable `points` arrays are deduplicated by identity during budget accounting.
  return { kind: 'layer_cleared', layerId, operations, bytes: CLEAR_ENTRY_BYTES }
}

export function titleChangedEntry(before: string, after: string): HistoryEntry {
  return {
    kind: 'title_changed',
    before,
    after,
    bytes: 64 + 2 * (before.length + after.length),
  }
}

export function traceChangedEntry(before: TracePatch, after: TracePatch): HistoryEntry {
  return {
    kind: 'trace_changed',
    before,
    after,
    bytes: 128 + 2 * (patchLength(before) + patchLength(after)),
  }
}

function findLayer(document: DrawingDocument, layerId: string) {
  return document.layers.find((layer) => layer.id === layerId)
}

function replaceLayer(
  document: DrawingDocument,
  layerId: string,
  update: (layer: DrawingLayer) => DrawingLayer,
): DrawingDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId)
  const current = index >= 0 ? document.layers[index] : undefined
  if (!current) return document
  const next = update(current)
  if (next === current) return document
  const layers = document.layers.slice()
  layers[index] = next
  return { ...document, layers }
}

function moveLayerTo(document: DrawingDocument, layerId: string, target: number): DrawingDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId)
  if (index < 0 || target < 0 || target >= document.layers.length || index === target) return document
  const layers = document.layers.slice()
  const [layer] = layers.splice(index, 1)
  if (!layer) return document
  layers.splice(target, 0, layer)
  return { ...document, layers }
}

function removeLastOperationById(operations: DrawingOperation[], operationId: string): DrawingOperation[] {
  if (operations.at(-1)?.id === operationId) return operations.slice(0, -1)
  for (let index = operations.length - 1; index >= 0; index -= 1) {
    if (operations[index]?.id === operationId) {
      return [...operations.slice(0, index), ...operations.slice(index + 1)]
    }
  }
  return operations
}

export function applyHistoryEntry(
  document: DrawingDocument,
  entry: HistoryEntry,
  direction: 'undo' | 'redo',
): DrawingDocument {
  switch (entry.kind) {
    case 'operation_appended': {
      const layer = findLayer(document, entry.layerId)
      if (!layer) return document
      if (direction === 'redo') {
        if (layer.operations.some((operation) => operation.id === entry.operation.id)) return document
        return replaceLayer(document, entry.layerId, (current) => ({
          ...current,
          operations: [...current.operations, entry.operation],
        }))
      }
      return replaceLayer(document, entry.layerId, (current) => {
        const operations = removeLastOperationById(current.operations, entry.operation.id)
        return operations === current.operations ? current : { ...current, operations }
      })
    }
    case 'layer_properties_changed': {
      const patch = direction === 'redo' ? entry.after : entry.before
      return replaceLayer(document, entry.layerId, (layer) => {
        if (layer.name === patch.name && layer.visible === patch.visible && layer.opacity === patch.opacity) {
          return layer
        }
        return { ...layer, ...patch }
      })
    }
    case 'layer_moved':
      return moveLayerTo(
        document,
        entry.layerId,
        direction === 'redo' ? entry.to : entry.from,
      )
    case 'layer_cleared':
      return replaceLayer(document, entry.layerId, (layer) => {
        if (direction === 'redo' && layer.operations.length === 0) return layer
        if (direction === 'undo' && layer.operations === entry.operations) return layer
        return {
          ...layer,
          operations: direction === 'redo' ? [] : entry.operations,
        }
      })
    case 'title_changed': {
      const title = direction === 'redo' ? entry.after : entry.before
      return title === document.title ? document : { ...document, title }
    }
    case 'trace_changed': {
      const patch = direction === 'redo' ? entry.after : entry.before
      const trace = document.trace
      const changed = (Object.keys(patch) as (keyof TracePatch)[]).some(
        (key) => patch[key] !== undefined && patch[key] !== trace[key],
      )
      return changed ? { ...document, trace: { ...trace, ...patch } } : document
    }
    default: {
      const exhaustive: never = entry
      return exhaustive
    }
  }
}

function applyPayload(
  counts: Map<object, number>,
  key: object,
  bytes: number,
  mode: 'acquire' | 'release',
): number {
  const count = counts.get(key) ?? 0
  if (mode === 'acquire') {
    counts.set(key, count + 1)
    return count === 0 ? bytes : 0
  }
  if (count === 0) return 0
  if (count === 1) {
    counts.delete(key)
    return -bytes
  }
  counts.set(key, count - 1)
  return 0
}

function applyOperationPayloads(
  operation: DrawingOperation,
  counts: Map<object, number>,
  mode: 'acquire' | 'release',
): number {
  const opBytes = operation.kind === 'stroke' ? OPERATION_OVERHEAD : OPERATION_OVERHEAD + 64
  let delta = applyPayload(counts, operation, opBytes, mode)
  if (operation.kind === 'stroke') {
    delta += applyPayload(counts, operation.points, operation.points.length * POINT_BYTES, mode)
  }
  return delta
}

function applyEntryBudget(
  entry: HistoryEntry,
  counts: Map<object, number>,
  mode: 'acquire' | 'release',
): number {
  if (entry.kind === 'operation_appended') {
    // Respect explicit synthetic `bytes` overrides used in unit tests; otherwise
    // ref-count the shared operation and immutable `points` array by identity.
    if (entry.bytes === estimateOperationBytes(entry.operation)) {
      return applyOperationPayloads(entry.operation, counts, mode)
    }
    return mode === 'acquire' ? entry.bytes : -entry.bytes
  }
  if (entry.kind === 'layer_cleared') {
    let delta = mode === 'acquire' ? entry.bytes : -entry.bytes
    for (const operation of entry.operations) {
      delta += applyOperationPayloads(operation, counts, mode)
    }
    return delta
  }
  return mode === 'acquire' ? entry.bytes : -entry.bytes
}

/** Estimate retained history bytes across `entries`, charging shared operation payloads once by identity. */
export function estimateHistoryBytes(entries: readonly HistoryEntry[]): number {
  const counts = new Map<object, number>()
  let total = 0
  for (const entry of entries) {
    total += applyEntryBudget(entry, counts, 'acquire')
  }
  return total
}

function trimEntries(
  entries: HistoryEntry[],
  limits: HistoryLimits,
  evictFrom: 'start' | 'end',
): HistoryEntry[] {
  const counts = new Map<object, number>()
  let total = 0
  for (const entry of entries) {
    total += applyEntryBudget(entry, counts, 'acquire')
  }
  let start = 0
  let end = entries.length
  // Keep at least the newest entry even if it alone exceeds maxBytes.
  while (end - start > limits.maxEntries || (total > limits.maxBytes && end - start > 1)) {
    const evicted = evictFrom === 'start' ? entries[start++]! : entries[--end]!
    total += applyEntryBudget(evicted, counts, 'release')
  }
  return start === 0 && end === entries.length ? entries : entries.slice(start, end)
}

export function trimPast(entries: HistoryEntry[], limits: HistoryLimits): HistoryEntry[] {
  return trimEntries(entries, limits, 'start')
}

export function trimFuture(entries: HistoryEntry[], limits: HistoryLimits): HistoryEntry[] {
  return trimEntries(entries, limits, 'end')
}
