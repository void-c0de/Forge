// @vitest-environment happy-dom
// Welle 74: Schritt-Zeilen im Chat (docs/design/DESIGN.md, "Schritt-Zeilen: Verben"). Jedes Werkzeug hat ein Verb und laesst sich in jedem
// Zustand aufklappen - mit lesbarem Inhalt, nie rohem JSON, nie leer. Dazu: echte Ausgaben der Werkzeuge, Endzeile, Bilder, Gedaechtnis,
// Live-Ausgabe. Nur erfundene Daten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_TOOLS, dispatchTool } from '../src/core/tools/registry'
import { STEP_ABORTED } from '../src/core/step-control'
import { ordnerNeuigkeiten } from '../src/core/ordner'
import type { StepExtra, ToolContext } from '../src/core/types'
import { DEFAULT_SETTINGS, type ChatMessage, type MemoryPoint, type Session } from '../src/preload/api'
import { Schritt, Schritte } from '../src/renderer/src/components/schritte/Schritt'
import { beschreibe, dauer, ohneFertig, pruefungVon, zustandVon, type Zustand } from '../src/renderer/src/components/schritte/sicht'
import { STEP_ABORTED_TEXT } from '../src/renderer/src/components/schritte/texte'
import { hatVerb, kopfVon } from '../src/renderer/src/components/schritte/verben'
import { handleRunEventForTests } from '../src/renderer/src/components/ChangesPanel'
import ChatView from '../src/renderer/src/components/ChatView'
import { getState, setStateForTests } from '../src/renderer/src/state/store'
import { getApi } from '../src/renderer/src/state/api'
import { ladeGemerkteBefehle } from '../src/renderer/src/state/pruefbefehle'
import { liveAusgabeDazu, liveAusgabeEnde } from '../src/renderer/src/state/live-ausgabe'
import { stromAlles } from '../src/renderer/src/lib/strom'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let host: HTMLDivElement
let root: Root
const calls: Record<string, unknown[]> = {}
const note = (k: string) => (...a: unknown[]): void => { (calls[k] ??= []).push(a[0]) }
const punkt = (o: Partial<MemoryPoint> & { id: string; title: string }): MemoryPoint => ({ body: '', tags: [], links: [], project: null, createdAt: 1, updatedAt: 1, uses: 0, ...o })

beforeEach(() => {
  for (const k of Object.keys(calls)) delete calls[k]
  document.documentElement.dataset.anim = 'off'
  const memory = {
    delete: vi.fn(async (id: string) => note('vergessen')(id)), restore: vi.fn(async (p: MemoryPoint) => { note('zurueck')(p); return p }),
    update: vi.fn(async (o: { id: string }) => { note('aendern')(o); return { ...getState().memory.find((p) => p.id === o.id)!, ...o } as MemoryPoint }), list: async () => []
  }
  ;(window as unknown as { forge: unknown }).forge = {
    runs: { start: async () => ({}), onEvent: () => () => undefined, abortStep: vi.fn(async (o: unknown) => { note('abbrechen')(o); return true }) },
    changes: { get: async (runId: string) => ({ runId, sessionId: 's1', cwd: '/p', changes: [], canUndo: false }) },
    files2: { imageUrl: async (o: { file?: string }) => (o.file?.startsWith('weg') ? null : `data:image/png;base64,${o.file}`) },
    verify: { set: vi.fn(async (o: unknown) => { note('pruefbefehl')(o); return true }) }, memory, pruefer: {}
  }
  setStateForTests({ settings: DEFAULT_SETTINGS, memory: [], runs: [], toolMeta: {}, runTelemetry: {}, appliedRules: {}, appliedTokens: {}, memoryNotes: {}, runStartAt: {}, pruefer: {}, strayFiles: {}, syntaxNotes: {}, hookNotes: {}, loopNotes: {}, activeRunId: null, session: { id: 's1', title: 't', cwd: '/p', messages: [], stats: null } as unknown as Session })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; liveAusgabeEnde() })
const zeige = async (el: React.ReactNode): Promise<void> => { await act(async () => { root.render(el); await Promise.resolve() }) }
const klick = async (sel: string | Element): Promise<void> => { const e = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!e) throw new Error(`fehlt: ${String(sel)}`); await act(async () => { (e as HTMLElement).click(); await new Promise((r) => setTimeout(r, 0)) }) }
const text = (sel: string): string => (document.querySelector(sel)?.textContent ?? '').replace(/\u00a0/g, ' ')

