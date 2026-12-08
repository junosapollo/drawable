import type { DrawingDocument, PreparedImport, StoredRasterAsset } from '../lib/types'
import { getTabId } from './tabSession'

const DB_NAME = 'drawable-documents'
const DB_VERSION = 2
const DOCUMENT_STORE = 'documents'
const ASSET_STORE = 'assets'
const IMPORT_STORE = 'imports'
const LEGACY_CURRENT_KEY = 'current'
const LEGACY_PREVIOUS_KEY = 'previous'
// Pointer records are keyed `last-document:<tabId>` so concurrent tabs never
// overwrite each other's restore pointer. Bare loads pick the most recently
// saved pointer (the legacy un-suffixed key sorts into the same key range and
// is still honoured, so pre-existing data migrates without a version bump).
const LAST_DOCUMENT_PREFIX = 'last-document'
const IMPORT_LIFETIME_MS = 30 * 60 * 1000

interface SavedRecord {
  key: string
  schemaVersion: 1 | 2
  savedAt: number
  document: DrawingDocument
  activeLayerId?: string
}

interface PointerRecord {
  key: string
  documentId: string
  savedAt: number
}

interface StagedImportRecord extends PreparedImport {
  token: string
  createdAt: number
  expiresAt: number
}

export interface LoadedDocument {
  document: DrawingDocument
  activeLayerId: string
}

function documentKey(documentId: string, generation: 'current' | 'previous') {
  return `document:${documentId}:${generation}`
}

function pointerKey(tabId: string) {
  return `${LAST_DOCUMENT_PREFIX}:${tabId}`
}

/** Newest pointer wins; ties resolve to the first record seen. */
export function pickNewestPointer(records: PointerRecord[]): PointerRecord | undefined {
  let newest: PointerRecord | undefined
  for (const record of records) {
    if (!newest || record.savedAt > newest.savedAt) newest = record
  }
  return newest
}

// ─── Unload recovery buffer ───────────────────────────────────────────────────
// IndexedDB writes started while a page unloads can be aborted with the page,
// even when their transactions were created synchronously. localStorage setters
// are synchronous and survive teardown, so every flush also leaves a
// per-document recovery copy there; loads prefer it when it is newer than the
// database record. saveDocument clears it once the database has caught up.

const RECOVERY_PREFIX = 'drawable-recovery:'

export interface RecoveryRecord {
  document: DrawingDocument
  activeLayerId: string
  savedAt: number
}

function recoveryKey(documentId: string) {
  return `${RECOVERY_PREFIX}${documentId}`
}

function parseRecovery(raw: string | null, documentId?: string): RecoveryRecord | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as RecoveryRecord
    if (!parsed || typeof parsed.savedAt !== 'number') return null
    if (!parsed.document || typeof parsed.document.id !== 'string') return null
    if (documentId && parsed.document.id !== documentId) return null
    if (!Array.isArray(parsed.document.layers)) return null
    return parsed
  } catch {
    return null
  }
}

export function writeRecoveryBuffer(document: DrawingDocument, activeLayerId: string, savedAt: number): void {
  try {
    localStorage.setItem(recoveryKey(document.id), JSON.stringify({ document, activeLayerId, savedAt } satisfies RecoveryRecord))
  } catch {
    // Quota or blocked storage: the database write below remains the primary path.
    console.warn('[persistence] Could not keep a recovery copy of the drawing; the local database remains the only copy.')
  }
}

export function readRecoveryBuffer(documentId: string): RecoveryRecord | null {
  try {
    return parseRecovery(localStorage.getItem(recoveryKey(documentId)), documentId)
  } catch {
    return null
  }
}

export function clearRecoveryBuffer(documentId: string): void {
  try {
    localStorage.removeItem(recoveryKey(documentId))
  } catch {
    // Nothing to clean up if storage is unavailable.
  }
}

export function newestRecoveryBuffer(): RecoveryRecord | null {
  try {
    let newest: RecoveryRecord | null = null
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (!key?.startsWith(RECOVERY_PREFIX)) continue
      const record = parseRecovery(localStorage.getItem(key))
      if (record && (!newest || record.savedAt > newest.savedAt)) newest = record
    }
    return newest
  } catch {
    return null
  }
}

// The connection is kept open for the lifetime of the page: reopening per
// operation is wasteful, and flushDocument() needs a live handle it can use
// synchronously from a pagehide handler.
let databasePromise: Promise<IDBDatabase> | null = null
let openDatabase: IDBDatabase | null = null

function getDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(DOCUMENT_STORE)) db.createObjectStore(DOCUMENT_STORE, { keyPath: 'key' })
        if (!db.objectStoreNames.contains(ASSET_STORE)) db.createObjectStore(ASSET_STORE, { keyPath: 'id' })
        if (!db.objectStoreNames.contains(IMPORT_STORE)) db.createObjectStore(IMPORT_STORE, { keyPath: 'token' })
      }
      request.onsuccess = () => {
        const db = request.result
        // Another tab upgraded the schema (or the browser closed us): drop the
        // handle so the next operation reopens instead of writing into a stale db.
        db.onversionchange = () => { db.close(); if (openDatabase === db) { openDatabase = null; databasePromise = null } }
        db.onclose = () => { if (openDatabase === db) { openDatabase = null; databasePromise = null } }
        openDatabase = db
        resolve(db)
      }
      request.onerror = () => { databasePromise = null; reject(request.error) }
    })
  }
  return databasePromise
}

function requestValue<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function completeTransaction(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

async function readDocumentRecord(db: IDBDatabase, key: string) {
  return requestValue(db.transaction(DOCUMENT_STORE).objectStore(DOCUMENT_STORE).get(key)) as Promise<SavedRecord | undefined>
}

function asLoaded(record: SavedRecord | undefined): LoadedDocument | null {
  if (!record || (record.schemaVersion !== 1 && record.schemaVersion !== 2)) return null
  return { document: record.document, activeLayerId: record.activeLayerId ?? record.document.layers[0]?.id ?? 'layer-1' }
}

async function loadKeyedDocument(db: IDBDatabase, documentId: string): Promise<LoadedDocument | null> {
  const current = await readDocumentRecord(db, documentKey(documentId, 'current'))
  const record = current ?? await readDocumentRecord(db, documentKey(documentId, 'previous'))
  // A flush that died mid-unload leaves the recovery copy ahead of the record.
  const recovery = readRecoveryBuffer(documentId)
  if (recovery && (!record || recovery.savedAt >= record.savedAt)) {
    return { document: recovery.document, activeLayerId: recovery.activeLayerId }
  }
  return asLoaded(record)
}

async function readPointerRecords(db: IDBDatabase) {
  return new Promise<PointerRecord[]>((resolve, reject) => {
    const range = IDBKeyRange.bound(LAST_DOCUMENT_PREFIX, `${LAST_DOCUMENT_PREFIX}\uffff`)
    const request = db.transaction(DOCUMENT_STORE).objectStore(DOCUMENT_STORE).openCursor(range)
    const records: PointerRecord[] = []
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) {
        resolve(records)
        return
      }
      records.push(cursor.value as PointerRecord)
      cursor.continue()
    }
    request.onerror = () => reject(request.error)
  })
}

export async function loadDocument(documentId?: string): Promise<LoadedDocument | null> {
  const db = await getDatabase()
  if (documentId) return loadKeyedDocument(db, documentId)
  const newest = pickNewestPointer(await readPointerRecords(db))
  // A recovery copy can be the only trace of a drawing whose every database
  // write died mid-unload, so it participates in "the last drawing" too.
  const recovery = newestRecoveryBuffer()
  const resumeId = recovery && (!newest || recovery.savedAt >= newest.savedAt) ? recovery.document.id : newest?.documentId
  if (resumeId) {
    const pointed = await loadKeyedDocument(db, resumeId)
    if (pointed) return pointed
  }
  const legacyCurrent = asLoaded(await readDocumentRecord(db, LEGACY_CURRENT_KEY))
  if (legacyCurrent) return legacyCurrent
  return asLoaded(await readDocumentRecord(db, LEGACY_PREVIOUS_KEY))
}

export async function saveDocument(document: DrawingDocument, activeLayerId: string) {
  const db = await getDatabase()
  const savedAt = Date.now()
  const currentKey = documentKey(document.id, 'current')
  const transaction = db.transaction(DOCUMENT_STORE, 'readwrite')
  const store = transaction.objectStore(DOCUMENT_STORE)
  // One transaction: rotate the previous generation, write the record, and bump
  // this tab's pointer atomically so a crash can never pair a new pointer with
  // an old document.
  const request = store.get(currentKey)
  request.onsuccess = () => {
    const current = request.result as SavedRecord | undefined
    if (current) store.put({ ...current, key: documentKey(document.id, 'previous') })
    store.put({ key: currentKey, schemaVersion: 2, savedAt, document, activeLayerId } satisfies SavedRecord)
    store.put({ key: pointerKey(getTabId()), documentId: document.id, savedAt } satisfies PointerRecord)
  }
  await completeTransaction(transaction)
  // The record is durable now; the recovery copy has served its purpose.
  clearRecoveryBuffer(document.id)
}

