// Welle 18 Paket A: Vorlagen - Speicher im Hauptprozess (src/main/templates.ts, Temp-Ordner), reine Helfer fuer Eingabefeld und
// Menue (src/renderer/src/lib/templates.ts), /vorlage-Befehl und der kleine Zustand (state/templates.ts mit Mock-API).
// Nur erfundene Vorlagen.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ saved: [] as unknown[], fail: '' }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  let list: { id: string; name: string; text: string; createdAt: number; updatedAt: number }[] = []
  api.templates = {
    list: async () => list,
    save: async ({ templates }) => {
      h.saved.push(templates)
      if (h.fail) throw new Error(h.fail)
      list = templates.map((t, i) => ({ id: t.id ?? `neu-${i}`, name: t.name ?? '', text: t.text ?? '', createdAt: 1, updatedAt: 2 }))
      return list
    }
  }
  return { getApi: () => api, isMock: () => true }
})

import { loadTemplates as loadFile, saveTemplates as saveFile, normalizeTemplates, templatesPath } from '../src/main/templates'
import {
  templatePlaceholders, fillTemplate, firstPlaceholderRange, insertTemplateText, autoValues, matchTemplates, findTemplate, templateQuery,
  templatePreview, suggestTemplateName
} from '../src/renderer/src/lib/templates'
import { parseSlashCommand, resolveCommand, completeCommand, COMMANDS_WITH_ARG, argHint, filterCommands } from '../src/renderer/src/lib/commands'
import { loadTemplates, addTemplate, removeTemplate, saveTemplates, getTemplates } from '../src/renderer/src/state/templates'
import { getState, setStateForTests } from '../src/renderer/src/state/store'
import { TEMPLATES_MAX, type PromptTemplate } from '../src/core/types'

const T = (id: string, name: string, text: string): PromptTemplate => ({ id, name, text, createdAt: 1, updatedAt: 1 })

describe('Vorlagen-Datei im Datenordner', () => {
  it('fehlt oder kaputt -> leere Liste; altes Format (nur Liste) wird gelesen; kaputte Eintraege fallen weg', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w18a-tpl-'))
    expect(loadFile(dir)).toEqual([])
    writeFileSync(templatesPath(dir), '{ kaputt')
    expect(loadFile(dir)).toEqual([])
    writeFileSync(templatesPath(dir), JSON.stringify([{ id: 'a', name: 'Eins', text: 'x' }, { id: 'b', name: '', text: 'ohne Namen' }, { id: 'a', name: 'Doppelt', text: 'y' }, 42]))
    expect(loadFile(dir).map((t) => t.name)).toEqual(['Eins'])
  })

  it('speichert atomar mit Version, behaelt ids/createdAt, aendert updatedAt nur bei Aenderung', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w18a-tpl2-'))
    const first = saveFile(dir, [{ name: '  Code prüfen ', text: 'Prüfe {datei}.' }], 1000)
    expect(first).toEqual([{ id: expect.stringMatching(/^[\w-]+$/), name: 'Code prüfen', text: 'Prüfe {datei}.', createdAt: 1000, updatedAt: 1000 }])
    const id = first[0].id
    const again = saveFile(dir, [{ id, name: 'Code prüfen', text: 'Prüfe {datei}.' }, { name: 'Neu', text: '' }], 2000)
    expect(again[0]).toMatchObject({ id, createdAt: 1000, updatedAt: 1000 }) // unveraendert
    expect(again[1]).toMatchObject({ name: 'Neu', createdAt: 2000, updatedAt: 2000 })
    const changed = saveFile(dir, [{ id, name: 'Code prüfen', text: 'Prüfe {datei} gründlich.' }], 3000)
    expect(changed[0]).toMatchObject({ id, createdAt: 1000, updatedAt: 3000 })
    const file = JSON.parse(readFileSync(templatesPath(dir), 'utf8')) as { version: number; templates: PromptTemplate[] }
    expect(file).toEqual({ version: 1, templates: changed })
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]) // keine Reste
  })

  it('kaputte vorhandene Datei bleibt als Sicherung erhalten, bevor neu geschrieben wird', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w18a-tpl3-'))
    writeFileSync(templatesPath(dir), '{ halb geschrieben')
    saveFile(dir, [{ name: 'A', text: 'b' }], 5555)
    expect(existsSync(join(dir, 'templates.defekt-5555.json'))).toBe(true)
    expect(readFileSync(join(dir, 'templates.defekt-5555.json'), 'utf8')).toBe('{ halb geschrieben')
  })

  it('prueft Eingaben mit deutschen Meldungen; doppelte/ungueltige ids werden neu vergeben', () => {
    expect(() => normalizeTemplates('x')).toThrow(/Liste erwartet/)
    expect(() => normalizeTemplates([{ name: ' ', text: 'x' }])).toThrow(/Bitte einen Namen/)
    expect(() => normalizeTemplates([{ name: 'n'.repeat(81), text: '' }])).toThrow(/höchstens 80/)
    expect(() => normalizeTemplates([{ name: 'A', text: 'x'.repeat(20001) }])).toThrow(/höchstens 20\.000/)
    expect(() => normalizeTemplates(Array.from({ length: TEMPLATES_MAX + 1 }, (_, i) => ({ name: `V${i}`, text: '' })))).toThrow(/Höchstens 200/)
    const r = normalizeTemplates([{ id: 'gleich', name: 'A', text: '' }, { id: 'gleich', name: 'B', text: '' }, { id: '../boese', name: 'C', text: '' }])
    expect(r[0].id).toBe('gleich')
    expect(r[1].id).not.toBe('gleich')
    expect(r[2].id).not.toBe('../boese')
  })
})