/** Je Werkzeug ein Aufruf mit Angaben und einer Ausgabe, wie das Werkzeug sie schreibt; soll = steht aufgeklappt da. */
const PROBEN: Record<string, { args: Record<string, unknown>; aus: string; soll: string; extra?: StepExtra }> = {
  read_file: { args: { path: 'src/a.ts' }, aus: 'src/a.ts (Zeilen 3-4 von 9)\nhash(3-4)=ab\n3|const a = 1\n4|const b = 2\n… (5 weitere Zeilen folgen)', soll: 'const b = 2' },
  list_files: { args: { path: 'src' }, aus: 'src/lib/\nsrc/a.ts', soll: 'src/lib/' },
  grep: { args: { pattern: 'setHours' }, aus: 'src/a.ts:41: d.setHours(i)', soll: 'd.setHours(i)' },
  write_file: { args: { path: 'src/neu.ts', content: 'x' }, aus: 'geschrieben: src/neu.ts (1 Zeilen)', soll: 'x' },
  edit_file: { args: { path: 'src/a.ts', start_line: 1, end_line: 2, new_content: 'neu' }, aus: 'bearbeitet: src/a.ts (Zeilen 1-2: 2 entfernt, 1 eingefuegt; jetzt 8 Zeilen)', soll: 'neu' },
  multi_edit: { args: { path: 'src/a.ts', edits: [{ old_text: 'alt', new_content: 'neu' }] }, aus: 'bearbeitet: src/a.ts (1 Änderung: 1 Zeilen entfernt, 1 eingefügt; jetzt 8 Zeilen)', soll: 'alt' },
  run_command: { args: { command: 'npm test' }, aus: 'exit 0 in 3100ms\nalles gut', soll: 'alles gut' },
  run_background: { args: { command: 'npm run dev' }, aus: 'Hintergrund-Prozess bg1 gestartet (PID 7).\nbg1 (npm run dev): läuft seit 2 s\nNeue Ausgabe:\nready', soll: 'ready' },
  read_output: { args: { id: 'bg1' }, aus: 'bg1 (npm run dev): läuft seit 9 s\n(keine neue Ausgabe)', soll: 'npm run dev' },
  stop_process: { args: { id: 'bg1' }, aus: 'bg1 beendet.\nbg1 (npm run dev): beendet (exit 0)\n(keine neue Ausgabe)', soll: 'npm run dev' },
  verify: { args: {}, aus: 'VERIFY GRÜN: exit 0 in 3100ms · 49 passed (49)', soll: '49 bestanden', extra: { command: 'npm test' } },
  web_search: { args: { query: 'wetter' }, aus: '1. Titel\n   https://beispiel.test/a\n   Auszug', soll: 'Auszug' },
  web_fetch: { args: { url: 'https://beispiel.test/a' }, aus: 'Titel: Seite\nURL: https://beispiel.test/a\nStatus: 200\n\nInhalt der Seite', soll: 'Inhalt der Seite' },
  remember: { args: { title: 'Merksatz', body: 'Genauer Text' }, aus: 'Gemerkt: Merksatz (aaaaaaaa, Verweise: 0)', soll: 'Genauer Text' },
  search_docs: { args: { query: 'fenster' }, aus: '1. sdk/window.h:3-9 (Score 0,83)\nWindow::create', soll: 'Window::create' },
  use_skill: { args: { name: 'diagramme' }, aus: '# Skill: diagramme\n\nAchsen beschriften.', soll: 'Achsen beschriften.' },
  outline: { args: { path: 'src/a.ts' }, aus: 'src/a.ts (90 Zeilen) Umriss:\n003| function a()\n010| function b()', soll: 'function b()' },
  set_tasks: { args: { tasks: [{ title: 'Eins' }, { title: 'Zwei' }] }, aus: '2 Etappen angelegt.', soll: 'Zwei' },
  save_page: { args: { url: 'https://beispiel.test' }, aus: 'gespeichert: /p/web/seite.md (120 Zeichen)', soll: 'seite.md' },
  crawl_site: { args: { url: 'https://beispiel.test' }, aus: '3 Seite(n) gespeichert unter /p/web (index.md angelegt).', soll: '3 Seite(n)' },
  github_search: { args: { query: 'x' }, aus: 'GitHub-Code-Suche „x“: 1 Treffer, 1 gezeigt.\n1. demo/repo – src/x.ts\n   const x = 1', soll: 'const x = 1' },
  github_read: { args: { repo: 'demo/repo', path: 'a.ts' }, aus: 'demo/repo/a.ts (main):\n1: eins\n2: zwei', soll: 'zwei' },
  github_fetch_repo: { args: { repo: 'demo/repo' }, aus: 'Geholt nach /p/repo', soll: '/p/repo' },
  http_request: { args: { url: 'https://beispiel.test/api' }, aus: 'GET https://beispiel.test/api\nStatus: 200 OK\nDauer: 12 ms\nBody: 30 Zeichen (json)\n\n{"ort":"Neustadt","grad":12}', soll: 'Neustadt' },
  learn_from_file: { args: { path: 'notizen.md' }, aus: 'Neue Punkte:\n- Erster Punkt', soll: 'Erster Punkt' },
  keyword_rules: { args: { action: 'add', pattern: 'deploy*' }, aus: 'Stichwort angelegt', soll: 'Stichwort angelegt' },
  notes: { args: { action: 'append', text: 'offen: Tests' }, aus: 'Notizblock gespeichert (12/4000 Zeichen).', soll: 'offen: Tests' },
  find_symbol: { args: { name: 'parse' }, aus: 'Definition von „parse“ (1):\nsrc/p.ts:4: function parse()  [function]\nVerwendungen (1):\nsrc/q.ts:9: parse(x)', soll: 'parse(x)' },
  ask_user: { args: { questions: [{ header: 'Einheit', question: 'Celsius oder Fahrenheit?', options: [{ label: 'Celsius' }, { label: 'Fahrenheit' }] }] }, aus: 'Antwort des Benutzers:\nFrage 1 (Einheit): Celsius\nArbeite mit diesen Antworten weiter (keine erneute Bestätigung nötig).', soll: 'Fahrenheit' },
  propose_verify: { args: { command: 'npm test', reason: 'Das Projekt hat Tests.' }, aus: 'Gemerkt: „npm test“ prüft ab jetzt dieses Projekt – rufe verify (ohne target) auf.', soll: 'prüfte Forge dieses Projekt', extra: { pruefbefehl: { befehl: 'npm test', gemerkt: true } } },
  mcp: { args: { action: 'call', server: 'datenbank', tool: 'abfragen', arguments: { grenze: 2, wo: { ort: 'Neustadt' } } }, aus: '[{"name":"Neustadt","breite":50.94},{"name":"Jena","breite":50.93}]', soll: 'Jena' },
  browser_check: { args: { path: 'index.html', screenshot: true }, aus: 'BROWSER OK: index.html — Titel: „Demo“\nLayout: body 1280×800 px', soll: 'Demo', extra: { images: [{ name: 'index.html', file: 'a.png', w: 1280, h: 800 }] } }
}
const FEHLER = 'Das ging nicht: erfundener Grund'
const lesbarGeprueft = (t: string, was: string): void => {
  expect(t.trim().length, `${was}: leer`).toBeGreaterThan(3)
  expect(t, was).not.toMatch(/\{"|\[\{|\[object|undefined|NaN|":/)
  expect(t, `${was}: Fachwort`).not.toMatch(/\bverify\b/i)
}

describe('jedes Werkzeug laesst sich aufklappen', () => {
  it('hat ein Verb und eine Probe (neues Werkzeug: Eintrag in schritte/verben.ts und hier)', () => {
    for (const t of ALL_TOOLS) {
      expect(hatVerb(t.name), `${t.name}: kein Verb`).toBe(true)
      expect(PROBEN[t.name], `${t.name}: keine Probe`).toBeTruthy()
      const k = kopfVon({ name: t.name, arguments: PROBEN[t.name].args })
      expect(k.war && k.ist, t.name).toBeTruthy()
      expect(k.war + k.ist, `${t.name}: Werkzeugname statt Klartext`).not.toContain(t.name)
    }
  })

  it('Prüfbefehl: still gemerkt wird eine Zeile mit Ändern und Vergessen, verfallen bleibt unsichtbar; eine nicht geschriebene forge.json heißt auch so', async () => {
    const w = getApi() as unknown as { verify: ReturnType<typeof getApi>['verify'] }
    w.verify ??= {} as ReturnType<typeof getApi>['verify']
    const api = w.verify
    const echt = { set: api.set, remembered: api.remembered }
    const gesetzt: unknown[] = []
    let liste = [{ cwd: getState().session!.cwd, command: 'npm test', at: 1 }]
    api.remembered = async () => liste
    api.set = async (o) => { gesetzt.push(o); if (o.forget) liste = []; return true }
    try {
      await act(async () => { await ladeGemerkteBefehle() })
      const zeile = (gemerkt: boolean, name = 'propose_verify', args: Record<string, unknown> = { command: 'npm test' }): React.JSX.Element => <Schritt key={`${name}-${gemerkt}`} call={{ id: 'p1', name, arguments: args }} zustand="gut" aus="forge.json nicht geschrieben" extra={{ pruefbefehl: { befehl: 'npm test', gemerkt } }} laufId={null} />
      await zeige(zeile(false))
      expect(document.querySelector('.schritt')).toBeNull()
      await zeige(zeile(true))
      expect(text('.schritt')).toContain('Gemerktnpm test prüft dieses Projekt')
      await klick(document.querySelector('.schritt')!)
      expect([...document.querySelectorAll('.det .sbtn')].map((b) => b.textContent)).toEqual(['Ändern', 'Vergessen'])
      await klick(document.querySelectorAll('.det .sbtn')[1]!)
      await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
      expect(gesetzt).toEqual([{ cwd: getState().session!.cwd, forget: true }])
      expect(text('.det')).toContain('Inzwischen geändert oder vergessen')
      await zeige(zeile(false, 'write_file', { path: 'forge.json', content: '{"verify":"npm test"}' }))
      expect(text('.schritt')).toContain('Nicht angelegtforge.json')
      await klick(document.querySelector('.schritt')!)
      expect(text('.det')).toContain('Forge hat keine Datei geschrieben')
      expect(document.querySelector('.det')!.textContent).not.toMatch(/Übernehmen/)
    } finally { Object.assign(api, echt) }
  })

  const zustaende: [Zustand, (p: { aus: string }) => string | undefined][] = [
    ['gut', (p) => p.aus], ['fehler', () => FEHLER], ['laeuft', () => undefined], ['abgebrochen', () => undefined], ['abgelehnt', () => 'vom Benutzer abgelehnt'], ['wartet', () => undefined]
  ]
  for (const [zustand, aus] of zustaende) {
    it(`${zustand}: lesbarer Inhalt, nie JSON, nie leer`, async () => {
      for (const t of ALL_TOOLS) {
        const p = PROBEN[t.name]
        await zeige(<Schritt key={`${t.name}-${zustand}`} call={{ id: `c-${t.name}`, name: t.name, arguments: p.args }} zustand={zustand} aus={aus(p)} extra={zustand === 'gut' ? p.extra : undefined} laufId="r1" />)
        const zeile = document.querySelector('.schritt')
        // Der Pruefbefehl wird still gemerkt: eine Zeile gibt es erst, wenn etwas daraus wurde
        if (t.name === 'propose_verify' && zustand === 'laeuft') { expect(zeile).toBeNull(); continue }
        expect(zeile, `${t.name}: keine Zeile`).toBeTruthy()
        lesbarGeprueft(zeile!.textContent ?? '', `${t.name} (${zustand}) Zeile`)
        await klick(zeile!)
        const t2 = text('.det')
        lesbarGeprueft(t2, `${t.name} (${zustand})`)
        if (zustand === 'gut') expect(t2 + [...document.querySelectorAll('.det input, .det textarea')].map((x) => (x as HTMLInputElement).value).join(), `${t.name}: Ergebnis fehlt`).toContain(p.soll)
        if (zustand === 'fehler') expect(t2, `${t.name}: Grund fehlt`).toContain('erfundener Grund')
        await klick('.schritt')
        expect(document.querySelector('.det'), `${t.name}: klappt nicht zu`).toBeNull()
      }
    })
  }

  it('unbekanntes Werkzeug faellt auf "Angabe: Wert" zurueck', async () => {
    await zeige(<Schritt call={{ id: 'x', name: 'ganz_neu', arguments: { path: 'a.txt', stufen: [1, 2], tief: { a: { b: true } } } }} zustand="gut" aus='{"ok":true,"liste":["a","b"]}' laufId={null} />)
    await klick('.schritt')
    const t = text('.det')
    lesbarGeprueft(t, 'ganz_neu')
    expect(t).toContain('Datei'); expect(t).toContain('a.txt'); expect(t).toContain('1, 2'); expect(t).toContain('a, b')
  })
})

describe('Ergebnis rechts und Zustand', () => {
  const erg = (name: string, aus: string, ok = true, extra?: StepExtra, args: Record<string, unknown> = {}): string => { const b = beschreibe({ call: { id: '1', name, arguments: { ...PROBEN[name].args, ...args } }, zustand: ok ? 'gut' : 'fehler', aus, extra }); return b.still ? 'still' : b.ergebnis }
  it('Klartext statt Statuswort', () => {
    expect(erg('read_file', PROBEN.read_file.aus)).toBe('2 Zeilen')
    expect(erg('grep', 'Keine Treffer.')).toBe('0 Treffer')
    expect(erg('run_command', 'exit 6 in 300ms\ncurl: (6) Host nicht gefunden', false)).toBe('Fehler 6')
    expect(erg('run_command', 'exit 1 in 900ms\n      Tests  1 failed | 48 passed (49)', false)).toBe('1 rot')
    expect(erg('run_command', 'TIMEOUT nach 60s\n…', false)).toBe('Zeitlimit erreicht')
    expect(erg('edit_file', PROBEN.edit_file.aus)).toBe('+1 −2')
    expect(erg('ask_user', PROBEN.ask_user.aus)).toBe('Celsius')
    expect(erg('mcp', PROBEN.mcp.aus)).toBe('2 Zeilen')
  })
  it('Pruefung: gruen mit Zahl, rot mit Zahl; gruene Schnellpruefung und reine Syntaxpruefung bleiben still', () => {
    expect(erg('verify', PROBEN.verify.aus)).toBe('49 grün')
    expect(erg('verify', 'VERIFY ROT (exit 1)\nexit 1 in 900ms\n      Tests  2 failed | 47 passed (49)', false)).toBe('2 rot')
    expect(erg('verify', 'VERIFY STUFEN GRÜN: tsc\nrest')).toBe('still')
    expect(erg('verify', 'VERIFY NEUTRAL: Kein Prüfbefehl. Syntax ok.')).toBe('still')
    expect(erg('verify', 'VERIFY NEUTRAL: Syntaxfehler in a.ts', false)).toBe('Fehler')
    expect(erg('verify', 'VERIFY ZEITLIMIT (nach 60 s)\nTIMEOUT nach 60s', false)).toBe('Zeitlimit erreicht')
  })
  it('neue Datei heisst "Neu angelegt", ueberschriebene "Geändert"; Syntaxfehler steht rot an der Aenderung', () => {
    const d = (kind: 'created' | 'modified'): StepExtra => ({ diffs: [{ path: 'a.ts', kind, added: 148, removed: 0, lines: [{ k: '+', t: 'x', n: 1 }] }] })
    const b = (kind: 'created' | 'modified', aus = 'geschrieben: a.ts (1 Zeilen)'): ReturnType<typeof beschreibe> => beschreibe({ call: { id: '1', name: 'write_file', arguments: { path: 'a.ts' } }, zustand: 'gut', aus, extra: d(kind) })
    expect([b('created').verb, b('created').ergebnis]).toEqual(['Neu angelegt', '+148'])
    expect(b('modified').verb).toBe('Geändert')
    const rot = b('modified', 'geschrieben: a.ts (1 Zeilen)\n\n[Harness] Syntaxprüfung ROT (tsc):\na.ts(3,1): error TS1005\nBehebe das sofort mit edit_file, bevor du weitermachst.')
    expect([rot.ergebnis, rot.ton]).toEqual(['Syntaxfehler', 'schlecht'])
    expect(JSON.stringify(rot.sichten)).toContain('TS1005'); expect(JSON.stringify(rot.sichten)).not.toContain('Behebe das')
  })
  it('zustandVon: gespeichertes ok gilt; ein Wort wie "nicht verfügbar" im Text macht keinen Fehler', () => {
    const z = (aus: string | undefined, ok?: boolean, aktiv = false): Zustand => zustandVon({ aus, ok, aktiv, wartet: false })
    expect(z('Antwort des Benutzers:\nFrage 1 (X): Warteliste (nicht verfügbar)')).toBe('gut') // frueher rot
    expect(z('alles', false)).toBe('fehler')
    expect(z('vom Benutzer abgelehnt')).toBe('abgelehnt')
    expect(z(undefined, undefined, true)).toBe('laeuft')
    expect(z(undefined)).toBe('abgebrochen')
    expect(STEP_ABORTED).toContain(STEP_ABORTED_TEXT)
    expect(z(`exit null in 10ms\n\n${STEP_ABORTED}`, false)).toBe('abgebrochen')
  })
  it('Zeiten und Antworttext', () => {
    expect([300, 14_000, 134_000, 3_780_000].map(dauer)).toEqual(['0,3 Sek.', '14 Sek.', '2 Min. 14 Sek.', '1 Std. 3 Min.'])
    expect(ohneFertig('## Fertig\n- Geändert: src/a.ts\n- Prüfbefehl: npm test → grün\n- Ergebnis: Läuft.')).toBe('- Geändert: src/a.ts\n\nLäuft.')
  })
  it('letzte Pruefung fuer die Endzeile', () => {
    expect(pruefungVon([{ name: 'verify', aus: 'VERIFY ROT (exit 1)', ok: false }, { name: 'verify', aus: PROBEN.verify.aus, ok: true }])).toEqual({ text: '49 Tests grün', gut: true })
    expect(pruefungVon([{ name: 'verify', aus: 'VERIFY ROT (exit 1)\n      Tests  1 failed | 3 passed (4)', ok: false }])).toEqual({ text: '1 Test rot', gut: false })
    expect(pruefungVon([{ name: 'verify', aus: 'VERIFY NEUTRAL: ok', ok: true }])).toBeNull()
  })
})

describe('echte Ausgaben der Werkzeuge', () => {
  it('Lesen, Suchen, Umriss, Ordner und Befehl werden wie erwartet zerlegt', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'w74-schritte-'))
    try {
      mkdirSync(join(cwd, 'src'))
      writeFileSync(join(cwd, 'src/zeit.ts'), Array.from({ length: 30 }, (_, i) => (i === 9 ? 'export function stunden(): number {' : `// Zeile ${i + 1}`)).join('\n'))
      const ctx = { cwd, commandTimeoutSec: 20, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal } as unknown as ToolContext
      const lauf = async (name: string, args: Record<string, unknown>): Promise<ReturnType<typeof beschreibe>> => { const r = await dispatchTool(name, args, ctx); return beschreibe({ call: { id: '1', name, arguments: args }, zustand: r.ok ? 'gut' : 'fehler', aus: r.output }) }
      const l = await lauf('read_file', { path: 'src/zeit.ts', start_line: 9, end_line: 12 })
      expect(l.sichten[0]).toMatchObject({ art: 'zeilen', von: 9, gesamt: 30 })
      expect(l.ergebnis).toBe('4 Zeilen')
      const g = await lauf('grep', { pattern: 'stunden', context: 1 })
      expect(g.sichten[0]).toMatchObject({ art: 'treffer', dateien: [{ name: 'src/zeit.ts', treffer: [{ nr: 9, umgebung: true }, { nr: 10 }, { nr: 11, umgebung: true }] }] })
      expect(g.ergebnis).toBe('1 Treffer')
      expect((await lauf('outline', { path: 'src/zeit.ts' })).sichten[0]).toMatchObject({ art: 'treffer', dateien: [{ treffer: [{ nr: 10 }] }] })
      expect((await lauf('list_files', {})).ergebnis).toBe('2 Einträge')
      expect((await lauf('run_command', { command: 'exit 3' })).ergebnis).toBe('Fehler 3')
    } finally { rmSync(cwd, { recursive: true, force: true }) }
  })
})

