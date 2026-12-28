// Welle 18 (Paket D, eigene Idee 15): Startargument "--forge-open-folder <Ordner>" - Linux- und Windows-Pfade mit Leerzeichen
// und Umlauten, relative Pfade, das Windows-Problem "C:\" + Anfuehrungszeichen, additionalData der zweiten Instanz, Pruefung
// des Ordners (Datei -> ihr Ordner). Nur erfundene Pfade bzw. Temp-Ordner.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkFolder, cleanFolderArg, folderFromArgv, folderFromData, OPEN_FOLDER_FLAG, OPEN_FOLDER_KEY, openFolderData } from '../src/main/launch-args'

describe('Linux', () => {
  it('Ordner mit Leerzeichen und Umlauten kommt unveraendert an', () => {
    const dir = '/home/erfunden/Projekte/Mein Ordner – Ä Ö Ü ß'
    expect(folderFromArgv(['/opt/Forge/forge', '--no-sandbox', OPEN_FOLDER_FLAG, dir], '/', 'linux')).toBe(dir)
  })
  it('relativ zum Arbeitsordner der Instanz, "=" geht auch, ohne Flag nichts', () => {
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, 'unter/ordner/'], '/home/erfunden', 'linux')).toBe('/home/erfunden/unter/ordner')
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, '/home/erfunden/x//'], '/', 'linux')).toBe('/home/erfunden/x') // ohne Schluss-Trenner (keine Doppelten in der Projektliste)
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, '/'], '/', 'linux')).toBe('/')
    expect(folderFromArgv(['forge', `${OPEN_FOLDER_FLAG}=/tmp/erfunden x`], undefined, 'linux')).toBe('/tmp/erfunden x')
    expect(folderFromArgv(['forge', '/home/erfunden'], '/', 'linux')).toBeNull()
  })
  it('fehlender Wert, folgender Schalter, relativer Pfad ohne Arbeitsordner: nichts', () => {
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG], '/', 'linux')).toBeNull()
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, '--no-sandbox'], '/', 'linux')).toBeNull()
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, 'relativ'], undefined, 'linux')).toBeNull()
    expect(folderFromArgv(['forge', OPEN_FOLDER_FLAG, '   '], '/', 'linux')).toBeNull()
  })
  it('Anfuehrungszeichen sind unter Linux Teil des Namens', () => {
    expect(cleanFolderArg('/tmp/"zitat"', undefined, 'linux')).toBe('/tmp/"zitat"')
  })
})

describe('Windows', () => {
  it('Pfad mit Leerzeichen, Umlauten und Klammern', () => {
    const dir = 'C:\\Users\\Jürgen Müller\\Projekte\\Neu (2)'
    expect(folderFromArgv(['C:\\Forge\\Forge.exe', OPEN_FOLDER_FLAG, dir], 'C:\\Windows\\System32', 'win32')).toBe(dir)
  })
  it('Laufwerk "C:\\" aus "%V" kommt als C:" an und wird repariert', () => {
    expect(folderFromArgv(['Forge.exe', OPEN_FOLDER_FLAG, 'C:"'], undefined, 'win32')).toBe('C:\\')
    expect(folderFromArgv(['Forge.exe', OPEN_FOLDER_FLAG, 'D:'], undefined, 'win32')).toBe('D:\\')
    expect(cleanFolderArg('"E:\\Daten\\Ordner"', undefined, 'win32')).toBe('E:\\Daten\\Ordner')
  })
  it('Netzwerkpfad bleibt, relative und laufwerksrelative Pfade gelten ab dem Arbeitsordner', () => {
    expect(cleanFolderArg('\\\\nas\\Freigabe\\Projekt', undefined, 'win32')).toBe('\\\\nas\\Freigabe\\Projekt')
    expect(cleanFolderArg('unter', 'D:\\Arbeit', 'win32')).toBe('D:\\Arbeit\\unter')
    expect(cleanFolderArg('\\nur-wurzel', 'D:\\Arbeit', 'win32')).toBe('D:\\nur-wurzel')
    expect(cleanFolderArg('unter', undefined, 'win32')).toBeNull()
    expect(cleanFolderArg('C:/mit/schraegstrich', undefined, 'win32')).toBe('C:\\mit\\schraegstrich')
    expect(cleanFolderArg('C:\\Daten\\Projekt\\', undefined, 'win32')).toBe('C:\\Daten\\Projekt')
  })
  it('Schalter mit "=" und anderer Gross-/Kleinschreibung (Wert bleibt, wie er ist)', () => {
    expect(folderFromArgv(['forge.exe', '--forge-open-folder=C:\\X Y'], undefined, 'win32')).toBe('C:\\X Y')
    expect(folderFromArgv(['forge.exe', '--FORGE-OPEN-FOLDER=C:\\Groß Klein'], undefined, 'win32')).toBe('C:\\Groß Klein')
  })
})

