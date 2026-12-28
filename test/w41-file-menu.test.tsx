// Welle 41: Rechtsklick-Menue fuer Dateien im Chat - Pfadpruefung (im Projekt, ../, Verknuepfung nach draussen, Windows ohne
// Gross/Klein), Menuepunkte (was geht wann), Markup an Tool-Karte und „Geänderte Dateien“. Nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, shell: {} }))
vi.mock('../src/main/sessions', () => ({ getSession: () => { throw new Error('nicht im Test') } }))
vi.mock('../src/main/settings', () => ({ dataDir: () => '/nicht/im/test', loadSettings: () => { throw new Error('nicht im Test') } }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})

import { guardFilePath, relInside, stripLineRef } from '../src/core/file-guard'
import { fileMenuStat, fileMenuAction, type ShellLike } from '../src/main/file-menu'
import { fileMenuItems, findFileTarget, relativePath, absolutePath, mentionText, type ElLike } from '../src/renderer/src/lib/filemenu'
import { place } from '../src/renderer/src/lib/place'
import { Schritt } from '../src/renderer/src/components/schritte'
import { Datei } from '../src/renderer/src/components/panel/Aenderungen'
import { handleRunEventForTests, runChangingFile } from '../src/renderer/src/components/ChangesPanel'
import { FileContextMenu } from '../src/renderer/src/components/FileContextMenu'
import { mergeComposerInsert, AttachmentChips } from '../src/renderer/src/components/Composer'
import { IPC } from '../src/core/ipc-channels'
import { ALLOWED_CALLS } from '../src/main/remote'
import type { FileMenuInfo } from '../src/core/types'

describe('Pfadprüfung (core/file-guard)', () => {
  it('relative Pfade im Projekt sind erlaubt, ../ und fremde absolute Pfade nicht', () => {
    const ok = guardFilePath({ path: 'src/a.ts:12-20', cwd: '/home/test/projekt' })
    expect(ok).toMatchObject({ ok: true, abs: '/home/test/projekt/src/a.ts', rel: 'src/a.ts' })
    expect(guardFilePath({ path: '../geheim.txt', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(guardFilePath({ path: 'src/../../geheim.txt', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(guardFilePath({ path: '/etc/passwd', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(guardFilePath({ path: '/home/test/projekt2/a.ts', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(guardFilePath({ path: '/home/test/projekt/README.md', cwd: '/home/test/projekt' })).toMatchObject({ ok: true, rel: 'README.md' })
    expect(guardFilePath({ path: '', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(guardFilePath({ path: 'a\0b', cwd: '/home/test/projekt' }).ok).toBe(false)
    expect(stripLineRef('src/a.ts:12')).toBe('src/a.ts')
    expect(stripLineRef('C:\\p\\a.ts')).toBe('C:\\p\\a.ts')
  })
  it('Forge-Anhänge: nur als absoluter Pfad, ohne relativen Pfad', () => {
    const extra = ['/home/test/daten/attachments']
    expect(guardFilePath({ path: '/home/test/daten/attachments/ab12.png', cwd: '/home/test/projekt', extraRoots: extra })).toMatchObject({ ok: true, rel: null })
    // relativ zaehlt nur der Arbeitsordner
    expect(guardFilePath({ path: '../daten/attachments/ab12.png', cwd: '/home/test/projekt', extraRoots: extra }).ok).toBe(false)
    expect(guardFilePath({ path: '/home/test/daten/sessions/x.json', cwd: '/home/test/projekt', extraRoots: extra }).ok).toBe(false)
  })
  it('Windows: Groß/Klein egal, anderes Laufwerk und Nachbarordner draußen', () => {
    const w = { cwd: 'C:\\Users\\Test\\Projekt', platform: 'win32' as const }
    expect(guardFilePath({ ...w, path: 'c:\\users\\test\\PROJEKT\\src\\Main.ts' })).toMatchObject({ ok: true, rel: 'src/Main.ts' })
    expect(guardFilePath({ ...w, path: 'src\\a.ts' })).toMatchObject({ ok: true, abs: 'C:\\Users\\Test\\Projekt\\src\\a.ts', rel: 'src/a.ts' })
    expect(guardFilePath({ ...w, path: 'D:\\Users\\Test\\Projekt\\a.ts' }).ok).toBe(false)
    expect(guardFilePath({ ...w, path: 'C:\\Users\\Test\\Projekt2\\a.ts' }).ok).toBe(false)
    expect(guardFilePath({ ...w, path: '..\\..\\x.txt' }).ok).toBe(false)
    expect(guardFilePath({ ...w, path: '\\\\server\\freigabe\\a.ts' }).ok).toBe(false)
    expect(relInside('C:\\A', 'c:\\a\\b', 'win32')).toBe('b')
  })
})

describe('Hauptprozess: fileMenuStat/fileMenuAction (echtes Dateisystem, erfundene Dateien)', () => {
  let base: string, proj: string, data: string
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forge-w41-'))
    proj = join(base, 'projekt'); data = join(base, 'daten')
    mkdirSync(join(proj, 'src'), { recursive: true })
    mkdirSync(join(data, 'attachments'), { recursive: true })
    writeFileSync(join(proj, 'src', 'a.ts'), 'export const a = 1\n')
    writeFileSync(join(proj, 'start.sh'), 'echo hallo\n')
    writeFileSync(join(base, 'draussen.txt'), 'nicht oeffnen\n')
    writeFileSync(join(data, 'attachments', 'ab12.png'), 'x')
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  it('vorhanden, gelöscht, Ordner, Anhang, draußen', () => {
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: 'src/a.ts:3' })).toMatchObject({ allowed: true, rel: 'src/a.ts', exists: true, isDir: false })
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: 'src/weg.ts' })).toMatchObject({ allowed: true, exists: false })
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: 'src' })).toMatchObject({ allowed: true, exists: true, isDir: true })
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: join(data, 'attachments', 'ab12.png') })).toMatchObject({ allowed: true, rel: null, exists: true })
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: '../draussen.txt' })).toMatchObject({ allowed: false })
  })
  it.skipIf(process.platform === 'win32')('Verknüpfung, die aus dem Projekt hinauszeigt, wird abgelehnt', () => {
    symlinkSync(join(base, 'draussen.txt'), join(proj, 'link.txt'))
    symlinkSync(join(base), join(proj, 'linkdir'))
    const r = fileMenuStat({ cwd: proj, dataDir: data, path: 'link.txt' })
    expect(r.allowed).toBe(false)
    expect(r.reason).toMatch(/Verknüpfung/)
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: 'linkdir/draussen.txt' }).allowed).toBe(false)
    // Verknuepfung innerhalb des Projekts bleibt erlaubt
    symlinkSync(join(proj, 'src', 'a.ts'), join(proj, 'intern.ts'))
    expect(fileMenuStat({ cwd: proj, dataDir: data, path: 'intern.ts' }).allowed).toBe(true)
  })
  it('Öffnen: Standardprogramm, Skripte nur markieren, Gelöschtes/Fremdes gar nicht', async () => {
    const calls: string[] = []
    const sh: ShellLike = { openPath: async (p) => { calls.push('open ' + p); return '' }, showItemInFolder: (p) => { calls.push('show ' + p) } }
    const a = fileMenuStat({ cwd: proj, dataDir: data, path: 'src/a.ts' })
    expect(await fileMenuAction(a, 'open', sh)).toEqual({ ok: true })
    expect(await fileMenuAction(a, 'reveal', sh)).toEqual({ ok: true })
    const sk = await fileMenuAction(fileMenuStat({ cwd: proj, dataDir: data, path: 'start.sh' }), 'open', sh)
    expect(sk.ok).toBe(false)
    expect(sk.message).toMatch(/Skripte/)
    expect((await fileMenuAction(fileMenuStat({ cwd: proj, dataDir: data, path: 'weg.ts' }), 'reveal', sh)).ok).toBe(false)
    expect((await fileMenuAction(fileMenuStat({ cwd: proj, dataDir: data, path: '/etc/hosts' }), 'open', sh)).ok).toBe(false)
    expect(calls).toEqual([`open ${join(proj, 'src', 'a.ts')}`, `show ${join(proj, 'src', 'a.ts')}`, `show ${join(proj, 'start.sh')}`])
  })
  it('nicht über den Fernzugriff erreichbar', () => {
    expect(ALLOWED_CALLS.has(IPC.FILE_MENU_STAT)).toBe(false)
    expect(ALLOWED_CALLS.has(IPC.FILE_MENU_ACTION)).toBe(false)
  })
})