describe('Liste der Schritte', () => {
  const c = (id: string, name: string, args: Record<string, unknown> = {}): { id: string; name: string; arguments: Record<string, unknown> } => ({ id, name, arguments: args })
  const leer = { toolOk: {}, toolMeta: {}, pendingIds: new Set<string>(), laufId: 'r1' }
  it('eine Zeile je Schritt, kein Sammelkasten; der laufende steht in der Gegenwart ohne Ergebnis', async () => {
    await zeige(<Schritte {...leer} aktiv calls={[c('1', 'read_file', { path: 'a.ts' }), c('2', 'run_command', { command: 'npm test' })]} toolOutputs={{ 1: PROBEN.read_file.aus }} notes={{ 1: { reasoning: 'Erst lesen, dann denken.', ms: 6200 } }} />)
    expect([...document.querySelectorAll('.schritt')].map((e) => e.querySelector('.v')!.textContent)).toEqual(['Nachgedacht', 'Gelesen', 'Führt aus'])
    expect(document.body.textContent).not.toMatch(/\d Schritte|Denk-Tokens/)
    expect(text('.schritt.now .r')).toBe('')
    expect(text('.schritt .r')).toBe('6 Sek.')
  })
  it('aufeinanderfolgende Screenshots werden eine Zeile mit allen Bildern, Klick oeffnet gross, Pfeiltasten blaettern, Esc schliesst', async () => {
    const bild = (i: number): { extra: StepExtra } => ({ extra: { images: [{ name: `Bild ${i}`, file: `b${i}.png`, w: 1280, h: i === 5 ? 844 : 800 }] } })
    const ids = ['1', '2', '3', '4', '5']
    await zeige(<Schritte {...leer} aktiv={false} calls={ids.map((i) => c(i, 'browser_check', { url: 'http://localhost:5173', screenshot: true }))} toolOutputs={Object.fromEntries(ids.map((i) => [i, 'BROWSER OK: x']))} toolExtra={Object.fromEntries(ids.map((i) => [i, bild(Number(i))]))} />)
    expect(document.querySelectorAll('.schritt').length).toBe(1)
    expect(text('.schritt .v')).toBe('Screenshots')
    expect(text('.sz')).toBe('1280 × 800, 1280 × 844')
    expect(text('.minis')).toBe('+2')
    expect(document.querySelectorAll('.mini img').length).toBe(3)
    await klick(document.querySelectorAll('.mini')[1])
    expect(document.querySelector('.det')).toBeNull() // Klick auf ein Bild klappt nicht auf
    expect(text('.lc span')).toBe('Bild 2 · 1280 × 800 · 2 von 5')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(text('.lc span')).toContain('Bild 3')
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(document.querySelector('.bildgross')).toBeNull()
    await klick('.schritt')
    expect(document.querySelectorAll('.shot').length).toBe(5)
  })
  it('neu erlaubter Ordner steht als eigene Zeile nach dem Schritt', async () => {
    await zeige(<Schritte {...leer} aktiv={false} calls={[c('1', 'read_file', { path: 'design/farben.css' })]} toolOutputs={{ 1: `${PROBEN.read_file.aus}\n\n[Harness] Neu: ${ordnerNeuigkeiten('', 'design\t/demo/design\tlesen').join(', ')}.` }} />)
    expect([...document.querySelectorAll('.schritt')].map((e) => e.textContent)).toEqual([expect.stringContaining('Gelesen'), 'Ordner dabeidesignnur lesen'])
    await klick('.schritt[data-schritt=ordner]')
    expect(text('.det')).toContain('/demo/design')
  })
  it('laufender Befehl: Live-Ausgabe, "Schritt abbrechen"; "In den Hintergrund" nur, wenn es das gibt', async () => {
    await zeige(<Schritte {...leer} aktiv calls={[c('9', 'run_command', { command: 'npm test' })]} toolOutputs={{}} />)
    await klick('.schritt')
    expect(text('.live-aus')).toContain('$ npm test')
    expect(text('.live-aus')).toContain('Noch keine Ausgabe')
    await act(async () => { liveAusgabeDazu('9', '✓ eins\n'); liveAusgabeDazu('9', '✓ zwei\n') })
    await act(async () => { stromAlles() })
    expect(text('.live-aus')).not.toContain('Noch keine Ausgabe')
    expect(text('.live-aus')).toContain('✓ eins\n✓ zwei')
    const knoepfe = [...document.querySelectorAll('.det .sbtn')]
    const hintergrund = 'moveStepToBackground' in (await import('../src/renderer/src/state/store'))
    expect(knoepfe.map((k) => k.textContent)).toEqual([...(hintergrund ? ['In den Hintergrund'] : []), 'Schritt abbrechen'])
    await klick(knoepfe.at(-1)!)
    expect(calls.abbrechen).toEqual([{ runId: 'r1', callId: '9' }])
  })
})

