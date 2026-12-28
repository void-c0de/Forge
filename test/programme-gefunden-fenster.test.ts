// Fenster: Forge hat llama-swap selbst gefunden (main/programme-suchen.ts) - ein Hinweis nennt den Ordner und fuehrt zum Feld. Mock-API, erfundene Daten.
import { expect, it, vi } from 'vitest'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { bootstrap, getState } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { zielVon } from '../src/renderer/src/components/einstellungen/Einstellungen'

it('nennt den gefundenen Ordner; „Ändern“ öffnet das Feld mit dem Pfad', async () => {
  let melde = (_ordner: string): void => undefined
  Object.assign(getApi().settings, { onLlamaSwapFound: (cb: (o: string) => void) => { melde = cb; return () => undefined } })
  await bootstrap()
  melde('D:\\Programme\\llama-swap')
  const t = getState().toasts.find((x) => x.key === 'llama-swap')!
  expect(t.text).toBe('llama-swap gefunden: D:\\Programme\\llama-swap')
  t.action!.run()
  expect(getState().settingsOpen).toBe(true)
  expect(zielVon(getState().settingsTab)).toMatchObject({ feld: 'server.exePath', erweitert: true })
})