describe('Menüpunkte (lib/filemenu)', () => {
  const t = { path: 'src/a.ts:12' }
  const ids = (items: { id: string; enabled: boolean }[]): string => items.map((i) => `${i.id}:${i.enabled ? 'an' : 'aus'}`).join(' ')
  const ok: FileMenuInfo = { allowed: true, abs: '/p/src/a.ts', rel: 'src/a.ts', exists: true, isDir: false }
  it('vorhandene Datei: alles an; mit Lauf zusätzlich „Änderungen anzeigen“', () => {
    expect(ids(fileMenuItems({ target: t, info: ok, canMention: true }))).toBe('show:an tree:an mention:an copy:an reveal:an editor:an open:an copyRel:an')
    expect(ids(fileMenuItems({ target: t, info: ok, canMention: true, changedRunId: 'r1' }))).toContain('changes:an')
  })
  it('gelöscht -> nur Pfade kopieren; draußen -> nur Pfad kopieren; Prüfung läuft -> Öffnen aus', () => {
    expect(ids(fileMenuItems({ target: t, info: { ...ok, exists: false }, canMention: true }))).toBe('show:aus tree:aus mention:aus copy:an reveal:aus editor:aus open:aus copyRel:an')
    expect(ids(fileMenuItems({ target: { path: '/etc/hosts' }, info: { allowed: false, reason: 'draußen', exists: false, isDir: false }, canMention: true }))).toBe('show:aus tree:aus mention:aus copy:an reveal:aus editor:aus open:aus copyRel:aus')
    const pending = fileMenuItems({ target: t, info: undefined, canMention: true })
    expect(ids(pending)).toBe('show:aus tree:aus mention:aus copy:an reveal:aus editor:aus open:aus copyRel:an')
    expect(pending[0].title).toMatch(/prüft/)
    // jeder Punkt hat einen Hilfetext
    for (const i of [...pending, ...fileMenuItems({ target: t, info: ok, changedRunId: 'r' })]) expect(i.title.length).toBeGreaterThan(10)
  })
  it('Pfade, Erwähnung, Ziel finden, Position im Fenster', () => {
    expect(relativePath({ path: './src/a.ts:3' }, undefined)).toBe('src/a.ts')
    expect(relativePath({ path: 'C:\\x\\a.ts' }, undefined)).toBeNull()
    expect(relativePath({ path: '../a.ts' }, undefined)).toBeNull()
    expect(absolutePath(t, ok)).toBe('/p/src/a.ts')
    expect(absolutePath(t, undefined)).toBe('src/a.ts')
    expect(mentionText('src/a.ts')).toBe('@src/a.ts')
    const leaf: ElLike = { dataset: {}, parentElement: { dataset: { filePath: 'src/b.ts', runId: 'r9' } } }
    expect(findFileTarget(leaf)).toEqual({ path: 'src/b.ts', runId: 'r9' })
    expect(findFileTarget({ dataset: { path: 'x.md' }, classList: { contains: (c) => c === 'file-link' } })).toEqual({ path: 'x.md' })
    expect(findFileTarget({ dataset: { path: 'x.md' }, classList: { contains: () => false } })).toBeNull()
    // am Rand klappt das Menü nach links oben auf, bleibt also ganz im Fenster
    const at = (x: number, y: number): { left: number; top: number } => { const p = place({ left: x, right: x, top: y, bottom: y }, 200, 180, 1000, 800, 'point'); return { left: p.left, top: p.top } }
    expect(at(990, 790)).toEqual({ left: 790, top: 610 })
    expect(at(10, 10)).toEqual({ left: 10, top: 10 })
  })
  it('@-Erwähnung wird mit Leerzeichen angehängt', () => {
    expect(mergeComposerInsert('Schau dir', { text: '@src/a.ts', inline: true })).toBe('Schau dir @src/a.ts')
    expect(mergeComposerInsert('', { text: '@src/a.ts', inline: true })).toBe('@src/a.ts')
  })
})