describe('zweite Instanz (additionalData)', () => {
  it('Rundreise und kaputte Daten', () => {
    expect(openFolderData(null)).toEqual({})
    expect(openFolderData('/home/erfunden/a b')).toEqual({ [OPEN_FOLDER_KEY]: '/home/erfunden/a b' })
    expect(folderFromData(openFolderData('/home/erfunden/a b'), 'linux')).toBe('/home/erfunden/a b')
    expect(folderFromData(openFolderData('C:\\Ä Ö'), 'win32')).toBe('C:\\Ä Ö')
    expect(folderFromData(null, 'linux')).toBeNull()
    expect(folderFromData({ [OPEN_FOLDER_KEY]: 42 }, 'linux')).toBeNull()
    expect(folderFromData({ [OPEN_FOLDER_KEY]: 'relativ' }, 'linux')).toBeNull() // ohne Arbeitsordner nie relativ
    expect(folderFromData('kaputt', 'linux')).toBeNull()
  })
  it('ueberlange Pfade und Steuerzeichen', () => {
    expect(cleanFolderArg('/' + 'a'.repeat(5000), undefined, 'linux')).toBeNull()
    expect(cleanFolderArg('/tmp/a\nb', undefined, 'linux')).toBe('/tmp/ab')
  })
})

describe('Ordner pruefen', () => {
  const base = mkdtempSync(join(tmpdir(), 'forge-w18-ordner-'))
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it('vorhandener Ordner mit Leerzeichen/Umlauten ok, Datei -> ihr Ordner, fehlend -> Meldung', () => {
    const dir = join(base, 'Mein Projekt – Ä Ö Ü')
    mkdirSync(dir)
    writeFileSync(join(dir, 'notiz ä.txt'), 'erfunden')
    expect(checkFolder(dir, 'linux')).toEqual({ ok: true, dir })
    expect(checkFolder(join(dir, 'notiz ä.txt'), 'linux')).toEqual({ ok: true, dir })
    const missing = join(base, 'gibt es nicht')
    expect(checkFolder(missing, 'linux')).toEqual({ ok: false, error: `Ordner nicht gefunden: ${missing}` })
  })
  it('Windows-Pfade mit eingeschobenem Dateisystem', () => {
    const dirs = new Set(['C:\\Users\\Jürgen\\Projekt'])
    const stat = (p: string) => {
      if (dirs.has(p)) return { isDirectory: () => true }
      if (p === 'C:\\Users\\Jürgen\\Projekt\\main.cpp') return { isDirectory: () => false }
      throw new Error('ENOENT')
    }
    expect(checkFolder('C:\\Users\\Jürgen\\Projekt', 'win32', stat)).toEqual({ ok: true, dir: 'C:\\Users\\Jürgen\\Projekt' })
    expect(checkFolder('C:\\Users\\Jürgen\\Projekt\\main.cpp', 'win32', stat)).toEqual({ ok: true, dir: 'C:\\Users\\Jürgen\\Projekt' })
    expect(checkFolder('D:\\fehlt', 'win32', stat).ok).toBe(false)
  })
})
