// Welle 15: Bruecke zum eigenen Capacitor-Plugin "ForgeUpdate" (mobile/android/app/src/main/java/de/forge/remote/ForgeUpdatePlugin.java)
// und Speicher fuer Token/Schalter/Pause der Suche/geladene APK (@capacitor/preferences = privater App-Speicher; im Browser localStorage).
// Im Browser bzw. Mock-Modus gibt es kein Plugin: available = false, Installieren meldet NATIVE_ONLY_MESSAGE.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { Preferences } from '@capacitor/preferences'
import { parsePause, type UpdatePause } from '../../../src/core/update-pause'
import { NATIVE_ONLY_MESSAGE, type NativeHttpResult, type PendingApk, type UpdateNative } from './updater'

interface ForgeUpdatePlugin {
  request(o: { url: string; token: string; accept: string; timeoutMs: number; maxBytes: number }): Promise<NativeHttpResult>
  download(o: { url: string; token: string; fileName: string; size: number; timeoutMs: number; idleMs: number }): Promise<{ path: string; size: number; sha256: string }>
  cancel(): Promise<void>
  discard(o: { path: string }): Promise<void>
  cleanup(o: { keep?: string }): Promise<{ kept: boolean }>
  canInstall(): Promise<{ allowed: boolean }>
  openInstallSettings(): Promise<void>
  install(o: { path: string; sha256: string }): Promise<void>
  addListener(ev: 'progress', cb: (e: { received: number; total: number }) => void): Promise<PluginListenerHandle>
}

const ForgeUpdate = registerPlugin<ForgeUpdatePlugin>('ForgeUpdate')

const unavailable = (): Promise<never> => Promise.reject(Object.assign(new Error(NATIVE_ONLY_MESSAGE), { code: 'UNAVAILABLE' }))

/** Native Seite in der Android-App; im Browser eine Attrappe ohne Funktion (available = false). */
export function capacitorUpdateNative(): UpdateNative {
  const available = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('ForgeUpdate')
  if (!available) {
    return {
      available: false,
      request: unavailable, download: unavailable, cancel: async () => undefined, discard: async () => undefined,
      cleanup: async () => ({ kept: false }), canInstall: async () => false, openInstallSettings: unavailable, install: unavailable
    }
  }
  return {
    available: true,
    request: (o) => ForgeUpdate.request(o),
    async download(o, onProgress) {
      const h = await ForgeUpdate.addListener('progress', (e) => onProgress(Number(e.received) || 0, Number(e.total) || 0))
      try { return await ForgeUpdate.download(o) } finally { void h.remove() }
    },
    cancel: () => ForgeUpdate.cancel(),
    discard: (path) => ForgeUpdate.discard({ path }),
    cleanup: (keep) => ForgeUpdate.cleanup(keep ? { keep } : {}),
    canInstall: async () => (await ForgeUpdate.canInstall()).allowed === true,
    openInstallSettings: () => ForgeUpdate.openInstallSettings(),
    install: (o) => ForgeUpdate.install(o)
  }
}

// ---- Speicher (Preferences) ----
const TOKEN_KEY = 'forge.updateToken'
const AUTO_KEY = 'forge.updateAuto'
const PENDING_KEY = 'forge.updatePending'
const PAUSE_KEY = 'forge.updatePause'

export async function loadUpdatePrefs(): Promise<{ token: string; autoCheck: boolean; pause?: UpdatePause | null }> {
  try {
    const [t, a, p] = await Promise.all([Preferences.get({ key: TOKEN_KEY }), Preferences.get({ key: AUTO_KEY }), Preferences.get({ key: PAUSE_KEY })])
    let pause: UpdatePause | null = null
    try { pause = parsePause(JSON.parse(p.value ?? 'null')) } catch { /* kaputt = keine */ }
    return { token: t.value ?? '', autoCheck: a.value !== '0', pause }
  } catch {
    return { token: '', autoCheck: true }
  }
}

/** Token speichern ('' = entfernen). Fehler werden weitergereicht (die Oberflaeche meldet sie). */
export async function saveUpdateToken(token: string): Promise<void> {
  if (token) await Preferences.set({ key: TOKEN_KEY, value: token })
  else await Preferences.remove({ key: TOKEN_KEY })
}

export async function saveUpdateAuto(on: boolean): Promise<void> {
  await Preferences.set({ key: AUTO_KEY, value: on ? '1' : '0' })
}

/** Bis wann die automatische Suche ohne Zugang wartet (Projekt noch privat, Abfragelimit); null = keine Pause. */
export async function saveUpdatePause(p: UpdatePause | null): Promise<void> {
  if (p) await Preferences.set({ key: PAUSE_KEY, value: JSON.stringify(p) })
  else await Preferences.remove({ key: PAUSE_KEY })
}

export async function loadPendingApk(): Promise<PendingApk | null> {
  try {
    const { value } = await Preferences.get({ key: PENDING_KEY })
    if (!value) return null
    const p = JSON.parse(value) as PendingApk
    return p && typeof p.path === 'string' && typeof p.sha256 === 'string' && p.offer && typeof p.offer.build === 'number' ? p : null
  } catch { return null }
}

export async function savePendingApk(p: PendingApk | null): Promise<void> {
  if (p) await Preferences.set({ key: PENDING_KEY, value: JSON.stringify(p) })
  else await Preferences.remove({ key: PENDING_KEY })
}
