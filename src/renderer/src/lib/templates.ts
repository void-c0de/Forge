// Welle 18 Paket A: Vorlagen (gespeicherte Auftraege) - reine Hilfsfunktionen fuer Eingabefeld, Menue und Einstellungen.
// Kein DOM, kein Zustand (testbar). Platzhalter stehen in geschweiften Klammern: {datei} = Datei der Vorschau, {projekt} =
// Projektordner, {datum} = heute; alle anderen ({thema}, {fehler} ...) fuellt der Benutzer selbst aus (Forge markiert sie).
import type { PromptTemplate } from '../../../core/types'

/** Platzhalter: Buchstabe am Anfang, dann Buchstaben/Ziffern/_/- (keine Leerzeichen, kein JSON wie {"a":1}). */
const PLACEHOLDER = /\{([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß-]{0,30})\}/g

export function templatePlaceholders(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(PLACEHOLDER)) if (!out.includes(m[1])) out.push(m[1])
  return out
}

/**
 * Platzhalter mit bekannten Werten fuellen (Gross/Klein egal). Leere Werte bleiben als Platzhalter stehen (zum Ausfuellen).
 * open = Platzhalter, die noch im Text stehen.
 */
export function fillTemplate(text: string, values: Record<string, string | undefined>): { text: string; open: string[] } {
  const v: Record<string, string> = {}
  for (const [k, x] of Object.entries(values)) if (typeof x === 'string' && x.trim()) v[k.toLowerCase()] = x
  const filled = text.replace(PLACEHOLDER, (m, name: string) => v[name.toLowerCase()] ?? m)
  return { text: filled, open: templatePlaceholders(filled) }
}

/** Erster offener Platzhalter (zum Markieren im Eingabefeld: einfach drueberschreiben). */
export function firstPlaceholderRange(text: string): { start: number; end: number } | null {
  const m = new RegExp(PLACEHOLDER.source).exec(text)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

/**
 * Vorlage ins Eingabefeld: ersetzen (leeres Feld bzw. "/vorlage …") oder hinten anhaengen (mit Leerzeile).
 * select = erster offener Platzhalter (wird markiert), sonst null (Schreibmarke ans Ende).
 */
export function insertTemplateText(cur: string, filled: string, mode: 'replace' | 'append'): { text: string; select: { start: number; end: number } | null } {
  const base = mode === 'append' && cur.trim() ? cur.replace(/\s*$/, '') + '\n\n' : ''
  const r = firstPlaceholderRange(filled)
  return { text: base + filled, select: r ? { start: base.length + r.start, end: base.length + r.end } : null }
}

/** Werte der automatischen Platzhalter aus dem Zustand der Oberflaeche. */
export function autoValues(o: { previewPath?: string | null; cwd?: string | null; now?: Date }): Record<string, string> {
  const cwd = (o.cwd ?? '').replace(/[\\/]+$/, '')
  const name = cwd.split(/[\\/]/).pop() ?? ''
  return {
    datei: o.previewPath ?? '',
    projekt: name,
    datum: (o.now ?? new Date()).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }
}

/** Menue/Filter: Namen mit passendem Anfang zuerst, dann Name enthaelt, dann Text enthaelt. Leere Anfrage = alle. */
export function matchTemplates(list: readonly PromptTemplate[], query: string): PromptTemplate[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...list]
  const starts = list.filter((t) => t.name.toLowerCase().startsWith(q))
  const inName = list.filter((t) => !starts.includes(t) && t.name.toLowerCase().includes(q))
  const inText = list.filter((t) => !starts.includes(t) && !inName.includes(t) && t.text.toLowerCase().includes(q))
  return [...starts, ...inName, ...inText]
}

/** /vorlage <name>: genau passender Name (Gross/Klein egal), sonst bester Treffer, sonst null. */
export function findTemplate(list: readonly PromptTemplate[], name: string): PromptTemplate | null {
  const q = name.trim().toLowerCase()
  if (!q) return null
  return list.find((t) => t.name.trim().toLowerCase() === q) ?? matchTemplates(list, q)[0] ?? null
}

/** Eingabe "/vorlage <anfrage>" (auch /vorlagen, /template): Anfrage (darf leer sein), sonst null. Nur die erste Zeile. */
export function templateQuery(text: string): string | null {
  const m = /^\/(?:vorlage|vorlagen|template)\s([^\n]*)$/i.exec(text.trimStart())
  return m ? m[1] : null
}

/** Kurzvorschau fuer Menue/Liste: erste nicht leere Zeile, gekuerzt. */
export function templatePreview(text: string, max = 90): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}

/** Vorschlag fuer den Namen einer neuen Vorlage aus dem Text (erste Woerter). */
export function suggestTemplateName(text: string): string {
  const words = templatePreview(text, 200).replace(/[^\p{L}\p{N}\s{}-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 4).join(' ')
  return words.slice(0, 40) || 'Neue Vorlage'
}
