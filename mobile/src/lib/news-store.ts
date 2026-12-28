// Neuigkeiten in der App: was zuletzt gelesen wurde, für welches Update das Fenster schon kam und der Schalter „Nach Updates automatisch
// zeigen“. Liegt im privaten App-Speicher (Capacitor Preferences); die Regeln dazu stehen für PC und Handy in src/core/neuigkeiten.ts.
import { useSyncExternalStore } from 'react'
import { newsGelesen, newsSeit, newsStart, newsZeichen, type NewsStand } from './neuigkeiten'

export const NEWS_SEEN_KEY = 'forge.newsSeenId'
export const NEWS_TOAST_KEY = 'forge.newsToastId'
/** '0' = aus, sonst an. */
export const NEWS_AUTO_KEY = 'forge.newsAuto'

export interface KeyValue { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> }

export interface NewsState {
  loaded: boolean
  stand: NewsStand
  /** Gerade gestartet: Es ist noch offen, ob das Fenster von selbst aufgeht. So lange kein Zeichen. */
  wartet: boolean
}

const LEER: NewsState = { loaded: false, stand: {}, wartet: false }
let st: NewsState = LEER
const subs = new Set<() => void>()
let kv: KeyValue | null = null

function put(p: Partial<NewsState>): void {
  st = { ...st, ...p }
  for (const s of [...subs]) s()
}
const subscribe = (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb) } }

export function getNewsState(): NewsState { return st }
export function useNews<T>(sel: (s: NewsState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(st), () => sel(st))
}

/** Standard-Speicher: Capacitor Preferences (erst bei Bedarf geladen, damit Tests ohne Capacitor laufen). */
async function defaultKv(): Promise<KeyValue> {
  const { Preferences } = await import('@capacitor/preferences')
  return {
    async get(key) { return (await Preferences.get({ key })).value },
    async set(key, value) { await Preferences.set({ key, value }) }
  }
}
async function sichere(m: { newsSeenId?: string; newsToastId: string }): Promise<void> {
  if (!kv) return
  if (m.newsSeenId) await kv.set(NEWS_SEEN_KEY, m.newsSeenId)
  await kv.set(NEWS_TOAST_KEY, m.newsToastId)
}

/**
 * Beim Start: gemerkten Stand laden. true = das Fenster soll einmal von selbst aufgehen (danach newsEntschieden aufrufen). Das ist dann
 * schon gemerkt, es kommt also kein zweites Mal. Lässt sich der Speicher nicht lesen oder schreiben: false, sonst käme es bei jedem Start.
 */
export async function initNews(store?: KeyValue): Promise<boolean> {
  try {
    kv = store ?? await defaultKv()
    const [seen, toasted, auto] = await Promise.all([kv.get(NEWS_SEEN_KEY), kv.get(NEWS_TOAST_KEY), kv.get(NEWS_AUTO_KEY)])
    const stand: NewsStand = { newsSeenId: seen || undefined, newsToastId: toasted || undefined, newsAuto: auto !== '0' }
    const { fensterAuf, merken } = newsStart(stand)
    put({ loaded: true, stand: { ...stand, ...merken }, wartet: fensterAuf })
    if (merken) {
      try { await sichere(merken) } catch { put({ wartet: false }); return false }
    }
    return fensterAuf
  } catch {
    put({ loaded: true })
    return false
  }
}
/** Das Fenster ist offen oder kommt diesmal nicht: Ab jetzt gilt wieder newsHot. */
export function newsEntschieden(): void { if (st.wartet) put({ wartet: false }) }

/** Gehört das Zeichen „Neuigkeiten“ auf die Startseite? (erst nach dem Laden, damit es beim Start nicht kurz aufblinkt) */
export function newsHot(s: NewsState): boolean {
  return s.loaded && !s.wartet && newsZeichen(s.stand)
}

/** Als gelesen merken. */
export function newsLesen(): void {
  const m = newsGelesen(st.stand)
  if (!m) return
  put({ stand: { ...st.stand, ...m } })
  void sichere(m).catch(() => undefined)
}
/** Was seit dem letzten Mal dazukam. VOR newsLesen fragen. */
export const newsNeu = (): { anzahl: number; grenze: number | null } => newsSeit(st.stand)

/** Schalter „Nach Updates automatisch zeigen“. */
export const newsAuto = (s: NewsState): boolean => s.stand.newsAuto !== false
export function newsAutoSetzen(an: boolean): void {
  put({ stand: { ...st.stand, newsAuto: an } })
  void kv?.set(NEWS_AUTO_KEY, an ? '1' : '0').catch(() => undefined)
}

/** Nur für Tests: Zustand zurücksetzen. */
export function resetNewsForTest(): void {
  kv = null
  st = LEER
}
