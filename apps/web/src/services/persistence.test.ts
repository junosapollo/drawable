import { afterEach, describe, expect, it } from 'vitest'
import { clearRecoveryBuffer, newestRecoveryBuffer, pickNewestPointer, readRecoveryBuffer, writeRecoveryBuffer } from './persistence'
import type { DrawingDocument } from '../lib/types'

function document(id: string): DrawingDocument {
  return { id, title: id, layers: [] } as unknown as DrawingDocument
}

afterEach(() => {
  localStorage.clear()
})

describe('pointer selection', () => {
  it('returns undefined when no tab has saved a drawing', () => {
    expect(pickNewestPointer([])).toBeUndefined()
  })

  it('picks the most recently saved pointer across tabs', () => {
    const records = [
      { key: 'last-document:tab-a', documentId: 'document-a', savedAt: 100 },
      { key: 'last-document:tab-b', documentId: 'document-b', savedAt: 300 },
      { key: 'last-document:tab-c', documentId: 'document-c', savedAt: 200 },
    ]
    expect(pickNewestPointer(records)?.documentId).toBe('document-b')
  })

  it('honours the legacy un-suffixed pointer written by earlier versions', () => {
    const records = [
      { key: 'last-document', documentId: 'legacy-document', savedAt: 500 },
      { key: 'last-document:tab-a', documentId: 'document-a', savedAt: 100 },
    ]
    expect(pickNewestPointer(records)?.documentId).toBe('legacy-document')
  })

  it('keeps the first record on a tie', () => {
    const records = [
      { key: 'last-document:tab-a', documentId: 'document-a', savedAt: 100 },
      { key: 'last-document:tab-b', documentId: 'document-b', savedAt: 100 },
    ]
    expect(pickNewestPointer(records)?.documentId).toBe('document-a')
  })
})

describe('unload recovery buffer', () => {
  it('round-trips a recovery copy', () => {
    writeRecoveryBuffer(document('document-a'), 'layer-2', 1000)
    const recovery = readRecoveryBuffer('document-a')
    expect(recovery?.savedAt).toBe(1000)
    expect(recovery?.activeLayerId).toBe('layer-2')
    expect(recovery?.document.id).toBe('document-a')
  })

  it('ignores corrupted and mismatched copies', () => {
    localStorage.setItem('drawable-recovery:document-a', 'not json{')
    localStorage.setItem('drawable-recovery:document-b', JSON.stringify({ document: { id: 'document-c', layers: [] }, activeLayerId: 'layer-1', savedAt: 1 }))
    localStorage.setItem('drawable-recovery:document-d', JSON.stringify({ document: { id: 'document-d' }, activeLayerId: 'layer-1', savedAt: 1 }))
    expect(readRecoveryBuffer('document-a')).toBeNull()
    expect(readRecoveryBuffer('document-b')).toBeNull()
    expect(readRecoveryBuffer('document-d')).toBeNull()
  })

  it('clears a copy once the database has caught up', () => {
    writeRecoveryBuffer(document('document-a'), 'layer-1', 1000)
    clearRecoveryBuffer('document-a')
    expect(readRecoveryBuffer('document-a')).toBeNull()
  })

  it('finds the newest copy across documents for bare restores', () => {
    writeRecoveryBuffer(document('document-a'), 'layer-1', 1000)
    writeRecoveryBuffer(document('document-b'), 'layer-1', 3000)
    writeRecoveryBuffer(document('document-c'), 'layer-1', 2000)
    expect(newestRecoveryBuffer()?.document.id).toBe('document-b')
    clearRecoveryBuffer('document-b')
    expect(newestRecoveryBuffer()?.document.id).toBe('document-c')
  })
})
