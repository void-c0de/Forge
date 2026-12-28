// Liefert window.forge (Electron) oder den Mock (Vite-Dev im Browser).
import type { ForgeApi } from '../../../preload/api'
import { createMockApi } from './mockApi'

let cached: ForgeApi | null = null

function realApi(): ForgeApi | null {
  const real = (window as Window & { forge?: Partial<ForgeApi> }).forge
  return real && typeof real.runs?.start === 'function' ? (real as ForgeApi) : null
}

export function getApi(): ForgeApi {
  if (cached) return cached
  const real = realApi()
  if (real) {
    cached = real
  } else if (import.meta.env.DEV) {
    // Nur im Vite-Dev-Browser (ohne Electron): Mock fuer UI-Entwicklung und Tests.
    console.info('[forge] window.forge fehlt – Mock-API aktiv (nur Entwicklung)')
    cached = createMockApi()
  } else {
    throw new Error('window.forge fehlt: Preload-Skript nicht geladen. Bitte App ueber "npm run start" starten.')
  }
  return cached
}

export const isMock = (): boolean => realApi() === null
