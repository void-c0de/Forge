// Welle 79: Fragen um Erlaubnis und die Windows-Meldung dazu sind in Alltagssprache; der Klick auf die Meldung öffnet den richtigen Chat.
// Dazu: Der Grund eines gescheiterten Auftrags übersteht einen Neustart. Erfundene Testdaten, ohne Electron.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', meldungen: [] as { title: string; body: string; klick?: () => void }[], gesendet: [] as unknown[][] }))
vi.mock('electron', () => {
  class Notification {
    static isSupported(): boolean { return true }
    private m: (typeof h.meldungen)[number]
    constructor(o: { title: string; body: string }) { this.m = { title: o.title, body: o.body } }
    on(e: string, f: () => void): void { if (e === 'click') this.m.klick = f }
    show(): void { h.meldungen.push(this.m) }
  }
  return { Notification, BrowserWindow: {}, ipcMain: {}, screen: {}, app: { getPath: () => h.dir, isPackaged: false } }
})
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  const { writeFileSync } = await import('node:fs')
  return { loadSettings: () => DEFAULT_SETTINGS, saveSettings: () => DEFAULT_SETTINGS, dataDir: () => h.dir, writeJsonAtomic: (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d)) }
})
vi.mock('../src/main/forge-fenster', () => {
  const w = { isFocused: () => false, isDestroyed: () => false, isMinimized: () => false, restore: () => undefined, show: () => undefined, focus: () => undefined, flashFrame: () => undefined, once: () => undefined, webContents: { send: (...a: unknown[]) => { h.gesendet.push(a) } } }
  return { forgeFenster: () => [w] }
})

import { freigabeFrage } from '../src/core/freigabe'
import { ALL_TOOLS } from '../src/core/tools/registry'
import { notifyRunEvent } from '../src/main/notify'

const f = (name: string, args: Record<string, unknown> = {}): { frage: string; was: string; datei?: string } => freigabeFrage({ id: 'x', name, arguments: args })
beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w79-')); h.meldungen.length = 0; h.gesendet.length = 0 })

describe('Fragen um Erlaubnis', () => {
  it('jedes Werkzeug hat seine eigene Frage, nie seinen internen Namen', () => {
    for (const t of ALL_TOOLS) {
      const x = f(t.name, { path: 'src/zeit.ts', url: 'https://doku.example/', repo: 'erfunden/uhr' })
      expect(x.frage, t.name).toMatch(/^Darf Forge .+\?$/)
      expect(x.frage, t.name).not.toContain(t.name)
      expect(x.frage, t.name).not.toContain('Werkzeug „')
      expect(`${x.frage} ${x.was}`, t.name).not.toMatch(/verify|[a-z]+_[a-z]+/)
    }
  })
  it('sagt, worum es geht, und zeigt die übrigen Angaben mit deutschem Namen', () => {
    expect(f('verify', { target: 'npm test' })).toEqual({ frage: 'Darf Forge diese Prüfung ausführen?', was: 'npm test' })
    expect(f('github_fetch_repo', { repo: 'erfunden/uhr', overwrite: true })).toEqual({ frage: 'Darf Forge dieses Projekt von GitHub holen?', was: 'erfunden/uhr\nÜberschreiben: ja' })
    expect(f('github_read', { repo: 'erfunden/uhr', path: 'README.md' }).was).toBe('erfunden/uhr/README.md')
    expect(f('save_page', { url: 'https://doku.example/a' })).toEqual({ frage: 'Darf Forge diese Webseite speichern?', was: 'https://doku.example/a' })
    expect(f('http_request', { url: 'http://127.0.0.1:3000/x', method: 'post', json: { name: 'Uhr', an: true } })).toEqual({ frage: 'Darf Forge diese Anfrage senden?', was: 'POST http://127.0.0.1:3000/x\nDaten: Name: Uhr, An: ja' })
    expect(f('keyword_rules', { action: 'add', pattern: 'mach blau', note: 'Farbe ändern' })).toEqual({ frage: 'Darf Forge deine Stichwörter ändern?', was: 'mach blau\nHinweis: Farbe ändern' })
    expect(f('keyword_rules', { action: 'remove', id: 'k1' })).toEqual({ frage: 'Darf Forge dieses Stichwort löschen?', was: 'Kennung: k1' })
  })
  it('bei fremden Programmen steht der Name dabei, samt allem, was hinausgeht', () => {
    expect(f('mcp', { action: 'call', server: 'kalender', tool: 'create_event', arguments: { title: 'Zahnarzt', tag: 3 } })).toEqual({ frage: 'Darf Forge „create_event“ von „kalender“ benutzen?', was: 'Titel: Zahnarzt\nTag: 3' })
    expect(f('fremdes_ding', { max_pages: 5 })).toEqual({ frage: 'Darf Forge das Werkzeug „fremdes_ding“ benutzen?', was: 'Höchstens Seiten: 5' })
  })
  it('sehr lange Angaben werden gekürzt', () => { expect(f('http_request', { url: 'http://x', body: 'a'.repeat(2000) }).was.length).toBeLessThan(620) })
})

describe('Windows-Meldung', () => {
  it('der Klick holt Forge nach vorn und öffnet den Chat, der gemeint ist', () => {
    notifyRunEvent('permission', 'Forge wartet auf dich', 'Darf Forge diesen Befehl ausführen? · Zeitumstellung', 's-7')
    expect(h.meldungen).toHaveLength(1)
    expect(h.gesendet).toEqual([])
    h.meldungen[0]!.klick!()
    expect(h.gesendet).toEqual([['app:command', { kind: 'openSession', sessionId: 's-7' }]])
  })
  it('ohne Chat bleibt es beim Fenster', () => {
    notifyRunEvent('done', 'Forge: fertig', 'x')
    h.meldungen[0]!.klick!()
    expect(h.gesendet).toEqual([])
  })
})

describe('Grund eines gescheiterten Auftrags', () => {
  it('steht im gespeicherten Chat', async () => {
    const { createSession, getSession, recordRunOutcome } = await import('../src/main/sessions')
    const s = createSession(h.dir, 'auto', 'm')
    recordRunOutcome(s.id, 'r1', { status: 'error', endedAt: 5, endMessage: 'Der Modell-Server kam nicht hoch.' })
    expect(getSession(s.id).runRecords?.r1).toMatchObject({ status: 'error', endMessage: 'Der Modell-Server kam nicht hoch.' })
  })
})