describe('Platzhalter und Einfuegen', () => {
  it('erkennt Platzhalter, aber kein JSON und keine Leerzeichen', () => {
    expect(templatePlaceholders('Prüfe {datei} wegen {fehler} und {datei}')).toEqual(['datei', 'fehler'])
    expect(templatePlaceholders('{"a": 1} und { leer } und {1x}')).toEqual([])
    expect(templatePlaceholders('{Größe} {thema_neu}')).toEqual(['Größe', 'thema_neu'])
  })

  it('fuellt bekannte Werte (Gross/Klein egal), leere Werte bleiben zum Ausfuellen', () => {
    expect(fillTemplate('Prüfe {Datei} in {projekt} am {datum}: {thema}', { datei: 'src/x.ts:12', projekt: 'demo', datum: '18.10.2026' }))
      .toEqual({ text: 'Prüfe src/x.ts:12 in demo am 18.10.2026: {thema}', open: ['thema'] })
    expect(fillTemplate('Prüfe {datei}', { datei: '' })).toEqual({ text: 'Prüfe {datei}', open: ['datei'] })
    expect(firstPlaceholderRange('Schreibe Tests für {thema} in {datei}')).toEqual({ start: 19, end: 26 })
    expect(firstPlaceholderRange('ohne')).toBeNull()
  })

  it('ersetzen bzw. anhaengen, Markierung auf dem ersten offenen Platzhalter', () => {
    expect(insertTemplateText('/vorlage te', 'Tests für {thema}', 'replace')).toEqual({ text: 'Tests für {thema}', select: { start: 10, end: 17 } })
    const a = insertTemplateText('Kontext zuerst  \n', 'Tests für {thema}', 'append')
    expect(a.text).toBe('Kontext zuerst\n\nTests für {thema}')
    expect(a.text.slice(a.select!.start, a.select!.end)).toBe('{thema}')
    expect(insertTemplateText('', 'fertig', 'append')).toEqual({ text: 'fertig', select: null })
  })

  it('automatische Werte: Datei der Vorschau, Projektname (Windows und Linux), Datum deutsch', () => {
    const now = new Date(2026, 9, 18)
    expect(autoValues({ previewPath: 'src/a.ts', cwd: '/home/erfunden/mein-projekt/', now })).toEqual({ datei: 'src/a.ts', projekt: 'mein-projekt', datum: '18.10.2026' })
    expect(autoValues({ cwd: 'C:\\Users\\erfunden\\Spiel', now }).projekt).toBe('Spiel')
    expect(autoValues({ now }).datei).toBe('')
  })
})

