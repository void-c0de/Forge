// Dateien, die nie stumm verloren gehen duerfen (Einstellungen, Projektliste, angefangene Nachrichten). Beschaedigt (z. B. Stromausfall): die
// Datei kommt zur Seite, statt vom naechsten Speichern ueberschrieben zu werden, und der Benutzer erfaehrt es einmal. Gerade nicht lesbar
// (Virenscanner, Datensicherung): kurz warten; bis sie einmal gelesen ist, darf sie niemand ueberschreiben.
import { copyFileSync, readFileSync, renameSync } from 'node:fs'
import type { z } from 'zod'

/** So lange wartet der Start hoechstens auf eine gesperrte Datei. */
export const GEDULD_MS = 2000

/** Die Datei ist da, laesst sich aber gerade nicht lesen. */
export class Gesperrt extends Error {}

function schlafe(ms: number): void {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch { const ende = Date.now() + ms; while (Date.now() < ende); }
}
/** Text der Datei; null = es gibt sie nicht. Wirft Gesperrt, wenn sie nach dieser Zeit noch immer nicht lesbar ist. */
export function liesText(p: string, geduldMs = GEDULD_MS): string | null {
  for (const ende = Date.now() + geduldMs; ;) {
    try { return readFileSync(p, 'utf8') } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (code === 'ENOENT') return null
      if (Date.now() >= ende) throw new Gesperrt(code || (e as Error).message)
    }
    schlafe(50)
  }
}
/** name.json -> name.kaputt-<Zeit>.json daneben; kopie = das Original bleibt stehen. Geht das nicht, gilt die Datei als gesperrt. */
export function legBeiseite(p: string, kopie = false): string {
  const neu = p.replace(/(\.json)?$/, `.kaputt-${Date.now()}.json`)
  try {
    if (!kopie) { try { renameSync(p, neu); return neu } catch { /* haelt jemand offen: wenigstens eine Kopie */ } }
    copyFileSync(p, neu)
    return neu
  } catch (e) { throw new Gesperrt((e as Error).message) }
}

/** Nur die Angaben weglassen, die nicht stimmen; fuer sie gilt wieder der Standard. weg = welche das waren (a.b.c). */
export function ohneFalsches<T extends z.ZodType>(schema: T, roh: unknown): { wert: z.output<T>; weg: string[] } {
  const r = structuredClone(roh)
  const weg: string[] = []
  for (let i = 0; i < 1000; i++) {
    const p = schema.safeParse(r)
    if (p.success) return { wert: p.data, weg }
    const issue = p.error.issues[0]!
    let pfad = issue.path as (string | number)[]
    if (issue.code === 'unrecognized_keys') pfad = [...pfad, issue.keys[0]!]
    // Fehlt dort etwas (nichts zum Weglassen), muss der Eintrag darueber gehen
    for (; pfad.length; pfad = pfad.slice(0, -1)) {
      const letzter = pfad[pfad.length - 1]!
      const in_ = pfad.slice(0, -1).reduce<unknown>((o, k) => (o as Record<string | number, unknown> | undefined)?.[k], r)
      if (!in_ || typeof in_ !== 'object' || !(letzter in in_)) continue
      if (Array.isArray(in_)) in_.splice(Number(letzter), 1); else delete (in_ as Record<string | number, unknown>)[letzter]
      break
    }
    if (!pfad.length) break
    const name = pfad.join('.')
    if (!weg.includes(name)) weg.push(name)
  }
  return { wert: schema.parse({}), weg: ['alles'] }
}

// ---- einmalige Hinweise fuers Fenster ----
const hinweise: string[] = []
export const merkeHinweis = (text: string): void => { hinweise.push(text) }
export const holeHinweise = (): string[] => hinweise.splice(0)
