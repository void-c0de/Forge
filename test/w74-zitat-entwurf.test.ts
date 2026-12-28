// Welle 74, Zitieren: angefangene Nachrichten (Text und Zitate) auf der Platte - Neustart, geloeschte Chats, Bilder aufraeumen. Erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '' }))
vi.mock('../src/main/settings', async () => {
  const fs = await import('node:fs')
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  return { dataDir: () => h.dir, readOnlyDataDir: () => null, loadSettings: () => structuredClone(DEFAULT_SETTINGS), writeJsonAtomic: (p: string, d: unknown) => fs.writeFileSync(p, JSON.stringify(d)) }
})
import { ENTWUERFE_DATEI, EntwurfSpeichernSchema, ladeEntwuerfe, speichereEntwurf } from '../src/main/entwuerfe'
import { cleanupSessionImages, createSession, deleteSession, purgeTrash, sessionExists, trashSession } from '../src/main/sessions'
import type { Zitat } from '../src/core/zitat'

const bild = (c: string): string => `${c.repeat(64)}.png`
const Z: Zitat = { id: 'z1', art: 'antwort', text: 'Erfunden', notiz: 'Dazu', bilder: [], dateien: { 'src/a.ts': '/p/src/a.ts' }, stelle: { n: 1, rolle: 'assistant', ab: 0, lang: 8, kopf: 'Erfunden', fuss: 'Erfunden' } }
beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-entwurf-')); mkdirSync(join(h.dir, 'attachments')) })
afterEach(() => rmSync(h.dir, { recursive: true, force: true }))

describe('Entwürfe', () => {
  it('Text und Zitate kommen nach dem Neustart unverändert wieder; leer = vergessen', () => {
    speichereEntwurf(h.dir, 'neu', { text: 'Halb fertig' })
    speichereEntwurf(h.dir, 'a', { text: 'x', zitate: [Z] })
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({ neu: { text: 'Halb fertig' }, a: { text: 'x', zitate: [Z] } })
    speichereEntwurf(h.dir, 'a', { text: '', zitate: [] })
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({ neu: { text: 'Halb fertig' } })
  })
  it('angehängte Dateien überstehen den Neustart wie der Text, auch ohne Text; mit „@“ gewählte nur zusammen mit ihm', () => {
    speichereEntwurf(h.dir, 'a', { text: '', dateien: ['/p/bild.png'], erwaehnt: {} })
    speichereEntwurf(h.dir, 'b', { text: 'sieh in @src/a.ts', dateien: [], erwaehnt: { 'src/a.ts': '/p/src/a.ts' } })
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({ a: { dateien: ['/p/bild.png'] }, b: { text: 'sieh in @src/a.ts', erwaehnt: { 'src/a.ts': '/p/src/a.ts' } } })
    speichereEntwurf(h.dir, 'a', { text: '', dateien: [] })
    expect(Object.keys(ladeEntwuerfe(h.dir, () => true))).toEqual(['b'])
  })
  it('ohne Entwurf wird keine Datei angelegt; Kaputtes und gelöschte Chats fallen weg', () => {
    speichereEntwurf(h.dir, 'a', { text: '' })
    expect(existsSync(join(h.dir, ENTWUERFE_DATEI))).toBe(false)
    writeFileSync(join(h.dir, ENTWUERFE_DATEI), JSON.stringify({ a: { text: 'da' }, b: { text: 'weg' }, c: { zitate: 'kaputt' }, neu: { text: 'n' } }))
    expect(ladeEntwuerfe(h.dir, (id) => id !== 'b')).toEqual({ a: { text: 'da' }, neu: { text: 'n' } })
    writeFileSync(join(h.dir, ENTWUERFE_DATEI), '{kaputt')
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({})
    expect(() => EntwurfSpeichernSchema.parse({ id: '../x', text: 'a' })).toThrow()
  })
  it('Bilder angefangener Zitate bleiben beim Aufräumen liegen, danach nicht mehr', () => {
    const s = createSession(h.dir, 'auto', 'm')
    const andere = createSession(h.dir, 'auto', 'm')
    for (const c of ['a', 'b']) writeFileSync(join(h.dir, 'attachments', bild(c)), 'x')
    speichereEntwurf(h.dir, s.id, { zitate: [{ ...Z, bilder: [join(h.dir, 'attachments', bild('a'))] }] })
    expect(sessionExists(s.id)).toBe(true)
    deleteSession(andere.id)
    expect(existsSync(join(h.dir, 'attachments', bild('a')))).toBe(true)
    expect(existsSync(join(h.dir, 'attachments', bild('b')))).toBe(false)
    speichereEntwurf(h.dir, s.id, { dateien: [join(h.dir, 'attachments', bild('a'))] }) // jetzt nur noch als Anhang
    cleanupSessionImages()
    expect(existsSync(join(h.dir, 'attachments', bild('a')))).toBe(true)
    speichereEntwurf(h.dir, s.id, {})
    cleanupSessionImages()
    expect(existsSync(join(h.dir, 'attachments', bild('a')))).toBe(false)
    expect(readFileSync(join(h.dir, ENTWUERFE_DATEI), 'utf8')).toBe('{}')
  })
  it('Chat endgültig gelöscht: auch sein angefangener Text, seine Zitate und deren Bilder; im Papierkorb bleibt alles', () => {
    const s = createSession(h.dir, 'auto', 'm')
    writeFileSync(join(h.dir, 'attachments', bild('a')), 'x')
    speichereEntwurf(h.dir, s.id, { text: 'erfundenes Geheimnis', zitate: [{ ...Z, bilder: [join(h.dir, 'attachments', bild('a'))] }] })
    speichereEntwurf(h.dir, 'neu', { text: 'bleibt' })
    trashSession(s.id)
    const roh = (): string => readFileSync(join(h.dir, ENTWUERFE_DATEI), 'utf8')
    expect(ladeEntwuerfe(h.dir, sessionExists, (id) => id === s.id)).toEqual({ neu: { text: 'bleibt' } })
    expect(roh()).toContain('erfundenes Geheimnis') // „Rückgängig“ geht noch
    expect(existsSync(join(h.dir, 'attachments', bild('a')))).toBe(true)
    purgeTrash([s.id])
    expect(roh()).toBe('{"neu":{"text":"bleibt"}}')
    expect(existsSync(join(h.dir, 'attachments', bild('a')))).toBe(false)
  })
  it('Entwürfe längst gelöschter Chats verschwinden beim nächsten Start aus der Datei', () => {
    writeFileSync(join(h.dir, ENTWUERFE_DATEI), JSON.stringify({ alt: { text: 'erfundenes Geheimnis' }, e1: { text: 'neuer Chat', ort: '/p' } }))
    ladeEntwuerfe(h.dir, () => false)
    expect(readFileSync(join(h.dir, ENTWUERFE_DATEI), 'utf8')).toBe('{"e1":{"text":"neuer Chat","ort":"/p"}}')
  })
  it('noch nicht zugestellte Nachrichten stehen mit im Entwurf', () => {
    const offen = [{ text: 'Aus deiner Antwort:\n> eins\n\nzwei', at: 5, dateien: ['/p/a.md'], zitate: { laenge: 26, liste: [{ id: 'a', art: 'antwort' as const, text: 'eins', ende: 26 }] } }]
    speichereEntwurf(h.dir, 'a', { offen })
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({ a: { offen } })
    speichereEntwurf(h.dir, 'a', { offen: [] })
    expect(ladeEntwuerfe(h.dir, () => true)).toEqual({})
  })
})