/**
 * Urgent save for pagehide/visibilitychange. When the connection is already
 * open, the transaction and its writes are enqueued synchronously so the commit
 * is owned by the browser process and survives the page dying mid-handler. It
 * intentionally skips the previous-generation rotation (that read callback may
 * never run during unload); regular saves keep rotating.
 */
export function flushDocument(document: DrawingDocument, activeLayerId: string): Promise<void> {
  // Synchronous and teardown-proof first: the recovery copy is what guarantees
  // the stroke survives even if the database transaction below dies with the
  // page. It is cleared when the next regular save commits.
  writeRecoveryBuffer(document, activeLayerId, Date.now())
  const db = openDatabase
  if (db) {
    try {
      const savedAt = Date.now()
      const transaction = db.transaction(DOCUMENT_STORE, 'readwrite')
      const store = transaction.objectStore(DOCUMENT_STORE)
      store.put({ key: documentKey(document.id, 'current'), schemaVersion: 2, savedAt, document, activeLayerId } satisfies SavedRecord)
      store.put({ key: pointerKey(getTabId()), documentId: document.id, savedAt } satisfies PointerRecord)
      return completeTransaction(transaction)
    } catch {
      // The cached handle went stale; fall through to the regular save path.
    }
  }
  return saveDocument(document, activeLayerId)
}

/**
 * Ask the browser not to evict the local drawing database under storage
 * pressure. Best-effort: unsupported or refused storage must never break the
 * workspace.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function loadRasterAsset(assetId: string): Promise<StoredRasterAsset | null> {
  const db = await getDatabase()
  return requestValue(db.transaction(ASSET_STORE).objectStore(ASSET_STORE).get(assetId)) as Promise<StoredRasterAsset | null>
}

export async function stageImport(prepared: PreparedImport) {
  const db = await getDatabase()
  const token = crypto.randomUUID()
  const createdAt = Date.now()
  await requestValue(db.transaction(IMPORT_STORE, 'readwrite').objectStore(IMPORT_STORE).put({
    ...prepared,
    token,
    createdAt,
    expiresAt: createdAt + IMPORT_LIFETIME_MS,
  } satisfies StagedImportRecord))
  return token
}

export async function materializeStagedImport(token: string): Promise<LoadedDocument | null> {
  const db = await getDatabase()
  const staged = await requestValue(db.transaction(IMPORT_STORE).objectStore(IMPORT_STORE).get(token)) as StagedImportRecord | undefined
  if (!staged || staged.expiresAt <= Date.now()) return null
  const document = structuredClone(staged.document)
  document.id = `document-${crypto.randomUUID()}`
  document.revision = 0
  document.updatedAt = Date.now()
  const savedAt = Date.now()
  const transaction = db.transaction([DOCUMENT_STORE, ASSET_STORE], 'readwrite')
  const documents = transaction.objectStore(DOCUMENT_STORE)
  const assets = transaction.objectStore(ASSET_STORE)
  for (const asset of staged.assets) assets.put(asset)
  documents.put({ key: documentKey(document.id, 'current'), schemaVersion: 2, savedAt, document, activeLayerId: staged.activeLayerId } satisfies SavedRecord)
  documents.put({ key: pointerKey(getTabId()), documentId: document.id, savedAt } satisfies PointerRecord)
  await completeTransaction(transaction)
  return { document, activeLayerId: staged.activeLayerId }
}

export async function cleanupExpiredImports() {
  const db = await getDatabase()
  const transaction = db.transaction(IMPORT_STORE, 'readwrite')
  const request = transaction.objectStore(IMPORT_STORE).openCursor()
  request.onsuccess = () => {
    const cursor = request.result
    if (!cursor) return
    if ((cursor.value as StagedImportRecord).expiresAt <= Date.now()) cursor.delete()
    cursor.continue()
  }
  await completeTransaction(transaction)
}
