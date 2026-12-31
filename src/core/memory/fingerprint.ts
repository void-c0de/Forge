// Welle 12c Baustein 8 / Welle 85: Fehler-Fingerabdruck -> „diese Meldung gab es hier schon“.
// Ist verify rot, bildet der Harness Fingerabdrücke (bis zu drei verschiedene Fehlerzeilen der Ausgabe, ohne Pfade und Zahlen) und sucht den
// GENAUEN Treffer: in früher gelernten Einträgen (Zeichen "fehler:<key>") dieses Projekts oder ohne Projekt, und unter „Behoben“ der
// Arbeitsstände dieses Projekts. Kein Ähnlichkeitsvergleich, nichts aus fremden Projekten. Der Hinweis nennt Tatsachen, keinen Rat.
// Rein, ohne Datei-/Netzzugriff.
import { createHash } from 'node:crypto'
import type { KnownFix, MemoryApi, MemoryPoint } from '../types'
import { HARNESS_KNOWN_FIX_PREFIX } from '../types'
import { coreErrorText, ERROR_TAG_PREFIX, normalizeErrorLine, STRONG_ERROR_RE } from './learn'
import { kennungen } from './uebersicht'

const MIN_CORE_CHARS = 12

const keyOf = (core: string): string => createHash('sha256').update(core).digest('hex').slice(0, 12)

/**
 * Fingerabdruecke einer roten Ausgabe: zuerst der Fehlerkern wie im Lernspeicher (coreErrorText), dann weitere verschiedene
 * Fehlerzeilen (hoechstens max). Pfade, Dateinamen, Zeilen- und Spaltennummern sind entfernt.
 */
export function errorFingerprints(output: string, max = 3): { core: string; key: string }[] {
  const cores: string[] = []
  const first = coreErrorText(output)
  if (first) cores.push(first)
  for (const raw of output.split(/\r?\n/)) {
    if (cores.length >= max) break
    const l = raw.trim()
    if (!l || /^VERIFY (ROT|GRÜN)/.test(l) || /^\$ /.test(l) || /^\[exit/.test(l) || !STRONG_ERROR_RE.test(l)) continue
    const c = normalizeErrorLine(l)
    if (c.length >= MIN_CORE_CHARS && !cores.includes(c)) cores.push(c)
  }
  return cores.filter((c) => c.length >= MIN_CORE_CHARS).map((core) => ({ core, key: keyOf(core) }))
}

const gleich = (a: string | null, b: string | null): boolean => (a ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() === (b ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()

/**
 * Gab es diese Meldung hier schon? Nur der genaue Fingerabdruck zählt. Gesucht wird in früher gelernten Einträgen (Zeichen fehler:<key>)
 * dieses Projekts oder ohne Projekt und unter „Behoben“ der Arbeitsstände dieses Projekts - nie in fremden Projekten.
 * skip = schon gezeigte Einträge (je Auftrag nur einmal). Dieses Projekt vor „ohne Projekt“, neuere zuerst.
 */
export function findKnownFix(memory: MemoryApi | undefined, output: string, project: string | null, skip: ReadonlySet<string> = new Set()): KnownFix | null {
  const alle = memory?.list?.() ?? []
  const list = alle.filter((p) => !skip.has(p.id) && (p.project === null ? p.art !== 'stand' : gleich(p.project, project)))
  if (!list.length) return null
  const prints = errorFingerprints(output)
  if (!prints.length) return null
  const rank = (p: MemoryPoint): number => (p.project === null ? 1 : 2)
  for (const fp of prints) {
    const treffer = list
      .filter((p) => (p.art === 'stand' ? !!p.stand?.behoben?.some((b) => b.key === fp.key) : p.tags.includes(ERROR_TAG_PREFIX + fp.key)))
      .sort((a, b) => rank(b) - rank(a) || b.updatedAt - a.updatedAt)[0]
    if (!treffer) continue
    const b = treffer.stand?.behoben?.find((x) => x.key === fp.key)
    return { point: treffer, exact: true, fingerprint: fp.core, kennung: kennungen(alle).get(treffer.id) ?? treffer.id, ...(b ? { behoben: { am: b.am, dateien: b.dateien } } : {}) }
  }
  return null
}

/** Datum TT.MM.JJJJ (Ortszeit). */
export function fixDate(ms: number): string {
  const d = new Date(ms)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`
}

/** Harness-Hinweis: eine Tatsache, kein Rat. Arbeitsstand: wann, und was danach geändert wurde; früher Gelerntes: was damals notiert wurde. */
export function knownFixNote(fix: KnownFix): string {
  if (fix.behoben) {
    const d = fix.behoben.dateien
    return `${HARNESS_KNOWN_FIX_PREFIX} am ${fixDate(fix.behoben.am)} schon; danach ${d.length === 1 ? 'wurde' : 'wurden'} ${d.slice(0, 5).join(', ')}${d.length > 5 ? ` (+${d.length - 5})` : ''} geändert (Eintrag ${fix.kennung}).`
  }
  return `${HARNESS_KNOWN_FIX_PREFIX} schon (${fixDate(fix.point.updatedAt)}). Damals notiert: „${fix.point.title.replace(/\s+/g, ' ').trim()}“ (Eintrag ${fix.kennung}).`
}