describe('Markup: Tool-Karte, Geänderte Dateien, Anhänge, Menü', () => {
  it('Schritt-Zeile trägt den Dateipfad (nur bei Datei-Werkzeugen)', () => {
    const zeile = (name: string, args: Record<string, unknown>): string => renderToStaticMarkup(<Schritt call={{ id: 'c1', name, arguments: args }} zustand="gut" aus="ok" laufId="r1" />)
    expect(zeile('edit_file', { path: 'src/a.ts', start_line: 1, end_line: 2 })).toMatch(/class="o m"[^>]*data-file-path="src\/a.ts" data-run-id="r1"/)
    expect(zeile('run_command', { command: 'ls' })).not.toContain('data-file-path')
  })
  it('Reiter „Änderungen“: Pfad + Lauf je Zeile; Lauf wird gefunden', () => {
    handleRunEventForTests({ type: 'file_changed', runId: 'w41-r1', path: 'src/a.ts', kind: 'modified' } as never)
    const html = renderToStaticMarkup(<Datei runId="w41-r1" c={{ path: 'src/a.ts', kind: 'modified', backedUp: true }} zurueck={false} fest={false} />)
    expect(html).toMatch(/data-file-path="src\/a.ts" data-run-id="w41-r1"/)
    expect(runChangingFile('src\\A.ts:4')).toBe('w41-r1')
    expect(runChangingFile('src/nie.ts')).toBeNull()
  })
  it('Anhang-Chips tragen den Pfad', () => {
    expect(renderToStaticMarkup(<AttachmentChips paths={['/home/test/projekt/notiz.md']} />)).toContain('data-file-path="/home/test/projekt/notiz.md"')
  })
  it('Menü: alle Punkte mit Hilfetext, nicht passende deaktiviert', () => {
    const html = renderToStaticMarkup(<FileContextMenu menu={{ target: { path: 'src/weg.ts' }, x: 5, y: 5, viaKey: false, sessionId: 's1', info: { allowed: true, abs: '/p/src/weg.ts', rel: 'src/weg.ts', exists: false, isDir: false } }} onClose={() => undefined} />)
    // Reihenfolge der Vorlage; Standardprogramm und relativer Pfad stehen unter „Weiteres“
    for (const l of ['Öffnen', 'Im Ordner zeigen', 'In die Nachricht einfügen', 'Pfad kopieren', 'Im Explorer zeigen', 'Im Editor öffnen', 'Weiteres']) expect(html).toContain(`>${l}</span>`)
    expect((html.match(/<button[^>]*disabled=""/g) ?? []).length).toBe(5)
    expect((html.match(/<button/g) ?? []).length).toBe((html.match(/<button[^>]*title="/g) ?? []).length + 1) // „Weiteres“ klappt nur auf
    expect(html).toContain('role="menu"')
  })
})
