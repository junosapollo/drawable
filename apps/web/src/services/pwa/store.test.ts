import { describe, expect, it, vi } from 'vitest'

/**
 * The store is a module singleton (it must survive before React mounts), so each
 * case imports a fresh copy rather than reaching for a test-only reset hook.
 */
async function freshStore() {
  vi.resetModules()
  return import('./store')
}

describe('app update hand-off', () => {
  it('asks the registered worker handler once and stops offering the prompt', async () => {
    const store = await freshStore()
    const handler = vi.fn(async () => undefined)
    store.registerUpdateHandler(handler)
    store.dispatchPwa({ type: 'update-available' })
    expect(store.getPwaSnapshot().needRefresh).toBe(true)

    store.requestAppUpdate()
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1))

    const state = store.getPwaSnapshot()
    expect(state.reloading).toBe(true)
    expect(state.needRefresh).toBe(false)
  })

  it('ignores a second accept while the reload is already under way', async () => {
    const store = await freshStore()
    const handler = vi.fn(async () => undefined)
    store.registerUpdateHandler(handler)
    store.requestAppUpdate()
    store.requestAppUpdate()
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1))
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('notifies subscribers only when the state actually changes', async () => {
    const store = await freshStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribePwa(listener)

    store.dispatchPwa({ type: 'offline-ready' })
    store.dispatchPwa({ type: 'offline-ready' })
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    store.dispatchPwa({ type: 'offline-notice-dismissed' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('dismissing the prompt leaves the app running the current build', async () => {
    const store = await freshStore()
    store.dispatchPwa({ type: 'update-available' })
    store.dismissAppUpdate()
    expect(store.getPwaSnapshot()).toMatchObject({ needRefresh: false, refreshDismissed: true, reloading: false })
  })
})
