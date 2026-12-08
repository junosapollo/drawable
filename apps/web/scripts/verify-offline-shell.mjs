#!/usr/bin/env node
/**
 * Post-build guard for the offline promise.
 *
 * A build can succeed while the offline shell is quietly broken (a new asset
 * type outside the precache globs, the API slipping into the cache, the worker
 * not generated at all). This script asserts the invariants that the app's
 * "works with no network" claim depends on, straight from `dist/`:
 *
 *   1. `sw.js` exists and precaches `index.html` plus every emitted asset.
 *   2. Nothing under `/api` is precached.
 *   3. Every icon referenced by the manifest is on disk.
 *
 * Run after `npm run build`; exits non-zero with a readable reason on failure.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'

const distDir = resolve(process.argv[2] ?? 'dist')

/** Files that are legitimately not in the precache list. */
const NOT_PRECACHED = [/^sw\.js$/, /^workbox-.*\.js$/, /\.map$/]

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await walk(path)))
    else files.push(path)
  }
  return files
}

function fail(message) {
  console.error(`✖ offline shell check failed: ${message}`)
  process.exit(1)
}

let serviceWorker
try {
  serviceWorker = await readFile(join(distDir, 'sw.js'), 'utf8')
} catch {
  fail('dist/sw.js is missing — did the PWA plugin run on the last build?')
}

const precached = new Set([...serviceWorker.matchAll(/url:\s*"([^"]+)"/g)].map((match) => match[1]))
if (precached.size === 0) fail('sw.js contains no precache manifest (unexpected Workbox output)')

if (!precached.has('index.html')) fail('the app shell (index.html) is not precached')

const leakedApi = [...precached].filter((url) => url === 'api' || url.startsWith('api/') || url.startsWith('/api'))
if (leakedApi.length > 0) fail(`API paths must never be cached: ${leakedApi.join(', ')}`)

const files = await walk(distDir)
const offenders = []
for (const file of files) {
  const relativePath = relative(distDir, file).split('\\').join('/')
  if (NOT_PRECACHED.some((pattern) => pattern.test(relativePath))) continue
  if (!precached.has(relativePath)) offenders.push(relativePath)
}
if (offenders.length > 0) fail(`emitted files missing from the precache: ${offenders.join(', ')}`)

let manifest
try {
  manifest = JSON.parse(await readFile(join(distDir, 'manifest.webmanifest'), 'utf8'))
} catch (error) {
  fail(`manifest.webmanifest is unreadable: ${error.message}`)
}
if (manifest.display !== 'standalone') fail('manifest must request standalone display')
if (!Array.isArray(manifest.icons) || manifest.icons.length < 3) fail('manifest needs at least 192/512/maskable icons')
if (!manifest.icons.some((icon) => icon.purpose === 'maskable')) fail('manifest needs a maskable icon (Android launchers)')

for (const icon of manifest.icons) {
  const iconPath = join(distDir, String(icon.src).replace(/^\//, ''))
  try {
    const details = await stat(iconPath)
    if (details.size === 0) fail(`icon ${icon.src} is empty`)
  } catch {
    fail(`icon ${icon.src} referenced by the manifest does not exist in dist`)
  }
}

const totalBytes = (await Promise.all(files.map(async (file) => (await stat(file)).size))).reduce((sum, size) => sum + size, 0)
console.log(
  `✔ offline shell verified — ${precached.size} precached files, ${manifest.icons.length} icons, ${(totalBytes / 1024).toFixed(0)} KiB on disk`,
)
