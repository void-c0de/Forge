// Anhaenge am Eingabefeld, je Chat: bleiben beim Wechseln und nach einem Neustart der App liegen (wie Text und Zitate, nur auf diesem Handy) und
// gehen erst beim Senden zum PC. Fotos merkt sich die App nur als Kennung, Dateien in ihrem eigenen Speicher (IndexedDB).
// amPc = liegt schon beim PC (eine wartende Nachricht kam zurueck): wird nicht noch einmal hochgeladen.
import { useSyncExternalStore } from 'react'
import { basename } from './format'
import { fotoVorschau, type Foto } from './fotos'
import type { ChatImage } from './types'

export interface Anhang { id: string; name: string; /** Adresse des Vorschaubilds; fehlt bei gewoehnlichen Dateien */ bild?: string; datei?: Blob; foto?: Foto; amPc?: { pfad: string; bild?: ChatImage } }
export const istBild = (a: Anhang): boolean => !!a.bild || !!a.foto || !!a.amPc?.bild

/** Was auf der Platte liegt: ohne Vorschau-Adressen (die gelten nur bis zum Ende der App). */
type Gemerkt = Omit<Anhang, 'bild'> & { mitBild?: boolean }
export interface AnhangSpeicher { alle(): Promise<[string, Gemerkt[]][]>; setze(chat: string, l: Gemerkt[]): Promise<void> }
const CHATS = 30
const MAX_BYTES = 60_000_000 // je Chat; mehr bleibt nur bis zum Schließen der App

const NIX: Anhang[] = []
const stand = new Map<string, Anhang[]>()
const hoerer = new Set<() => void>()
let speicher: AnhangSpeicher | null = null
let nr = 0

export const anhaengeVon = (id: string): Anhang[] => stand.get(id) ?? NIX
export const useAnhang = (id: string): Anhang[] => useSyncExternalStore((f) => { hoerer.add(f); return () => { hoerer.delete(f) } }, () => anhaengeVon(id), () => NIX)
export function setzeAnhaenge(id: string, l: Anhang[]): void {
  for (const a of anhaengeVon(id)) if (a.bild?.startsWith('blob:') && !l.includes(a)) setTimeout(() => URL.revokeObjectURL(a.bild!), 60_000)
  if (l.length) stand.set(id, l); else stand.delete(id)
  hoerer.forEach((f) => f())
  const klein = l.reduce((n, a) => n + (a.datei?.size ?? 0), 0) <= MAX_BYTES
  void speicher?.setze(id, klein ? l.map(({ bild, ...a }) => ({ ...a, ...(bild && a.datei ? { mitBild: true } : {}) })) : []).catch(() => undefined)
}
export const anhangKennung = (): string => `a${Date.now().toString(36)}${(++nr).toString(36)}`
export const ausDatei = (f: File, bild: boolean): Anhang => ({ id: anhangKennung(), name: f.name, datei: f, ...(bild ? { bild: URL.createObjectURL(f) } : {}) })
export const ausFoto = async (f: Foto): Promise<Anhang> => ({ id: anhangKennung(), name: 'Foto', foto: f, bild: await fotoVorschau(f) })
/** Was schon am PC liegt, wieder ans Eingabefeld (dateien = Pfade dort, bilder = Angaben zu denen, die Bilder sind). */
export function holeAnhaenge(id: string, dateien: readonly string[] = [], bilder: readonly ChatImage[] = []): void {
  if (!dateien.length) return
  const da = anhaengeVon(id)
  // Bilder und Pfade stehen in derselben Reihenfolge; erkannt werden sie am gespeicherten Namen
  const zu = (p: string): ChatImage | undefined => bilder.find((b) => b.file === basename(p)) ?? (dateien.length === bilder.length ? bilder[dateien.indexOf(p)] : undefined)
  setzeAnhaenge(id, [...da, ...dateien.filter((p) => !da.some((a) => a.amPc?.pfad === p)).map((p): Anhang => { const b = zu(p); return { id: anhangKennung(), name: b?.name ?? basename(p), amPc: { pfad: p, ...(b ? { bild: b } : {}) } } })])
}
export function vergissAnhaenge(ids: readonly string[]): void { for (const id of ids) if (stand.has(id)) setzeAnhaenge(id, []); else void speicher?.setze(id, []).catch(() => undefined) }

/** Beim Start der App. Was inzwischen schon wieder angehaengt wurde, bleibt. */
export async function ladeAnhaenge(s: AnhangSpeicher | null = idb()): Promise<void> {
  speicher = s
  if (!s) return
  try {
    for (const [chat, l] of (await s.alle()).slice(-CHATS)) {
      const da = await Promise.all(l.map(async ({ mitBild, ...a }): Promise<Anhang | null> => {
        if (a.foto) { const bild = await fotoVorschau(a.foto).catch(() => null); return bild ? { ...a, bild } : null } // auf dem Handy geloescht
        return mitBild && a.datei ? { ...a, bild: URL.createObjectURL(a.datei) } : a
      }))
      const gut = da.filter((a): a is Anhang => !!a)
      if (gut.length && !stand.has(chat)) stand.set(chat, gut)
    }
    hoerer.forEach((f) => f())
  } catch { /* nur Komfort */ }
}
function idb(): AnhangSpeicher | null {
  if (typeof indexedDB === 'undefined') return null
  let db: Promise<IDBDatabase> | null = null
  const auf = (): Promise<IDBDatabase> => (db ??= new Promise((ok, nein) => {
    const r = indexedDB.open('forge-anhaenge', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('a') }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => nein(r.error)
  }))
  const lauf = async <T>(art: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const t = (await auf()).transaction('a', art)
    return new Promise<T>((ok, nein) => { const r = f(t.objectStore('a')); r.onsuccess = () => ok(r.result); r.onerror = () => nein(r.error) })
  }
  return {
    alle: async () => { const [k, v] = [await lauf('readonly', (s) => s.getAllKeys()), await lauf('readonly', (s) => s.getAll() as IDBRequest<Gemerkt[][]>)]; return k.map((x, i) => [String(x), v[i]!]) },
    setze: async (chat, l) => { await lauf('readwrite', (s) => (l.length ? s.put(l, chat) : s.delete(chat)) as IDBRequest<unknown>) }
  }
}
/** Nur fuer Tests. */
export function anhaengeVergessen(): void { stand.clear(); speicher = null; hoerer.forEach((f) => f()) }