describe('Gedaechtnis im Chat', () => {
  it('"Gemerkt" ist gleich dort aenderbar: Text, Geltung, Vergessen mit Rueckgaengig', async () => {
    setStateForTests({ memory: [punkt({ id: 'aaaaaaaa', title: 'Alter Satz', body: 'Genauer', project: '/p', uses: 12 })] })
    await zeige(<Schritt call={{ id: 'm', name: 'remember', arguments: { title: 'Alter Satz', body: 'Genauer' } }} zustand="gut" aus="Gemerkt: Alter Satz (aaaaaaaa, Verweise: 0)" laufId="r1" />)
    await klick('.schritt')
    expect(text('.mz')).toContain('12 Mal benutzt')
    await klick('.mk .sbtn')
    const feld = document.querySelector<HTMLInputElement>('.ni2')!
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(feld, 'Neuer Satz'); feld.dispatchEvent(new Event('input', { bubbles: true })) })
    await klick('.mk .sbtn')
    expect(calls.aendern).toEqual([{ id: 'aaaaaaaa', title: 'Neuer Satz', body: 'Genauer' }])
    expect(text('.schritt .o')).toBe('Neuer Satz')
    await klick([...document.querySelectorAll('.mk .sbtn')].find((b) => b.textContent === 'Vergessen')!)
    expect(calls.vergessen).toEqual(['aaaaaaaa'])
    expect(document.querySelector('.schritt')).toBeNull()
    const t = getState().toasts.at(-1)!
    expect(t.action?.label).toBe('Rückgängig')
    await act(async () => { t.action!.run(); await Promise.resolve() })
    expect(getState().memory.map((p) => p.title)).toEqual(['Neuer Satz'])
  })
})

