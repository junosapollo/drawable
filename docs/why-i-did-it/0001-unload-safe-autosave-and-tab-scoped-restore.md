# Why I did it 0001 — Unload-safe autosave and tab-scoped restore

Date: 2026-12-08

## Context

Autosave debounced edits by 500 ms and never flushed at page boundaries, so
closing or reloading the tab within the debounce window silently lost the last
stroke (the e2e suite papered over this with `waitForTimeout(900)`). Every save
also overwrote a single global `last-document` pointer in IndexedDB, so two tabs
on different drawings clobbered each other and a reload could offer to restore
the *other* tab's drawing. Finally, the drawing database was ordinary
best-effort storage that browsers may evict under pressure.

## Decisions

### 1. Flush the pending save at every leave boundary

The autosave controller (`services/autosave.ts`) tracks the latest unsaved
payload and exposes `flushNow()`, wired to `beforeunload`, `pagehide`,
`visibilitychange → hidden`, and workspace unmount.

Measured behavior in Chromium (probe matrix: reload / tab close with and
without `beforeunload`, writes from `beforeunload` / `pagehide` /
`visibilitychange`):

- Writes started while the page merely hides (tab switch, app switch) commit
  normally — the page stays alive.
- Writes started during teardown are racy. `beforeunload`-time writes usually
  commit (the renderer survives ~20 ms longer than at `pagehide`), but even a
  synchronously-created IndexedDB transaction with `IDBTransaction.commit()`
  can be aborted when the page dies — observed in ~10–25 % of rapid
  draw-then-close runs. Only `localStorage`/`sessionStorage` setters are
  synchronous and reliably survive teardown.

Therefore `flushDocument` writes a per-document localStorage recovery copy
(`drawable-recovery:<documentId>` with `savedAt`) *first*, then attempts the
IndexedDB write (no previous-generation rotation on the urgent path; regular
saves keep rotating). `loadDocument` prefers a recovery copy newer than the
record; `saveDocument` clears the copy once the database has caught up;
discarding a restore offer clears it explicitly. Copies are per document so
concurrent tabs cannot clobber each other's recovery state.

Alternatives considered:

- *Prompt via `beforeunload`* — hostile UX and useless on mobile.
- *Save every stroke (no debounce)* — write amplification on busy canvases.
- *IndexedDB-only flush with explicit `commit()`* — still lost on teardown.

Consequences: a `beforeunload` listener can exclude the page from the
back/forward cache in some Chromium versions (a startup from IndexedDB is fast,
and data safety wins). Recovery copies consume localStorage quota; writes are
wrapped and degrade to database-only on `QuotaExceededError`. A discarded
restore offer deletes its copy; an offer left unchosen survives across sessions
until adopted or discarded.

### 2. Per-tab pointer records with newest-wins bare restore

The single `last-document` pointer is replaced by per-tab records
(`last-document:<tabId>`, tab id from `sessionStorage`) written on every save —
no tab can overwrite another's pointer. Restore resolution, in order:

1. `?document=` URL — pinned on activation *and* when a restore offer is shown,
   so a refresh always re-offers the same drawing.
2. The in-tab resume id (JS-memory only) — returns a tab to its own drawing
   after client-side navigation (workspace switcher), where the URL is bare.
3. Most recently saved across all pointer records and recovery copies — a bare
   `/draw` in a fresh context continues "your last drawing" anywhere.
4. Legacy `current`/`previous` records from schema v1.

The memory-only resume id is deliberate: a sessionStorage-backed one would make
every bare load resume *this tab's* older drawing and break the established
meaning of "Continue your last drawing?" (most recent drawing anywhere), which
the e2e suite asserts. Legacy pointers stay readable inside the same key range,
so no schema bump was needed.

Alternatives considered:

- *Per-tab-first lookup everywhere* — conflicts with "continue your last
  drawing" semantics for fresh contexts (rejected).
- *Keep the global pointer, pin URLs only* — loses data model honesty; the
  pointer remains a cross-tab clobber point (rejected).

### 3. Request persistent storage

On workspace startup, `navigator.storage.persist()` is called (best-effort,
failures ignored) so the browser is asked not to evict the drawing database
under storage pressure.

## Second-order effects

- Cross-tab editing of the *same* drawing is still prevented by the document
  lease (`documentLock`), which copies the drawing for the second tab.
- Canvas input is gated on `hasHydrated` (live store read): strokes made before
  the saved drawing loads would otherwise be discarded by activation — an
  adjacent silent data-loss window found while stabilizing the tests.
- `/record`'s recorder store hydrates immediately (blank document, no load
  step) so the input gate does not affect it.
