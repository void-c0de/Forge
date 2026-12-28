// Kopplungsdaten (Token, fester PC, bekannte Wege) dauerhaft speichern (@capacitor/preferences; im Browser faellt das Plugin auf localStorage zurueck).
import { Preferences } from '@capacitor/preferences'
import type { PairInfo } from './client'
import { newDeviceId } from './kennung'

const KEY = 'forge.pair'
const ID_KEY = 'forge.deviceId'

const gueltig = (p: PairInfo | null | undefined): PairInfo | null =>
  !p || !p.host || !p.token ? null : { ...p, wege: Array.isArray(p.wege) ? p.wege.filter((w) => w && typeof w.host === 'string' && Number.isInteger(w.port)) : [] }

export async function loadPair(): Promise<PairInfo | null> {
  try {
    const { value } = await Preferences.get({ key: KEY })
    return value ? gueltig(JSON.parse(value) as PairInfo) : null
  } catch { return null }
}

// Welle 74: weitere gekoppelte PCs (ohne den gewaehlten), zuletzt benutzte zuerst. Der gewaehlte bleibt unter forge.pair, damit
// eine aeltere App-Version ihn weiter findet.
const WEITERE_KEY = 'forge.pairs'
export const MAX_WEITERE = 9
/** Woran die App einen PC wiedererkennt: seine Kennung, bei ganz alten Kopplungen die Adresse. */
export const pcSchluessel = (p: Pick<PairInfo, 'pcId' | 'host' | 'port'>): string => p.pcId || `${p.host}:${p.port}`
export const gleicherPc = (a: PairInfo, b: PairInfo): boolean => (a.pcId && b.pcId ? a.pcId === b.pcId : a.host === b.host)
export async function loadWeitere(): Promise<PairInfo[]> {
  try {
    const x = JSON.parse((await Preferences.get({ key: WEITERE_KEY })).value ?? '[]') as unknown
    return Array.isArray(x) ? x.map((p) => gueltig(p as PairInfo)).filter((p): p is PairInfo => !!p).slice(0, MAX_WEITERE) : []
  } catch { return [] }
}
export async function saveWeitere(l: PairInfo[]): Promise<void> {
  try { await (l.length ? Preferences.set({ key: WEITERE_KEY, value: JSON.stringify(l.slice(0, MAX_WEITERE)) }) : Preferences.remove({ key: WEITERE_KEY })) } catch { /* egal */ }
}

export async function savePair(p: PairInfo): Promise<void> {
  try { await Preferences.set({ key: KEY, value: JSON.stringify(p) }) } catch { /* egal */ }
}

export async function clearPair(): Promise<void> {
  try { await Preferences.remove({ key: KEY }) } catch { /* egal */ }
}

export function deviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const m = /Android [\d.]+; ([^;)]+)/.exec(ua)
  return m ? m[1].replace(/ Build.*$/, '').trim() : 'Android-Handy'
}

export { newDeviceId }

let cachedId: string | null = null
/**
 * Feste Kennung dieser App-Installation (einmal zufaellig erzeugt, dann gespeichert). Der PC ersetzt damit eine alte
 * Verbindung desselben Handys (z. B. nach dem Aufwachen), statt beide parallel mit Text zu beliefern.
 */
export async function deviceId(): Promise<string> {
  if (cachedId) return cachedId
  try {
    const { value } = await Preferences.get({ key: ID_KEY })
    if (value && /^[\w-]{8,80}$/.test(value)) { cachedId = value; return value }
  } catch { /* egal */ }
  const id = newDeviceId()
  cachedId = id
  try { await Preferences.set({ key: ID_KEY, value: id }) } catch { /* egal */ }
  return id
}
