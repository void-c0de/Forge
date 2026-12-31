// Gliederung der Seite Gedaechtnis: Ueberall, je Projekt, zuletzt "Aus Dateien gelernt" mit einer Zeile je Datei. Rein und schnell genug
// fuer viele tausend Eintraege (test/w74-gedaechtnis.test.tsx).
import { LEARN_TAG_IMPORTED } from '../../../../core/lern-tags'
import type { LearnedFilesIndex, MemoryPoint } from '../../../../core/types'
import { artVon } from './art'

export const FILTER = ['Alle', 'Gebaut', 'Regeln', 'Lösungen', 'Fakten', 'Nie benutzt'] as const
export type Filter = (typeof FILTER)[number]
const ART: Partial<Record<Filter, string>> = { Gebaut: 'Gebaut', Regeln: 'Regel', Lösungen: 'Lösung', Fakten: 'Fakt' }

export interface Datei { name: string; punkte: MemoryPoint[]; pfad?: string; gelerntAm?: number }
export interface Gruppe { projekt: string | null; punkte: MemoryPoint[]; /** Welle 85: Arbeitsstände aus Chats ohne Ordner - sie gelten nicht „überall“ */ ohneOrdner?: boolean }
const OHNE = '\u0001'
export interface Gliederung { gruppen: Gruppe[]; dateien: Datei[]; ausDateien: number }

const klein = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const texte = new WeakMap<MemoryPoint, string>()
const standText = (p: MemoryPoint): string => (p.stand ? [p.stand.ort ?? '', ...p.stand.dateien, ...p.stand.ergebnisse.map((e) => e.text), ...(p.stand.offen ?? []), p.stand.start ?? ''].join(' ') : '')
const textVon = (p: MemoryPoint): string => {
  let t = texte.get(p)
  if (t === undefined) texte.set(p, (t = `${p.title} ${p.body} ${p.tags.join(' ')} ${standText(p)}`.toLowerCase()))
  return t
}
export const dateiVon = (p: MemoryPoint): string | null => (p.tags.includes(LEARN_TAG_IMPORTED) ? p.tags.find((t) => t.startsWith('datei:'))?.slice(6) || 'ohne Dateinamen' : null)

export function gliedern(punkte: readonly MemoryPoint[], o: { q?: string; filter?: Filter; projekte?: readonly string[]; gelernt?: LearnedFilesIndex['files'] } = {}): Gliederung {
  const worte = (o.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const art = ART[o.filter ?? 'Alle']
  const passt = (p: MemoryPoint): boolean => (o.filter !== 'Nie benutzt' || !p.uses) && (!art || artVon(p).name === art) && worte.every((w) => textVon(p).includes(w))
  const nach = new Map<string, Gruppe>()
  const dateien = new Map<string, Datei>()
  let ausDateien = 0
  for (const p of punkte) {
    if (!passt(p)) continue
    const d = dateiVon(p)
    if (d !== null) {
      ausDateien++
      const da = dateien.get(d)
      if (da) da.punkte.push(p)
      else dateien.set(d, { name: d, punkte: [p] })
      continue
    }
    const k = p.project ? klein(p.project) : p.art === 'stand' ? OHNE : ''
    const g = nach.get(k)
    if (g) g.punkte.push(p)
    else nach.set(k, { projekt: p.project, punkte: [p], ...(k === OHNE ? { ohneOrdner: true } : {}) })
  }
  for (const [pfad, f] of Object.entries(o.gelernt ?? {})) {
    const name = pfad.split(/[\\/]/).pop() ?? pfad
    const d = dateien.get(name.toLowerCase().slice(0, 60)) // so kuerzt learn-files.ts den Namen im Tag
    if (d && (!d.gelerntAm || f.learnedAt > d.gelerntAm)) Object.assign(d, { name, pfad, gelerntAm: f.learnedAt })
  }
  const rang = new Map((o.projekte ?? []).map((p, i) => [klein(p), i]))
  const gruppen = [...nach.entries()].sort(([a], [b]) => (a === b ? 0 : a === '' ? -1 : b === '' ? 1 : a === OHNE ? -1 : b === OHNE ? 1 : (rang.get(a) ?? 9999) - (rang.get(b) ?? 9999) || a.localeCompare(b, 'de'))).map(([, g]) => g)
  return { gruppen, dateien: [...dateien.values()].sort((a, b) => (b.gelerntAm ?? 0) - (a.gelerntAm ?? 0) || a.name.localeCompare(b.name, 'de')), ausDateien }
}

/** Welle 85: was eine Arbeit hinterlassen hat, als Zeilen „Wort: Text“ für die Karte unter „Gebaut“ (PC und App). Nur Tatsachen aus dem Eintrag. */
export function standZeilen(p: Pick<MemoryPoint, 'stand'>): [string, string][] {
  const st = p.stand
  if (!st) return []
  const haupt = [...st.ergebnisse].sort((a, b) => b.n - a.n || b.am - a.am)[0]
  const zuletzt = [...st.ergebnisse].sort((a, b) => b.am - a.am)[0]
  const out: [string, string][] = []
  if (haupt) out.push(['Stand', haupt.text])
  if (zuletzt && zuletzt !== haupt) out.push(['Zuletzt', zuletzt.text])
  if (st.ende) out.push(['Nicht abgeschlossen', st.ende])
  if (st.ort) out.push(['Ort', st.ort])
  if (st.dateien.length) out.push(['Dateien', `${st.dateien.slice(0, 8).join(', ')}${st.dateien.length > 8 ? ` und ${(st.dateien.length - 8).toLocaleString('de-DE')} weitere` : ''}`])
  if (st.offen?.length) out.push(['Offen', st.offen.join('; ')])
  if (st.start) out.push(['Start', st.start])
  if (st.pruefung) out.push(['Prüfung', `${st.pruefung.befehl}, zuletzt ${st.pruefung.gruen ? 'grün' : 'rot'}`])
  return out
}

/** Eintrag ist frisch: heute entstanden und noch nie mitgegeben. */
export const istNeu = (p: MemoryPoint, jetzt = Date.now()): boolean => !p.uses && jetzt - p.createdAt < 86_400_000

/** Sichtbarer Ausschnitt einer langen Liste: erster und letzter Eintrag zwischen von und bis (Hoehen aller Zeilen bekannt). */
export function ausschnitt(oben: readonly number[], von: number, bis: number): [number, number] {
  const suche = (y: number): number => { let a = 0; let b = oben.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (oben[m]! <= y) a = m; else b = m - 1 } return Math.max(0, a) }
  return [suche(von), Math.min(oben.length - 1, suche(bis) + 1)]
}
