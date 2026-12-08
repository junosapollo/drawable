import { expect, test } from '@playwright/test'

/**
 * Offline shell acceptance tests.
 *
 * These run against `vite preview` (a production build) because the service
 * worker is deliberately not generated in dev — `playwright.config.ts` starts a
 * second web server on port 4173 and the `pwa` project points at it.
 */

const SHELL_ROUTE = '/draw'

async function waitForPrecache(page: import('@playwright/test').Page) {
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) return false
    const registration = await navigator.serviceWorker.getRegistration()
    return Boolean(registration?.active)
  }, undefined, { timeout: 30_000 })
}

async function drawStroke(page: import('@playwright/test').Page) {
  const canvas = page.locator('canvas[data-layer-id]').last()
  const box = await canvas.boundingBox()
  if (!box) throw new Error('Canvas is not visible')
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.35)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.55, { steps: 10 })
  await page.mouse.up()
}

async function waitForSavedStroke(page: import('@playwright/test').Page) {
  await expect.poll(async () => {
    return page.evaluate(async () => {
      const databases = await indexedDB.databases()
      if (!databases.some((entry) => entry.name === 'drawable-documents')) return false
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('drawable-documents')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      try {
        if (!db.objectStoreNames.contains('documents')) return false
        const records = await new Promise<Array<{ document?: { layers?: Array<{ operations?: unknown[] }> } }>>((resolve, reject) => {
          const tx = db.transaction('documents', 'readonly')
          const request = tx.objectStore('documents').getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        return records.some((record) => record.document?.layers?.some((layer) => (layer.operations?.length ?? 0) > 0))
      } finally {
        db.close()
      }
    })
  }, { timeout: 10_000 }).toBe(true)
}

test.describe('installable offline app', () => {
  test('exposes install metadata the browser can use', async ({ page, request }) => {
    await page.goto(SHELL_ROUTE)

    expect(await page.getAttribute('link[rel="manifest"]', 'href')).toBe('/manifest.webmanifest')
    expect(await page.getAttribute('link[rel="apple-touch-icon"]', 'href')).toBe('/apple-touch-icon-180x180.png')

    const manifest = await request.get('/manifest.webmanifest')
    expect(manifest.ok()).toBe(true)
    const body = (await manifest.json()) as {
      name: string
      start_url: string
      display: string
      theme_color: string
      icons: { sizes: string; purpose?: string }[]
    }
    expect(body.name).toBe('drawable')
    expect(body.display).toBe('standalone')
    expect(body.start_url).toBe(SHELL_ROUTE)
    expect(body.theme_color).toBe('#15171a')
    expect(body.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable')).toBe(true)

    for (const icon of ['/pwa-192x192.png', '/pwa-512x512.png', '/maskable-icon-512x512.png', '/apple-touch-icon-180x180.png', '/favicon.svg']) {
      expect((await request.get(icon)).ok(), `${icon} should be served`).toBe(true)
    }
  })

  test('reloads a drawing offline and restores the stroke from this device', async ({ page, context }) => {
    await page.goto(SHELL_ROUTE)
    await waitForPrecache(page)
    await drawStroke(page)
    await waitForSavedStroke(page)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Restore drawing' })).toBeVisible()

    await context.setOffline(true)
    try {
      await page.reload()

      // Answered by the worker's navigation fallback, not by the server.
      expect(page.url()).toContain(SHELL_ROUTE)
      expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)

      await page.getByRole('button', { name: 'Restore drawing' }).click()
      await expect(page.getByText('Continue your last drawing?')).toBeHidden()

      await expect.poll(async () => {
        return page.evaluate(() => {
          const canvases = document.querySelectorAll<HTMLCanvasElement>('canvas[data-layer-id]')
          for (const canvas of canvases) {
            const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
            if (!data) continue
            for (let index = 3; index < data.length; index += 4) {
              if (data[index]) return true
            }
          }
          return false
        })
      }, { timeout: 10_000 }).toBe(true)
    } finally {
      await context.setOffline(false)
    }
  })

  test('never answers the API from the offline shell', async ({ page, context }) => {
    await page.goto(SHELL_ROUTE)
    await waitForPrecache(page)
    await page.reload()

    await context.setOffline(true)
    try {
      const outcome = await page.evaluate(async () => {
        try {
          await fetch('/api/v1/health', { cache: 'no-store' })
          return 'resolved'
        } catch {
          return 'rejected'
        }
      })
      // A cached 200 here would mean the app believes a stopped backend is alive.
      expect(outcome).toBe('rejected')
    } finally {
      await context.setOffline(false)
    }
  })
})
