import { describe, expect, it } from 'vitest'
import {
  initialInstallState,
  initialPwaState,
  reduceInstallState,
  reducePwaState,
  type PwaEvent,
  type PwaState,
} from './state'

function run(events: PwaEvent[], from: PwaState = initialPwaState): PwaState {
  return events.reduce(reducePwaState, from)
}

describe('PWA update lifecycle', () => {
  it('moves through registration to a ready shell', () => {
    const state = run([{ type: 'registering' }, { type: 'registered' }])
    expect(state.lifecycle).toBe('ready')
    expect(state.error).toBeNull()
  })

  it('keeps a registration failure visible instead of swallowing it', () => {
    const state = run([
      { type: 'registering' },
      { type: 'failed', reason: 'SecurityError' },
    ])
    expect(state.lifecycle).toBe('failed')
    expect(state.error).toBe('SecurityError')
  })

  it('clears a stale error when a later attempt succeeds', () => {
    const state = run([
      { type: 'failed', reason: 'SecurityError' },
      { type: 'registering' },
      { type: 'registered' },
    ])
    expect(state.error).toBeNull()
    expect(state.lifecycle).toBe('ready')
  })

  it('does not reload the page to advertise an update', () => {
    const state = run([{ type: 'registered' }, { type: 'update-available' }])
    expect(state.needRefresh).toBe(true)
    expect(state.reloading).toBe(false)
    expect(state.refreshDismissed).toBe(false)
  })

  it('lets a dismissed prompt be re-asked by the next build', () => {
    const dismissed = run([{ type: 'update-available' }, { type: 'update-dismissed' }])
    expect(dismissed.needRefresh).toBe(false)
    expect(dismissed.refreshDismissed).toBe(true)

    const reasked = reducePwaState(dismissed, { type: 'update-available' })
    expect(reasked.needRefresh).toBe(true)
    expect(reasked.refreshDismissed).toBe(false)
  })

  it('hides the prompt once a reload is underway', () => {
    const state = run([{ type: 'update-available' }, { type: 'reload-started' }])
    expect(state.needRefresh).toBe(false)
    expect(state.reloading).toBe(true)
  })

  it('ignores duplicate reload requests while unloading', () => {
    const first = run([{ type: 'reload-started' }])
    const second = reducePwaState(first, { type: 'reload-started' })
    expect(second).toEqual(first)
  })

  it('dismisses the offline-ready notice', () => {
    const state = run([{ type: 'offline-ready' }, { type: 'offline-notice-dismissed' }])
    expect(state.offlineReady).toBe(false)
  })

  it('returns the same object for unknown events (no needless re-render)', () => {
    expect(reducePwaState(initialPwaState, { type: 'unknown' } as unknown as PwaEvent)).toBe(initialPwaState)
  })
})

describe('install state', () => {
  it('offers the prompt only after beforeinstallprompt', () => {
    expect(initialInstallState.canPrompt).toBe(false)
    expect(reduceInstallState(initialInstallState, { type: 'prompt-available' }).canPrompt).toBe(true)
  })

  it('records the user choice and stops offering the prompt', () => {
    const accepted = reduceInstallState(
      reduceInstallState(initialInstallState, { type: 'prompt-available' }),
      { type: 'prompt-accepted' },
    )
    expect(accepted).toMatchObject({ canPrompt: false, outcome: 'accepted' })
  })

  it('survives a failing prompt without throwing', () => {
    const failed = reduceInstallState(initialInstallState, { type: 'prompt-failed', reason: 'AbortError' })
    expect(failed).toMatchObject({ canPrompt: false, outcome: 'failed' })
  })

  it('treats a standalone window as already installed', () => {
    const standalone = reduceInstallState(initialInstallState, { type: 'standalone-detected' })
    expect(standalone.standalone).toBe(true)
  })

  it('picks up an install that happened in another window', () => {
    const installed = reduceInstallState(initialInstallState, { type: 'installed' })
    expect(installed).toMatchObject({ standalone: true, outcome: 'accepted' })
  })
})
