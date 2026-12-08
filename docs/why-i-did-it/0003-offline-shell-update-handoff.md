# Why I did it 0003 — Prompted updates, cross-tab hand-off, install affordance

Date: 2026-12-08

## Context

Once the app shell is precached (ADR 0002), a deploy creates two builds that can
be live at the same time: the one the open tab is running and the one on the
server. Lazy routes make this sharp — `DrawPage`, `CuratePage`, `RecordPage`, …
are separate hashed chunks, fetched on first navigation. If a new worker
activates and drops the old precache while a tab still runs the old JS, the next
lazy navigation in that tab requests a chunk that no longer exists and the app
breaks offline.

The workspace also has strong data-safety semantics (ADR 0001): strokes are
debounced 500 ms and flushed at `pagehide`. Any update mechanism that reloads
unannounced would sit right on top of those guarantees.

## Decisions

### 1. `registerType: 'prompt'`, never `autoUpdate`

The new worker installs, precaches, then **waits**. A banner offers "Reload" or
"Remind me later"; accepting posts `SKIP_WAITING`. `skipWaiting` and
`clientsClaim` are explicitly `false`.

Alternatives considered:

- *`autoUpdate`* (skipWaiting + reload when idle) — simplest, but it reloads a
  drawing session because a deploy happened. With `clientClaim` it also switches
  control on the very first visit, which enlarges the window where the page and
  the precache disagree. Rejected.
- *No update path at all* — users on the old build keep a consistent working
  app, but installed apps stay open for days and would never see a fix. Rejected
  once polling was cheap.
- *Reload on `visibilitychange` when an update exists* — surprising (you come
  back to a tab and it restarts under you) and racy against a resumed stroke.

Accepting the update reloads the page, which fires `pagehide`, so the existing
unload-safe flush runs and no stroke is lost. That is why the banner can state
"your drawing is saved on this device".

### 2. Sibling tabs reload on `controllerchange`

When tab A accepts, tab B is now an old page under a new precache. Both
`register.ts` and the workbox client are guarded with a `reloading` flag and
reload once on `controllerchange` (ignoring the swap this tab itself requested).

Trade-off: tab B restarts without being asked. The alternative — leaving it
running against a precache that no longer has its chunks — fails later and
silently, on whichever lazy route the user opens next. A restart at a known
moment that flushes the pending save is the safer failure.

### 3. Update checks while visible, throttled

`visibilitychange → visible` triggers `registration.update()` at most once every
30 minutes. Installed apps can live for days in a background process; without
this they would only ever discover a deploy on a cold start.

### 4. Install affordance is honest about platforms

Chromium fires `beforeinstallprompt`; the settings dialog then offers an
"Install drawable" button. Safari has no such event and iPads are the main
target, so on iOS the same row explains Share → Add to Home Screen instead. A
window already running standalone reports itself as installed and stops
offering.

### 5. Failures are logged, not hidden, and not user-facing

Registration and update failures are not actionable for a drawing app: the
canvas still works from IndexedDB. `register.ts` emits one structured
`console.warn('[pwa] …', { reason })` per failure and a single `failed`
lifecycle state, which the settings row surfaces as "Unavailable for this
session — drawings still save locally". Nothing throws into app boot:
`bootstrapOfflineShell()` is wrapped, and the whole PWA layer degrades to a
local-only SPA.

## Consequences

- A user who dismisses the prompt keeps a consistent (old) build; the next
  deploy asks again (`update-available` clears `refreshDismissed`).
- First install does not take control of the current page (`clientsClaim:
  false`), so the offline shell starts applying from the next load. Prior
  `pagehide` flushes are unaffected.
- The dev server never registers a worker (`import.meta.env.PROD` guard plus
  `virtual:pwa-register`'s dev stub), so `npm run dev` cannot show a stale build.
  The settings row says "Built for production" instead of pretending to prepare.
- Testing splits cleanly: state reduction and the update hand-off are unit
  tested (`src/services/pwa/*.test.ts`), while "reload with the network off"
  runs in Playwright's `pwa` project against `vite preview`, because it needs a
  real service worker.
