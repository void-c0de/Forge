// Welle 18 Paket A: Vorlagen = gespeicherte Auftraege (Name + Text, optional Platzhalter wie {datei}) in
// <Datenordner>/templates.json. Nur der Main-Prozess liest/schreibt die Datei; der Agent hat keinen Zugriff (kein Tool).
// Bewusst OHNE Electron-Import (testbar mit Temp-Ordnern); den IPC-Kanal verdrahtet chat-comfort.ts.
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { PromptTemplateSchema, TEMPLATES_FILE, TEMPLATES_MAX, TEMPLATE_NAME_MAX_CHARS, TEMPLATE_TEXT_MAX_CHARS, type PromptTemplate } from '../core/types'

export const templatesPath = (dir: string): string => join(dir, TEMPLATES_FILE)

interface TemplatesFile { version: 1; templates: PromptTemplate[] }

/** Datei lesen; fehlt sie oder ist sie kaputt -> leere Liste. Einzelne kaputte Eintraege werden uebersprungen. */
export function loadTemplates(dir: string): PromptTemplate[] {
  const file = templatesPath(dir)
  if (!existsSync(file)) return []
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return []
  }
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as { templates?: unknown })?.templates) ? (raw as { templates: unknown[] }).templates : []
  const out: PromptTemplate[] = []
  const ids = new Set<string>()
  for (const e of list) {
    const p = PromptTemplateSchema.safeParse(e)
    if (!p.success || ids.has(p.data.id)) continue
    ids.add(p.data.id)
    out.push(p.data)
    if (out.length >= TEMPLATES_MAX) break
  }
  return out
}

/** Eingabe aus der Oberflaeche pruefen und vervollstaendigen (id, Zeitstempel). Wirft mit deutscher Meldung bei Unsinn. */
export function normalizeTemplates(input: unknown, prev: readonly PromptTemplate[] = [], now = Date.now()): PromptTemplate[] {
  if (!Array.isArray(input)) throw new Error('Vorlagen: Liste erwartet.')
  if (input.length > TEMPLATES_MAX) throw new Error(`Höchstens ${TEMPLATES_MAX} Vorlagen.`)
  const before = new Map(prev.map((t) => [t.id, t]))
  const ids = new Set<string>()
  return input.map((e, i) => {
    const o = (e ?? {}) as Record<string, unknown>
    const name = typeof o['name'] === 'string' ? o['name'].trim() : ''
    const text = typeof o['text'] === 'string' ? o['text'] : ''
    if (!name) throw new Error(`Vorlage ${i + 1}: Bitte einen Namen eingeben.`)
    if (name.length > TEMPLATE_NAME_MAX_CHARS) throw new Error(`Vorlage „${name.slice(0, 30)}…“: Name höchstens ${TEMPLATE_NAME_MAX_CHARS} Zeichen.`)
    if (text.length > TEMPLATE_TEXT_MAX_CHARS) throw new Error(`Vorlage „${name}“: Text höchstens ${TEMPLATE_TEXT_MAX_CHARS.toLocaleString('de-DE')} Zeichen.`)
    let id = typeof o['id'] === 'string' && /^[\w-]{1,64}$/.test(o['id']) ? o['id'] : ''
    if (!id || ids.has(id)) id = randomUUID()
    ids.add(id)
    const old = before.get(id)
    const changed = !old || old.name !== name || old.text !== text
    return { id, name, text, createdAt: old?.createdAt || now, updatedAt: changed ? now : old.updatedAt }
  })
}

/** Ganze Liste speichern (atomar). Ist die vorhandene Datei kaputt, bleibt sie als templates.defekt-<Zeit>.json erhalten. */
export function saveTemplates(dir: string, input: unknown, now = Date.now()): PromptTemplate[] {
  const file = templatesPath(dir)
  const prev = loadTemplates(dir)
  if (existsSync(file)) {
    try {
      JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      try { copyFileSync(file, join(dir, `templates.defekt-${now}.json`)) } catch { /* Sicherung ist optional */ }
    }
  }
  const list = normalizeTemplates(input, prev, now)
  const data: TemplatesFile = { version: 1, templates: list }
  writeFileAtomicSync(file, JSON.stringify(data, null, 2) + '\n')
  return list
}