describe('Suchen, /vorlage und Menue', () => {
  const list = [T('1', 'Code prüfen', 'Prüfe {datei}'), T('2', 'Tests schreiben', 'Schreibe Tests'), T('3', 'Refactoring', 'Räume den Code auf'), T('4', 'Doku', 'Erkläre code-Stellen')]

  it('Treffer: Namensanfang, dann Name enthaelt, dann Text; leer = alle', () => {
    expect(matchTemplates(list, '').map((t) => t.id)).toEqual(['1', '2', '3', '4'])
    expect(matchTemplates(list, 'code').map((t) => t.id)).toEqual(['1', '3', '4'])
    expect(matchTemplates(list, 'TEST').map((t) => t.id)).toEqual(['2'])
    expect(findTemplate(list, 'tests schreiben')?.id).toBe('2')
    expect(findTemplate(list, 'ref')?.id).toBe('3')
    expect(findTemplate(list, 'gibtsnicht')).toBeNull()
    expect(findTemplate(list, '  ')).toBeNull()
  })

  it('/vorlage-Eingabe erkennt die Anfrage (auch /vorlagen, /template), nur einzeilig', () => {
    expect(templateQuery('/vorlage ')).toBe('')
    expect(templateQuery('/vorlage code p')).toBe('code p')
    expect(templateQuery('/Vorlagen x')).toBe('x')
    expect(templateQuery('/template x')).toBe('x')
    expect(templateQuery('/vorlage')).toBeNull() // noch im Befehlsmenue
    expect(templateQuery('/vorlage a\nb')).toBeNull()
    expect(templateQuery('Bitte /vorlage x')).toBeNull()
  })

  it('Befehl /vorlage: Alias, Argument, Menue fuellt "/vorlage " ein', () => {
    expect(parseSlashCommand('/vorlage Code prüfen')).toEqual({ name: 'vorlage', arg: 'Code prüfen', known: true })
    expect(resolveCommand('template')?.name).toBe('vorlage')
    expect(COMMANDS_WITH_ARG).toContain('vorlage')
    expect(completeCommand(resolveCommand('vorlage')!)).toBe('/vorlage ')
    expect(argHint('vorlage')).toBe('<name>')
    expect(filterCommands('vor').map((c) => c.name)).toContain('vorlage')
  })

  it('Vorschau und Namensvorschlag', () => {
    expect(templatePreview('\n\n  Erste Zeile  \nzweite')).toBe('Erste Zeile')
    expect(templatePreview('x'.repeat(200), 20)).toHaveLength(20)
    expect(suggestTemplateName('Prüfe bitte die Datei src/x.ts auf Fehler')).toBe('Prüfe bitte die Datei')
    expect(suggestTemplateName('')).toBe('Neue Vorlage')
  })
})

describe('Zustand der Vorlagen (Mock-API)', () => {
  beforeEach(() => { h.saved.length = 0; h.fail = ''; setStateForTests({ toasts: [] }) })

  it('laden, anlegen, loeschen - immer die ganze Liste an den Hauptprozess', async () => {
    expect(await loadTemplates(true)).toEqual([])
    expect(await addTemplate(' Erste ', 'Text {thema}')).toBe(true)
    expect(getTemplates().map((t) => t.name)).toEqual(['Erste'])
    expect(await addTemplate('Zweite', 'B')).toBe(true)
    expect(h.saved.at(-1)).toEqual([expect.objectContaining({ id: 'neu-0', name: 'Erste', text: 'Text {thema}' }), { name: 'Zweite', text: 'B' }])
    expect(await removeTemplate('neu-0')).toBe(true)
    expect(getTemplates().map((t) => t.name)).toEqual(['Zweite'])
  })

  it('Fehler beim Speichern: Meldung, Liste bleibt', async () => {
    const before = getTemplates()
    h.fail = 'Vorlage 1: Bitte einen Namen eingeben.'
    expect(await saveTemplates([{ name: '', text: 'x' }])).toBe(false)
    expect(getTemplates()).toBe(before)
    expect(getState().toasts.at(-1)?.text).toContain('Bitte einen Namen eingeben')
  })
})
