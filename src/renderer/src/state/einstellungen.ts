// Welle 74: Einstellungen werden sofort gespeichert. Jede Aenderung ist ein Schluessel ("agent.autoVerify") mit Wert; sie wirkt sofort in der
// Oberflaeche und geht danach der Reihe nach an den Hauptprozess. Vor jedem Schreiben liest Forge den frischen Stand: so ueberschreibt
// eine Aenderung nie etwas, das der Hauptprozess selbst pflegt (Fernzugriff, Wissensquellen, Zoom).
import { DEFAULT_SETTINGS, SettingsSchema, type Settings } from '../../../core/types'
import { applyLook } from '../lib/appearance'
import { getApi } from './api'
import { errText, getState, patchState, refreshModels, speichernInReihe, toast } from './store'

export type Wert = string | number | boolean | undefined | object | null
type Baum = Record<string, unknown>

/** Wert hinter "agent.autoVerify". */
export function wertVon(s: Settings, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Baum)[k] : undefined), s)
}
/** Neue Einstellungen mit den geaenderten Werten (undefined = Eintrag weglassen, dann gilt der Standard). */
export function mitWerten(s: Settings, werte: Iterable<[string, unknown]>): Settings {
  const neu = { ...s } as unknown as Baum
  for (const [key, v] of werte) {
    const teile = key.split('.')
    let o = neu
    for (const k of teile.slice(0, -1)) o = (o[k] = { ...((o[k] as Baum | undefined) ?? {}) }) as Baum
    const letzter = teile[teile.length - 1]!
    if (v === undefined) delete o[letzter]
    else o[letzter] = v
  }
  return neu as unknown as Settings
}
export const standardVon = (key: string): unknown => wertVon(DEFAULT_SETTINGS, key)

/** Prueft einen Wert gegen das Schema. true = er darf so gespeichert werden. */
export function erlaubt(key: string, v: unknown): boolean {
  const r = SettingsSchema.safeParse(mitWerten(DEFAULT_SETTINGS, [[key, v]]))
  return r.success || !r.error.issues.some((i) => i.path.join('.').startsWith(key))
}

const offen = new Map<string, unknown>()
let laeuft: Promise<void> | null = null

async function schreiben(): Promise<void> {
  while (offen.size) {
    const teil = new Map(offen)
    offen.clear()
    try {
      const gespeichert = await speichernInReihe(async () => getApi().settings.set(mitWerten(await getApi().settings.get(), teil)))
      const mitOffenen = mitWerten(gespeichert, offen) // inzwischen Geaendertes bleibt sichtbar
      patchState({ settings: mitOffenen, model: mitOffenen.model.model, sidebarCollapsed: mitOffenen.ui.sidebarCollapsed })
      applyLook(mitOffenen.ui)
      if ([...teil.keys()].some((k) => k.startsWith('model.') || k.startsWith('server.'))) void refreshModels()
    } catch (e) {
      offen.clear()
      try { const st = await getApi().settings.get(); patchState({ settings: st }); applyLook(st.ui) } catch { /* bleibt beim angezeigten Stand */ }
      toast(`Nicht gespeichert: ${errText(e)}`, 'error')
      return
    }
  }
}

/** Einstellungen aendern: sofort sichtbar, danach gespeichert. */
export function setzeWerte(werte: Record<string, unknown>): Promise<void> {
  for (const [k, v] of Object.entries(werte)) offen.set(k, v)
  const next = mitWerten(getState().settings, Object.entries(werte))
  patchState({ settings: next })
  applyLook(next.ui)
  laeuft ??= schreiben().finally(() => { laeuft = null })
  return laeuft
}
/** Teil-Aenderung eines Bereichs, wie sie die einzelnen Abschnitte melden: bereich('ui')({ compact: true }). */
export const bereich = <K extends keyof Settings>(name: K) => (patch: Partial<NonNullable<Settings[K]>>): void => {
  void setzeWerte(Object.fromEntries(Object.entries(patch).map(([k, v]) => [`${name}.${k}`, v])))
}

/** Auf den Standard zuruecksetzen, mit "Rückgängig". */
export function zuruecksetzen(keys: readonly string[], text: string): void {
  const vorher = getState().settings
  const geaendert = keys.filter((k) => !gleich(wertVon(vorher, k), standardVon(k)))
  if (!geaendert.length) { toast('Hier steht schon alles auf Standard.'); return }
  const alt = Object.fromEntries(geaendert.map((k) => [k, wertVon(vorher, k)]))
  void setzeWerte(Object.fromEntries(geaendert.map((k) => [k, standardVon(k)])))
  toast(text, 'info', { ms: 10_000, key: 'zuruecksetzen', action: { label: 'Rückgängig', run: () => void setzeWerte(alt) } })
}
/** Eintrag einer eigenen Liste (MCP-Server, Stichwort, Freigabe) entfernen. „Rückgängig“ setzt genau ihn an seine alte Stelle in die dann
 *  aktuelle Liste, damit Aenderungen dazwischen bleiben. Ohne text (leere Zeile): kein Hinweis. */
export function listeWeg(key: string, stelle: number, text?: string): void {
  const liste = (): { id?: string }[] => (wertVon(getState().settings, key) as { id?: string }[] | undefined) ?? []
  const weg = liste()[stelle]
  if (!weg) return
  void setzeWerte({ [key]: liste().filter((_, i) => i !== stelle) })
  if (text) toast(text, 'info', { ms: 10_000, action: { label: 'Rückgängig', run: () => { const l = liste(); if (!weg.id || !l.some((x) => x.id === weg.id)) void setzeWerte({ [key]: [...l.slice(0, stelle), weg, ...l.slice(stelle)] }) } } })
}
export const gleich = (a: unknown, b: unknown): boolean => a === b || (a ?? '') === (b ?? '') || JSON.stringify(a) === JSON.stringify(b)
