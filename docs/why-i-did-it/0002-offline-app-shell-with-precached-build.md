# Why I did it 0002 — Offline app shell with a precached Vite build

Date: 2026-12-08

## Context

Everything the product promises is local: drawings live in IndexedDB, fixture
search is procedural, and no backend is required. Yet the shipped app could not
actually be used locally:

- `index.html` had no favicon, no manifest, and no service worker, so a reload
  needed `vite dev` (or a server) to be running.
- There was no installable app. On iPad that is not cosmetic: a Safari *tab* can
  be evicted under memory pressure, losing the workspace; an installed web app
  gets its own process and is far less likely to be discarded.
- Assets were fetched with hashed names and default HTTP caching, so "offline"
  depended on the browser cache happening to hold every chunk — including lazy
  route chunks that are only fetched when you first open `/curate` or `/record`.

Constraints: the frontend must stay a static bundle (no server rendering), real
search mode proxies `/api` to an optional local FastAPI process, and the app must
keep working when service workers are unavailable or refuse to install (private
mode, storage disabled).

## Decisions

### 1. `vite-plugin-pwa` (Workbox `generateSW`) instead of a hand-written worker

We precache the whole build output: 34 files, ~830 KiB, including JS, CSS,
`index.html`, the Inter woff2 subsets, icons, and the manifest itself.

Alternatives considered:

- *Hand-rolled service worker* — full control, no build-time dependency, but we
  would reimplement revision hashing, cache cleanup, and navigation fallback,
  and would own the "stale chunk after deploy" class of bugs. Rejected: the
  interesting work here is the app, not cache plumbing.
- *`injectManifest` (custom Workbox worker)* — same dependency, more code, only
  worth it if we needed custom routing. We need two rules.
- *Do nothing, rely on HTTP cache* — cannot guarantee the lazy-route chunks are
  present, and gives no install affordance. This was the status quo.
- *Electron / Tauri wrapper* — a real app shell, but a whole second distribution
  and signing pipeline for a web-first product. Rejected for now.

Cost accepted: `workbox-build` adds ~270 packages to `package-lock.json` (Babel,
Rollup, ajv) and is build-time only. Nothing extra ships in the bundle except
`workbox-window` (~5.7 KiB) used by the registration client. A hand-written
worker would drop that build-time tree entirely; it was rejected because cache
revisioning, cleanup and activation ordering are exactly the "solved problem"
Workbox exists for, and they are the failure modes hardest to test without a
browser.

### 2. The API is never cached, and never answered with the shell

`src/lib/offlineShell.ts` owns the policy and is imported by both the build
config and the tests:

- precache globs cover app assets only;
- `/api` prefixes are excluded from the navigation fallback (denylist generated
  from the same prefix list, so config and tests cannot disagree);
- no runtime caching route exists for `/api`.

Rationale: a cached 200 from a FastAPI process that has since stopped would make
the app report a healthy backend forever. Real mode must fail visibly when the
API is down; fixture mode never touches the network at all.

### 3. Client-side routes resolve to `index.html`

Routing is `BrowserRouter` with a catch-all redirect to `/draw`, so there is no
per-route HTML on disk. The worker's `navigateFallback` serves the precached
shell for `/draw`, `/curate`, `/m0`, and anything else that is not under `/api`.

### 4. Manifest and icons are committed files, not generated per build

- `public/manifest.webmanifest` is a static file: it is served by `vite dev`
  too, so installability can be checked without a production build.
- `public/favicon.svg` is the single source for every raster icon;
  `npm run pwa:icons` regenerates `pwa-64/192/512`, the maskable icon, the Apple
  touch icon, and `favicon.ico` from it, with the maskable/Apple variants padded
  into the safe zone on the app background.
- The generator itself is *not* a devDependency: it drags in `sharp` plus ~29
  platform binaries and runs only when the art changes. The command pins
  `@vite-pwa/assets-generator@1.0.4` through `npx` and the PNGs are committed,
  so `npm ci` stays free of image tooling.
- `theme_color` / `background_color` are `#15171a` (dark `--app`), and
  `index.html` declares theme-color per color scheme (`#15171a` dark,
  `#e6e8eb` light) so the status bar matches the selected theme.

## Consequences and failure modes

- **Install fails** (quota, private mode, blocked storage): the worker never
  activates, `OfflineReadiness` reports "Unavailable for this session", and the
  app keeps drawing from IndexedDB exactly as before. Registration is retried on
  the next load because it runs unconditionally from `main.tsx`.
- **`/api` unreachable offline**: real mode surfaces its own error; the shell
  does not mask it. Fixture mode is unaffected.
- **Whole-build precache on first visit** (~830 KiB, mostly fonts): acceptable
  for a drawing app that then never needs the network; it is cached once per
  deploy, not per navigation.
- **Service worker in dev is disabled** (`devOptions.enabled: false`): a worker
  caching Vite's module graph fights HMR and produces confusing stale modules.
  Offline behaviour is verified against `vite preview` in e2e and by
  `npm run verify:offline-shell` on the build output.
- **Second-order**: an installed app is more likely to be granted
  `navigator.storage.persist()` and is immune to Safari tab eviction, which
  strengthens the existing autosave/restore guarantees (ADR 0001) without
  changing their code.