describe('Ende eines Laufs im Chat', () => {
  const chat = async (o: { teile: ChatMessage[]; rec?: Record<string, unknown>; status?: string; patch?: Record<string, unknown> }): Promise<string> => {
    const messages: ChatMessage[] = [{ role: 'user', content: 'Auftrag', createdAt: 100, runId: 'r1' }, ...o.teile]
    setStateForTests({ session: { id: 's1', title: 't', cwd: '/p', messages, stats: null, runRecords: { r1: { status: o.status ?? 'success', endedAt: 1, added: 0, removed: 0, telemetry: { totalMs: 134_000 }, ...o.rec } } } as unknown as Session, ...o.patch })
    await zeige(<ChatView />)
    return document.querySelector('.chat')!.textContent ?? ''
  }
  const pruefen: ChatMessage[] = [{ role: 'assistant', content: '', createdAt: 110, toolCalls: [{ id: 'v', name: 'verify', arguments: {} }] }, { role: 'tool', content: PROBEN.verify.aus, toolCallId: 'v', toolName: 'verify', ok: true, createdAt: 111 }]
  const antwort = (t: string): ChatMessage => ({ role: 'assistant', content: t, createdAt: 120 })

  it('reine Antwort und Smalltalk: nur der Text - kein "Fertig", keine Endzeile, kein Pruefhinweis', async () => {
    const t = await chat({ teile: [antwort('## Fertig\nMoin! Was steht an?')] })
    expect(document.querySelector('.laufende')).toBeNull()
    expect(t).toContain('Moin! Was steht an?')
    expect(t).not.toMatch(/Fertig|verify|Prüfbefehl|prüfen/i)
  })
  it('laeuft ein Schritt, sagt nur seine Zeile, was passiert: kein zweites „Arbeitet …“ darunter', async () => {
    const t = await chat({ teile: [{ ...pruefen[0], runId: 'r1' }], status: 'running', patch: { activeRunId: 'r1', waitSince: null, waitProgress: null } })
    expect(text('.schritt.now .v')).toBe('Prüft')
    expect(t).not.toContain('Arbeitet')
    await chat({ teile: pruefen, status: 'running', patch: { activeRunId: 'r1' } })
    expect(document.querySelector('.chat')!.textContent).toContain('Arbeitet …')
    setStateForTests({ activeRunId: null })
  })
  it('geprueft und geaendert: eine Zeile mit Dauer, Dateien, Zeilen und Tests; Dateien klappen auf', async () => {
    await act(async () => { handleRunEventForTests({ type: 'file_changed', runId: 'r1', path: 'src/zeit.ts', kind: 'modified' }) })
    const t = await chat({ teile: [...pruefen, antwort('## Fertig\nBehoben.')], rec: { added: 39, removed: 13 } })
    expect(document.querySelectorAll('.laufende').length).toBe(1)
    expect(text('.eh').replace(/\s+/g, ' ')).toBe('Fertig in 2 Min. 14 Sek.1 Datei geändert+39 −1349 Tests grünStatistik')
    expect(t).not.toMatch(/\bverify\b/)
    await klick('.eg')
    expect(text('.fl .m')).toBe('src/zeit.ts')
    // Unabhaengig pruefen nur im Menue der Endzeile
    expect(t).not.toContain('Unabhängig prüfen')
    await klick('.ep')
    expect([...document.querySelectorAll('[role=menuitem]')].map((e) => e.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Antwort kopieren'), expect.stringContaining('Unabhängig prüfen'), expect.stringContaining('Alles zurücksetzen')]))
  })
  it('abgebrochen, unvollstaendig und Fehler stehen genauso klar da - auch ohne Aenderung', async () => {
    await chat({ teile: [antwort('Angefangen')], status: 'aborted' })
    expect(text('.eh')).toContain('Abgebrochen nach 2 Min. 14 Sek.')
    await chat({ teile: [antwort('Angefangen')], status: 'incomplete' })
    expect(text('.eh')).toContain('Nicht fertig geworden')
    await chat({ teile: [antwort('Angefangen')], status: 'error' })
    expect(text('.eh')).toContain('Mit Fehler beendet')
  })
  it('neue Nachricht: die Endzeile des vorigen Laufs bleibt darueber stehen, auch solange der neue Auftrag noch keine Nummer hat', async () => {
    const neu: ChatMessage = { role: 'user', content: 'Noch etwas', createdAt: 200 }
    const reihe = (t: string): boolean => t.indexOf('49 Tests grün') < t.indexOf('Noch etwas') && t.includes('49 Tests grün')
    expect(reihe(await chat({ teile: [...pruefen, antwort('Fertig.'), neu] }))).toBe(true)
    expect(reihe(await chat({ teile: [...pruefen, antwort('Fertig.'), neu], patch: { activeRunId: 'r2' } }))).toBe(true)
    expect(document.querySelectorAll('.laufende').length).toBe(1)
  })
  it('"Erinnert" am Anfang und "Gemerkt" nach dem Ende stehen auch nach einem Neustart (aus der gespeicherten Unterhaltung)', async () => {
    const t = await chat({ teile: [...pruefen, antwort('Fertig.')], rec: { applied: [{ id: 'a1', title: 'Kurz antworten' }], appliedTokens: 210, learned: [{ id: 'b1', title: 'Stunden nie mit setHours zählen' }] }, patch: { memory: [punkt({ id: 'a1', title: 'Kurz antworten' }), punkt({ id: 'b1', title: 'Stunden nie mit setHours zählen' })] } })
    expect(t.indexOf('Erinnert')).toBeLessThan(t.indexOf('Geprüft'))
    expect(t.indexOf('Fertig in')).toBeLessThan(t.indexOf('Gemerkt'))
    await klick('.schritt[data-schritt=erinnert]')
    expect(text('.det')).toContain('zusammen 210 Token')
    expect(document.querySelectorAll('.er').length).toBe(1)
  })
})
