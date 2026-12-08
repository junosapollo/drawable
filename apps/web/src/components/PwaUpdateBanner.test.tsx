import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The banner talks to the PWA store, which is a module singleton. Each case
 * reloads the module registry so a previous test's state cannot leak in.
 */
async function setup() {
  vi.resetModules()
  const store = await import('../services/pwa/store')
  const { PwaUpdateBanner } = await import('./PwaUpdateBanner')
  render(<PwaUpdateBanner />)
  return store
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('PwaUpdateBanner', () => {
  it('stays out of the way until the shell has something to say', async () => {
    await setup()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('asks before taking an update and lets the user postpone it', async () => {
    const store = await setup()

    act(() => store.dispatchPwa({ type: 'update-available' }))
    expect(screen.getByText('Update ready')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remind me later' }))
    expect(screen.queryByText('Update ready')).toBeNull()
    expect(store.getPwaSnapshot()).toMatchObject({ needRefresh: false, refreshDismissed: true })

    // A later deploy must be allowed to ask again.
    act(() => store.dispatchPwa({ type: 'update-available' }))
    expect(screen.getByText('Update ready')).toBeInTheDocument()
  })

  it('hands the update to the worker handler on request', async () => {
    const store = await setup()
    const handler = vi.fn(async () => undefined)
    store.registerUpdateHandler(handler)

    act(() => store.dispatchPwa({ type: 'update-available' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Update ready')).toBeNull()
    expect(store.getPwaSnapshot().reloading).toBe(true)
  })

  it('announces offline readiness and then gets out of the way', async () => {
    vi.useFakeTimers()
    const store = await setup()

    act(() => store.dispatchPwa({ type: 'offline-ready' }))
    expect(screen.getByText('Ready offline')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(12_000)
    })
    expect(screen.queryByText('Ready offline')).toBeNull()
  })
})
