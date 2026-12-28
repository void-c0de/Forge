// Welle 74: Dienste des PCs fuer die Handy-App (main/handy-dienste.ts) und ihre Grenzen im Fernzugriff (main/remote.ts). Erfundene Daten.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined } }))
import { DATEI_MAX, dateiAblegen, htmlSeiten, sichererName, vomHandy, zielVon } from '../src/main/handy-dienste'
import { AufSchema, feldAus, TunSchema } from '../src/main/handy-seite'
import { getippt, nachtragen } from '../src/core/handy-seite'
import { GemerktePruefbefehle } from '../src/core/verify/gemerkt'
import { readAttachments } from '../src/main/attachments'
import { ALLOWED_CALLS, checkRemoteBild, checkRemoteOrdner } from '../src/main/remote'
import { readGlobalRules, writeGlobalRules } from '../src/main/rules'
import { IPC } from '../src/core/ipc-channels'
import { TRASH_UNDO_MS } from '../src/core/types'
import { CH } from '../mobile/src/lib/types'
import { PAPIERKORB_MS } from '../mobile/src/state/taten'

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'forge-handy-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('Datei vom Handy', () => {
  it('landet nur unter <Daten>/attachments/handy, egal wie der Name aussieht; gleiche Namen bleiben nebeneinander', () => {
    const b = Buffer.from('Hallo').toString('base64')
    const erste = dateiAblegen(dir, '..\\..\\Windows\\notiz.txt', b).path
    expect(dirname(erste)).toBe(join(dir, 'attachments', 'handy'))
    expect(erste.endsWith('notiz.txt')).toBe(true)
    expect(readFileSync(erste, 'utf8')).toBe('Hallo')
    expect(dateiAblegen(dir, 'notiz.txt', b).path.endsWith('notiz-2.txt')).toBe(true)
    for (const [von, zu] of [['../../a', 'a'], ['.env', 'env'], ['a:b?.md', 'a_b_.md'], ['', 'datei'], ['/', 'datei']]) expect(sichererName(von!)).toBe(zu)
  })
  it('geht als Anhang mit der Nachricht mit: das Modell bekommt den Inhalt', () => {
    const { path } = dateiAblegen(dir, 'liste.csv', Buffer.from('Monat;Betrag\nMai;12').toString('base64'))
    expect(JSON.stringify(readAttachments([path], { visionOk: false, dataDir: dir, resizer: null }))).toContain('Mai;12')
  })
  it('leer oder zu gross: abgelehnt', () => {
    expect(() => dateiAblegen(dir, 'a.txt', '')).toThrow('leer')
    expect(() => dateiAblegen(dir, 'a.bin', Buffer.alloc(DATEI_MAX + 1).toString('base64'))).toThrow('zu groß')
  })
})
describe('Regeln vom Handy', () => {
  it('überschreiben nie eine Fassung, die das Handy nicht gesehen hat', () => {
    writeGlobalRules(dir, '- Deutsch.')
    expect(() => writeGlobalRules(dir, '- Kurz.', '- Englisch.')).toThrow('inzwischen geändert')
    expect(readGlobalRules(dir).trim()).toBe('- Deutsch.')
    writeGlobalRules(dir, '- Kurz.', '- Deutsch.')
    expect(readGlobalRules(dir).trim()).toBe('- Kurz.')
  })
})
describe('Webseite des Projekts', () => {
  it('findet dieselben Seiten wie die Vorschau am PC: flach zuerst, index vorn, ohne node_modules', () => {
    for (const f of ['ueber.html', 'dist/index.html', 'node_modules/x/index.html', 'src/tief/index.html']) { mkdirSync(join(dir, dirname(f)), { recursive: true }); writeFileSync(join(dir, f), '<h1>x</h1>') }
    expect(htmlSeiten(dir)).toEqual(['dist/index.html', 'src/tief/index.html', 'ueber.html'])
    expect(htmlSeiten(join(dir, 'gibt-es-nicht'))).toEqual([])
  })
})
describe('Webseite bedienen: was vom Handy kommt, wird geprüft', () => {
  it('Adressen: Seiten des Projekts und die laufenden Server dieses Chats, sonst nichts', () => {
    const seiten = ['http://localhost:5173/', 'index.html']
    const z = (a: string) => zielVon(a, seiten, '/p', (abs) => `datei:${abs.replace(/\\/g, '/').replace(/^[A-Z]:/, '')}`)
    expect(z('http://localhost:5173/ueber?x=1')).toBe('http://localhost:5173/ueber?x=1')
    expect(z('index.html')).toBe('datei:/p/index.html')
    for (const a of ['http://localhost:8080/', 'https://localhost:5173/', 'http://beispiel.de/', 'http://a:b@localhost:5173/', '../geheim.html', 'andere.html', 'file:///etc/passwd', 'javascript:alert(1)', 'http://']) expect(z(a), a).toBeNull()
  })
  it('Eingaben: nur bekannte Taten in festen Grenzen', () => {
    const t = (...taten: unknown[]) => TunSchema.safeParse({ id: 'h1', nr: 0, taten }).success
    expect(t({ a: 'ab', x: 1, y: 2 }, { a: 'auf', x: 1, y: 2 })).toBe(true)
    expect(t({ a: 'text', wert: 'ä🙂' }, { a: 'text', wert: 'ab', nr: 12, vor: 'a' }, { a: 'wahl', i: [0], nr: 3 })).toBe(true)
    for (const schlecht of [{ a: 'skript', code: '1' }, { a: 'ab', x: Infinity, y: 0 }, { a: 'ab', x: 'links', y: 0 }, { a: 'taste', taste: 'F12' }, { a: 'text', wert: 'x'.repeat(10_001) }, { a: 'groesse', breite: 9000, hoehe: 10 }, { a: 'wahl', i: [-1] }, { a: 'text', wert: 'a', nr: '1);alert(1' }, { a: 'wahl', i: [0], nr: 1.5 }]) expect(t(schlecht), JSON.stringify(schlecht).slice(0, 60)).toBe(false)
    expect(t()).toBe(false)
    expect(t(...Array.from({ length: 81 }, () => ({ a: 'fertig' })))).toBe(false)
    expect(AufSchema.safeParse({ sessionId: 's', breite: 10, hoehe: 600, dichte: 2 }).success).toBe(false)
  })
  it('Getipptes landet im richtigen Feld: nur das Neue zählt, gelöscht wird nur, was dort auch steht', () => {
    expect(getippt('Anna', 'AnnaUlm')).toEqual({ weg: '', neu: 'Ulm' })
    expect(getippt('Ann', 'Anna')).toEqual({ weg: '', neu: 'a' })
    expect(getippt('Haus', 'Hans')).toEqual({ weg: 'u', neu: 'n' })
    expect(getippt('a', '')).toEqual({ weg: 'a', neu: '' })
    expect(nachtragen('Bad ', getippt('A', 'AEms'))).toBe('Bad Ems')
    expect(nachtragen('Kieö', getippt('BoKieö', 'BoKiel'))).toBe('Kiel')
    expect(nachtragen('Rom', getippt('Bonn', 'Bon'))).toBe('Rom')
  })
  it('Angaben der Seite über ihr Feld sind fremder Inhalt: gekürzt, nur Bekanntes, Kennwort nie', () => {
    expect(feldAus(false)).toBeNull()
    expect(feldAus({ art: 'boese' })).toBeNull()
    const f = feldAus({ art: 'text', name: 'n'.repeat(500), wert: 'geheim', geheim: true, oben: NaN, hoehe: 'x', tastatur: 'schad', punkte: 'nein' }, 7)!
    expect(f).toEqual({ art: 'text', name: 'n'.repeat(80), wert: '', geheim: true, nr: 0, tat: 7, oben: 0, hoehe: 0 })
  })
  it('Dateien für die Seite: nur aus der Ablage des Handys', () => {
    const b = Buffer.from('x').toString('base64')
    writeFileSync(join(dir, 'geheim.txt'), 'x')
    expect(vomHandy(dir, dateiAblegen(dir, 'a.txt', b).path)).toBe(true)
    expect(vomHandy(dir, join(dir, 'geheim.txt'))).toBe(false)
    expect(vomHandy(dir, join(dir, 'attachments', 'handy', '..', '..', 'geheim.txt'))).toBe(false)
  })
})
describe('Grenzen des Fernzugriffs', () => {
  it('neue Kanaele der App sind frei, Fenster und Dialoge des PCs nicht', () => {
    for (const k of [IPC.ATTACH_IMAGE_URL, IPC.TREE_LIST, IPC.RUN_FILE_DIFF, IPC.STEP_ABORT, IPC.MEMORY_UPDATE, IPC.MEMORY_RESTORE, IPC.RULES_GLOBAL_GET, IPC.FOLDERS_RECENT, IPC.FOLDERS_SET, IPC.REMOTE_SEITE, IPC.REMOTE_SEITE_AUF, IPC.REMOTE_SEITE_BILD, IPC.REMOTE_SEITE_TUN, IPC.REMOTE_SEITE_ZU, IPC.REMOTE_DATEI]) expect(ALLOWED_CALLS.has(k), k).toBe(true)
    for (const k of [IPC.RULES_GLOBAL_SET, IPC.RULES_PROJECT_GET, IPC.RULES_PROJECT_SET]) expect(ALLOWED_CALLS.has(k), k).toBe(true) // Regeln darf das Handy ändern
    for (const k of [IPC.FOLDERS_PICK, IPC.FILES_PICK, IPC.PROJECT_INIT_SAVE, IPC.REMOTE_NEW_TOKEN, IPC.TREE_WATCH]) expect(ALLOWED_CALLS.has(k), k).toBe(false)
  })
  it('Chat löschen wie am PC: Papierkorb und Zurückholen sind frei, die Frist ist dieselbe', () => {
    for (const k of [IPC.SESSION_TRASH, IPC.SESSION_RESTORE, IPC.SESSION_DELETE]) expect(ALLOWED_CALLS.has(k), k).toBe(true)
    expect([CH.SESSION_TRASH, CH.SESSION_RESTORE]).toEqual([IPC.SESSION_TRASH, IPC.SESSION_RESTORE])
    expect(PAPIERKORB_MS).toBe(TRASH_UNDO_MS)
  })
  it('Ordner dazunehmen: nur, was am PC schon benutzt wurde; Rechte aendern und herausnehmen geht', () => {
    const bekannt = [{ name: 'design', path: 'C:\\design' }]
    const add = (path: string) => ({ where: { sessionId: 's' }, action: { op: 'add', folders: [{ path }] } })
    expect(() => checkRemoteOrdner(add('C:\\design'), bekannt)).not.toThrow()
    expect(() => checkRemoteOrdner(add('C:\\Windows'), bekannt)).toThrow('am PC')
    expect(() => checkRemoteOrdner(add('C:\\design'), undefined)).toThrow()
    expect(() => checkRemoteOrdner({ action: { op: 'set', folders: [{ path: 'C:\\design' }] } }, bekannt)).toThrow()
    expect(() => checkRemoteOrdner({ action: { op: 'main', path: 'C:\\x' } }, bekannt)).toThrow()
    expect(() => checkRemoteOrdner({ action: { op: 'remove', path: 'C:\\design' } }, bekannt)).not.toThrow()
  })
  it('Bild: nur ein Dateiname', () => {
    expect(checkRemoteBild({ file: 'a.png', path: '/etc/passwd' })).toEqual({ file: 'a.png' })
    expect(() => checkRemoteBild({ file: '../a.png' })).toThrow()
  })
})

describe('Prüfbefehl vom Handy ändern', () => {
  it('bleibt ein gemerkter Befehl (keine Datei im Projekt, keine Rechte), nur einzeilig', () => {
    const g = new GemerktePruefbefehle(() => join(dir, 'pruefbefehle.json'))
    expect(g.vorschlag('/p', 'npm test')).toBe(false) // vom Modell: erst, wenn er hier schon durchlief
    expect(g.eintragen('/p', '  npm   test ')).toBe(true) // vom Benutzer: gilt gleich
    expect(g.liste()).toMatchObject([{ cwd: '/p', command: 'npm test' }])
    for (const c of ['', '  ', 'a\nb', 'x'.repeat(501)]) expect(() => g.eintragen('/p', c), JSON.stringify(c).slice(0, 20)).toThrow('einzeilig')
    g.vergessen('/p')
    expect(g.liste()).toEqual([])
  })
})
