// Echter Electron-Start (Main + Preload + Renderer) gegen den Mock-Server, ohne GPU.
// Ablauf: Mock-Modell liest, editiert falsch, verify rot, bessert nach, verify gruen, Abschluss.
// Danach Modus "manuell": Berechtigungskarte erscheint in der UI und wird beantwortet.
import { describe, it, expect } from 'vitest'
import { spawn, execSync } from 'node:child_process'
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { startMockServer } from './mock-server'
import { hashLines } from '@core/index'

const require = createRequire(import.meta.url)
const electronBin = require('electron') as string
const root = resolve(import.meta.dirname, '..')

interface StepSnap {
  messages: number
  roles: string[]
  stats: { contextWindow: number; usedTokens: number; lastPromptTokens: number } | null
  ctxLabel: string
  toolCards: { kind: string; text: string; result: string }[]
  doneCard: string | null
  runs: { status: string; verifyGreen: boolean }[]
  permissionCards: number
  chatText: string
}

describe('E2E Electron', () => {
  it('kompletter Run in der echten App: edit -> verify rot -> fix -> verify gruen -> Fertig; manual-Modus fragt', async () => {
    if (!existsSync(join(root, 'out/main/index.js'))) execSync('npm run build', { cwd: root, stdio: 'ignore' })

    const cwd = await mkdtemp(join(tmpdir(), 'forge-e2e-app-'))
    const data = await mkdtemp(join(tmpdir(), 'forge-e2e-data-'))
    await mkdir(join(data, 'Forge'), { recursive: true })
    await writeFile(join(cwd, 'check.js'), 'const s=require("fs").readFileSync("add.js","utf8");if(!s.includes("return a + b")){console.error("error: add falsch");process.exit(1)}console.log("1 passed")')
    await writeFile(join(cwd, 'forge.json'), JSON.stringify({ verify: 'node check.js' }))
    await writeFile(join(cwd, 'add.js'), 'function add(a, b) {\n  return a - b\n}\nmodule.exports = add\n')

    const srv = await startMockServer([
      // Schritt 1 (auto)
      { reasoning: 'Erst lesen.', toolCalls: [{ name: 'read_file', arguments: { path: 'add.js' } }] },
      { toolCalls: [{ name: 'edit_file', arguments: { path: 'add.js', start_line: 2, end_line: 2, expected_hash: hashLines(['  return a - b']), new_content: '  return a * b' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: 'verify ist rot, ich korrigiere.', toolCalls: [{ name: 'edit_file', arguments: { path: 'add.js', start_line: 2, end_line: 2, expected_hash: hashLines(['  return a * b']), new_content: '  return a + b' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }], usage: { prompt_tokens: 2500, completion_tokens: 40 } },
      { content: '## Fertig\n- Geändert: add.js\n- Prüfbefehl: node check.js → grün\n- Ergebnis: add addiert jetzt.', usage: { prompt_tokens: 3000, completion_tokens: 30 } },
      // Welle 74: die Antworten oben trugen kein <titel> - gleich nach dem Laufende die versteckte Titel-Nachfrage, vor dem Lernen
      { content: '<titel>add() korrigieren</titel>' },
      // Lernspeicher: nach rot -> fix -> gruen fragt der Kern das Modell nach einer Regel (Zusatzaufruf ohne Tools) - seit der
      // KV-Cache-Arbeit erst NACH der Abschlussantwort, damit der Zwischenaufruf den Cache-Platz nicht mitten im Lauf belegt
      { content: 'Beim Addieren a + b statt a - b verwenden; Operator vor dem Abschluss mit dem Test prüfen.' },
      // Schritt 2 (manual): write_file braucht Erlaubnis
      { toolCalls: [{ name: 'write_file', arguments: { path: 'notiz.txt', content: 'hallo' } }] },
      { toolCalls: [{ name: 'verify', arguments: {} }] },
      { content: '## Fertig\n- Geändert: notiz.txt\n- Prüfbefehl: node check.js → grün\n- Ergebnis: Notiz angelegt.' }
    ])
    const cfgPath = join(data, 'e2e.json')
    await writeFile(cfgPath, JSON.stringify({
      baseUrl: srv.url, cwd,
      // optional Bildschirmfotos des echten Fensters (z. B. Titelleiste unter Linux pruefen): FORGE_E2E_SHOTS=<ordner>
      ...(process.env['FORGE_E2E_SHOTS'] ? { screenshotDir: process.env['FORGE_E2E_SHOTS'] } : {}),
      // Das Skript oben ist der klassische Fix-Loop (genau eine Nutzer-Nachricht im Verlauf). Welle 12 (Kritiker-Runde, erst
      // reproduzieren, Reflexion nach rot) haengt Harness-Nachrichten/Modell-Antworten an und hat eigene Tests (quality-gate,
      // thinking-notes) -> hier fest aus. Denkaufwand und Notizblock laufen mit Standard (an).
      agent: { criticReview: false, reproFirst: false, reflection: false, prewarm: false },
      steps: [
        { userInput: 'add() subtrahiert statt zu addieren. Bitte beheben.', mode: 'auto' },
        { userInput: 'Lege notiz.txt an.', mode: 'manual' }
      ]
    }))

    const env: NodeJS.ProcessEnv = { ...process.env, FORGE_E2E_CONFIG: cfgPath, FORGE_E2E_DATA: data }
    delete env['ELECTRON_RUN_AS_NODE']
    // Linux-Container als root: Chromium verweigert ohne --no-sandbox den Start (betrifft Windows nicht).
    const extra = process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : []
    // Optional FORGE_E2E_BIN=<gebautes Programm> (z. B. dist/linux-unpacked/forge oder das AppImage mit
    // APPIMAGE_EXTRACT_AND_RUN=1): derselbe Ablauf gegen das fertige Paket statt gegen out/.
    const packaged = process.env['FORGE_E2E_BIN']
    const child = packaged
      ? spawn(packaged, extra, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(electronBin, [join(root, 'out/main/index.js'), ...extra], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => (out += String(d)))
    child.stderr.on('data', (d) => (err += String(d)))
    const code = await new Promise<number | null>((res) => {
      child.on('exit', (c) => res(c))
      child.on('error', (e) => { err += String(e); res(-1) }) // Programm fehlt (z. B. falscher FORGE_E2E_BIN) -> kein Haenger
    })
    await srv.close()

    const line = out.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
    expect(line, 'stdout:\n' + out + '\nstderr:\n' + err).toBeDefined()
    const result = JSON.parse(line!.slice('FORGE_E2E_RESULT '.length)) as { ok: boolean; error?: string; steps: StepSnap[]; memory: { title: string; tags: string[] }[]; reload: { chatText: string; userContents: string[]; exportMd: string } | null }
    expect(result.ok, result.error ?? '').toBe(true)
    expect(code).toBe(0)

    // Lernspeicher: Zusatzaufruf (nicht gestreamt, ohne Tools) hat den Regel-Turn bekommen; Punkt liegt im Gedaechtnis
    const learnReq = srv.requests.find((r) => r.body.stream === false)
    expect(learnReq?.turn?.content).toContain('Beim Addieren')
    // Lernaufruf setzt die Unterhaltung fort (KV-Cache): gleiche Tool-Liste, tool_choice auto, weil die Engine der Attrappe unbekannt ist (Welle 73)
    expect(learnReq?.body.tool_choice).toBe('auto')
    expect(result.memory.map((m) => m.title)).toContain('Beim Addieren a + b statt a - b verwenden; Operator vor dem Abschluss mit dem Test prüfen')
    expect(result.memory[0]?.tags).toEqual(expect.arrayContaining(['javascript', 'compiler']))
    const [a, b] = result.steps
    // Eine Zeile je Schritt mit Verb und Ziel, Prüfung rot und grün, eine Abschlusszeile
    const schritte = a.toolCards.filter((t) => ['read_file', 'edit_file', 'verify'].includes(t.kind))
    expect(schritte.map((t) => t.text)).toEqual(['Gelesen add.js', 'Geändert add.js', expect.stringMatching(/^Geprüft/), 'Geändert add.js', expect.stringMatching(/^Geprüft/)])
    expect(schritte[2].result).not.toBe(schritte[4].result)
    expect(a.doneCard).toContain('1 Datei geändert')
    expect(JSON.stringify([a.toolCards.map((t) => t.text + t.result), a.doneCard])).not.toMatch(/verify/i)
    expect(a.runs[0]).toEqual({ status: 'success', verifyGreen: true })
    // Kontextanzeige aktualisiert (aus /props: 98304, usage vom Mock)
    expect(a.stats?.contextWindow).toBe(98304)
    expect(a.stats?.lastPromptTokens).toBe(3000)
    expect(a.ctxLabel).toMatch(/^Kontext .* von 98,3 Tsd\. \(\d+ %\)$/)
    // Zurueckweisung ohne verify ist hier nicht noetig (Modell rief verify selbst); Harness-Nachricht darf nicht vorkommen
    // (Welle 74: die zweite Nutzer-Rolle ist die versteckte Titel-Nachfrage)
    expect(a.roles.filter((r) => r === 'user')).toHaveLength(2)
    expect(await readFile(join(cwd, 'add.js'), 'utf8')).toContain('return a + b')
    // Modus manuell: Berechtigungskarte war sichtbar, Erlaubnis erteilt, Datei geschrieben
    expect(b.permissionCards).toBeGreaterThanOrEqual(1)
    expect(await readFile(join(cwd, 'notiz.txt'), 'utf8')).toBe('hallo')
    expect(b.toolCards.filter((t) => ['write_file', 'verify'].includes(t.kind)).map((t) => t.kind).slice(-2)).toEqual(['write_file', 'verify'])
    expect(b.runs.some((r) => r.status === 'success' && r.verifyGreen)).toBe(true)
    // Persistenz: Sitzung liegt im Test-Datenordner, Einstellungen zeigen auf den Mock
    const settings = JSON.parse(await readFile(join(data, 'Forge', 'settings.json'), 'utf8')) as { model: { baseUrl: string } }
    expect(settings.model.baseUrl).toBe(srv.url)
    expect(srv.remaining()).toBe(0)
    // Unsichtbare Harness-Hinweise: "beheben" loest eine Absicht aus -> das MODELL bekommt den Block an der Nutzer-Nachricht ...
    const firstUser = (srv.requests[0].body.messages as { role: string; content: string }[]).find((m) => m.role === 'user')
    expect(firstUser?.content).toMatch(/^add\(\) subtrahiert statt zu addieren\. Bitte beheben\.\n\n\[Harness\] Erkannte Stichwörter: /)
    // ... gespeichert wird er Byte fuer Byte gleich (KV-Cache) ...
    expect(result.reload?.userContents[0]).toBe(firstUser?.content)
    // ... aber im Chat (direkt, nach dem Neuladen) und im Markdown-Export steht er nicht.
    for (const t of [a.chatText, b.chatText, result.reload?.chatText ?? '', result.reload?.exportMd ?? '']) {
      expect(t).not.toContain('[Harness]')
      expect(t).not.toContain('Erkannte Stichwörter')
    }
    expect(result.reload?.chatText).toContain('Bitte beheben.')
    expect(result.reload?.exportMd).toContain('Bitte beheben.')
    // Titel vom Modell; von der Nachfrage ist nirgends etwas zu sehen
    expect(result.reload?.exportMd).toContain('# add() korrigieren')
    for (const t of [result.reload?.chatText, result.reload?.exportMd]) expect(t).not.toMatch(/Gib diesem Chat|<titel>/)
  }, 120000)
})
