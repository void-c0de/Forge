// Welle 84, der ganze Weg in der GEBAUTEN App: Das Handy (derselbe Code wie in der Android-App) startet einen Auftrag und schreibt mittendrin eine
// Frage mit Wunsch. Der PC zeigt dieselbe Blase, die Antwort und den Stand des Wunsches; nach dem Neuladen des Fensters steht alles in derselben
// Reihenfolge da, nichts doppelt. Mock-Modellserver, eigener Datenordner, alles erfunden. Braucht eine Anzeige (Linux: xvfb-run -a), sonst uebersprungen.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket as NodeWs } from 'ws'
import { ForgeClient, type WsCtor } from '../mobile/src/lib/client'
import { CH, type Session } from '../mobile/src/lib/types'
import { waehle } from '../mobile/src/lib/verbinden'
import { startMockServer, type MockServer } from './mock-server'

const root = join(__dirname, '..')
const an = process.platform !== 'linux' || !!process.env['DISPLAY']
const TOKEN = 'erfundener-token-abcdefghijklmnop', PC = '0123456789abcdef'.repeat(2)
const Ws = NodeWs as unknown as WsCtor
const warte = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const bis = async (f: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> => { for (const t = Date.now(); !(await f());) { if (Date.now() - t > ms) throw new Error('Zeitlimit'); await warte(40) } }
type Ev = { type: string; id?: string; phase?: string; zwischen?: boolean; text?: string; stand?: string; message?: { role: string; content: string; steerId?: string; zwischen?: unknown } }

describe.skipIf(!an)('Antwort zwischendurch: Handy, gebaute App, Mock-Modell', () => {
  let dir = '', cwd = '', sid = '', p: ChildProcess, port = 0, pruefPort = 0, srv: MockServer
  const drin = async <T,>(code: string): Promise<T> => {
    const [z] = (await (await fetch(`http://127.0.0.1:${pruefPort}/json`)).json()) as { webSocketDebuggerUrl: string }[]
    const w = new NodeWs(z!.webSocketDebuggerUrl)
    await new Promise((ok, nein) => { w.once('open', ok); w.once('error', nein) })
    w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(async () => { const E = process.getBuiltinModule('node:module').createRequire('/x.js')('electron'); ${code} })()`, awaitPromise: true, returnByValue: true } }))
    const r = await new Promise<{ result: { result: { value: T }; exceptionDetails?: unknown } }>((ok) => w.on('message', (b) => { const m = JSON.parse(String(b)); if (m.id === 1) ok(m) }))
    w.close()
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500))
    return r.result.result.value
  }
  /** Im Fenster von Forge nachsehen oder klicken. */
  const fenster = <T,>(js: string): Promise<T> => drin<T>(`return await E.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(`(() => { ${js} })()`)})`)
  const bild = async (name: string): Promise<void> => { await warte(250); const o = process.env['FORGE_E2E_SHOTS']; if (o) await drin(`const b = await E.BrowserWindow.getAllWindows()[0].webContents.capturePage(); process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(join(o, name + '.png'))}, b.toPNG()); return 1`) }
  const handy = (): ForgeClient => new ForgeClient({ device: 'Testhandy', deviceId: 'geraet-1', WebSocketImpl: Ws, backoffMinMs: 50, backoffMaxMs: 300, waehlen: (signal) => waehle({ wege: [{ host: '127.0.0.1', port }], daten: { token: TOKEN, pcId: PC, device: 'Testhandy', deviceId: 'geraet-1', Ws, fristMs: 2000 }, signal }) })
  beforeAll(async () => {
    if (!existsSync(join(root, 'out/main/haupt.js'))) execSync('npm run build', { cwd: root, stdio: process.env['FORGE_E2E_LAUT'] ? 'inherit' : 'ignore' })
    dir = mkdtempSync(join(tmpdir(), 'forge-w84-weg-'))
    cwd = join(dir, 'laden')
    mkdirSync(cwd); mkdirSync(join(dir, 'Forge'))
    writeFileSync(join(cwd, 'a.txt'), 'eins\n')
    srv = await startMockServer([])
    const frei = (): Promise<number> => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const n = (s.address() as AddressInfo).port; s.close(() => ok(n)) }) })
    port = await frei(); pruefPort = await frei()
    writeFileSync(join(dir, 'Forge', 'projects.json'), JSON.stringify([cwd]))
    writeFileSync(join(dir, 'Forge', 'settings.json'), JSON.stringify({ model: { baseUrl: srv.url }, agent: { criticReview: false, reproFirst: false, reflection: false, prewarm: false }, remote: { enabled: true, port, token: TOKEN, pcId: PC, lanOnly: true } }))
    const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: dir, APPDATA: dir, HOME: dir }
    for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete env[k]
    p = spawn(createRequire(import.meta.url)('electron') as unknown as string, [`--inspect=127.0.0.1:${pruefPort}`, join(root, 'out/main/index.js'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { cwd: dir, env, stdio: process.env['FORGE_E2E_LAUT'] ? 'inherit' : 'ignore' })
  }, 180_000)
  afterAll(async () => { await srv?.close(); if (p.exitCode !== null || p.signalCode) { rmSync(dir, { recursive: true, force: true }); return } const zu = new Promise((r) => p.once('exit', r)); p.kill('SIGTERM'); await Promise.race([zu, warte(8_000).then(() => p.kill('SIGKILL'))]); rmSync(dir, { recursive: true, force: true }) }, 30_000)

  /** Was im Chat am PC steht, von oben nach unten: Blasen, Antworten, Wunschzeilen. */
  const chat = (): Promise<string[]> => fenster<string[]>(`return [...document.querySelectorAll('.msg, .wunsch')].map((e) => (e.classList.contains('wunsch') ? 'wunsch ' + e.dataset.wunsch : [...e.classList].join('.')) + ' | ' + (e.querySelector('.liest') ? '[' + e.querySelector('.liest').innerText + '] ' : '') + e.innerText.replace(/\\s+/g, ' ').slice(0, 70))`)
  const oeffne = async (id: string): Promise<void> => { await bis(() => fenster<boolean>(`const e = document.querySelector('.sb-item[data-id="${id}"]'); if (!e) return false; if (!e.classList.contains('active')) e.click(); return e.classList.contains('active')`), 20_000) }
  const taste = (keyCode: string, modifiers: string[] = []): Promise<unknown> => drin(`const c = E.BrowserWindow.getAllWindows()[0].webContents; c.focus(); for (const type of ['keyDown', 'keyUp']) c.sendInputEvent({ type, keyCode: ${JSON.stringify(keyCode)}, modifiers: ${JSON.stringify(modifiers)} }); return 1`)
  const tippe = (t: string): Promise<unknown> => drin(`await E.BrowserWindow.getAllWindows()[0].webContents.insertText(${JSON.stringify(t)}); return 1`)

  const laedtNeu = async (): Promise<void> => { await drin('E.BrowserWindow.getAllWindows()[0].webContents.reload(); return 1'); await warte(1500) }
  /** Nur was bleibt: Art der Zeile und ihr Anfang (ohne Uhrzeiten und die Zeile „arbeitet“). */
  const fest = (l: string[]): string[] => l.filter((z) => !z.includes('working')).map((z) => z.slice(0, 48))
  const blasen = async (): Promise<string[]> => (await chat()).filter((z) => z.startsWith('msg.user.wartet'))
  const FRAGE = 'Wie weit bist du? Leg bitte auch b.txt an.'

  it('Frage mit Wunsch vom Handy: am PC dieselbe Blase, ändern mit der Tastatur, zurückziehen, Antwort, „Erledigt“; neu geladen steht alles gleich da', async () => {
    const c = handy()
    c.connect()
    await bis(() => c.state === 'connected', 45_000)
    const evs: Ev[] = []
    c.on(CH.RUN_EVENT, (e) => evs.push(e as Ev))
    const s = await c.call<Session>(CH.SESSION_CREATE, { cwd, mode: 'auto' })
    sid = s.id
    await oeffne(s.id)
    srv.push(
      { reasoning: 'Erst lesen.', toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      // das Modell liest 14 Sekunden lang (kein Zeichen): so lange wartet die Nachricht und laesst sich ändern
      { delayMs: 14_000, content: 'Ich sehe mir die Datei jetzt ganz in Ruhe an und überlege, was als Nächstes kommt. '.repeat(30), chunkDelayMs: 60 },
      { content: 'Ich bin noch beim Lesen.\nKommt dazu: b.txt anlegen', toolCalls: [{ name: 'write_file', arguments: { path: 'b.txt', content: 'zwei\n' } }] },
      { content: '## Fertig\n- Geändert: b.txt\n- Ergebnis: Beides steht.\nErledigt: b.txt anlegen' },
      { content: '<titel>Dateien ansehen</titel>' }
    )
    const { runId } = await c.call<{ runId: string }>(CH.RUN_START, { sessionId: s.id, sendeId: 'sende-1', userInput: 'Sieh dir a.txt an.', mode: 'auto', model: '' })
    await bis(() => srv.requests.length >= 2)
    const a = await c.call<{ ok: boolean; id?: string }>(CH.RUN_STEER, { runId, text: 'Wie weit bist du?' })
    expect(a.ok).toBe(true)
    // am PC: eine Blase am Ende des Chats, unter den Schritten, mit Angabe; nichts ueber dem Eingabefeld
    await bis(async () => (await blasen()).length === 1)
    const wartend = await chat()
    expect(fest(wartend).map((z) => z.split(' | ')[0])).toEqual(['msg.user', 'msg.assistant', 'msg.user.wartet'])
    expect(wartend[2]).toContain('[Forge antwortet nach diesem Schritt] Wie weit bist du?')
    expect(await fenster<number>(`return document.querySelectorAll('.steer-item, .queue-item').length`)).toBe(0)
    await bild('1-wartet')
    // Fenster neu geladen, waehrend sie wartet: steht wieder an derselben Stelle
    await laedtNeu(); await oeffne(s.id)
    await bis(async () => (await blasen()).length === 1)
    expect(fest(await chat())).toEqual(fest(wartend))
    // Ändern mit der Tastatur: Feld hat den Fokus, Enter speichert, weiter geht es im Eingabefeld
    await fenster(`[...document.querySelectorAll('[data-wartet="${a.id}"] button')].find((b) => b.innerText === 'Bearbeiten').click()`)
    await bis(() => fenster<boolean>(`return document.activeElement.tagName === 'TEXTAREA' && !!document.activeElement.closest('[data-wartet="${a.id}"]')`))
    await taste('a', ['control']); await tippe(FRAGE); await taste('Enter')
    await bis(async () => (await blasen())[0]!.includes(FRAGE))
    expect(await fenster<boolean>(`return !!document.activeElement.closest('.composer')`)).toBe(true)
    await bis(() => evs.some((e) => e.type === 'steer' && e.id === a.id && e.text === FRAGE)) // das Handy erfaehrt den neuen Text
    // zweite Nachricht vom Handy: darunter, die Angabe nur an der letzten; vom Handy zurueckgezogen ist sie auch am PC weg
    const b = await c.call<{ ok: boolean; id?: string }>(CH.RUN_STEER, { runId, text: 'Und c.txt.' })
    await bis(async () => (await blasen()).length === 2)
    const zwei = await blasen()
    expect(zwei[0]).not.toContain('[')
    expect(zwei[1]).toContain('[Forge antwortet nach diesem Schritt] Und c.txt.')
    await bild('2-zwei')
    expect(await c.call(CH.RUN_STEER_CANCEL, { runId, id: b.id })).toMatchObject({ ok: true })
    await bis(async () => (await blasen()).length === 1)
    // Springt die Blase, wenn Forge sie liest? Jedes Bild mitschreiben, bis der Auftrag fertig ist
    await fenster(`window.__spur = []; const f = () => { const w = document.querySelector('.msg.user.wartet'), u = [...document.querySelectorAll('.msg.user')].filter((e) => e.innerText.includes(${JSON.stringify(FRAGE)})); window.__spur.push({ wartet: !!w, zahl: u.length, oben: Math.round(u[0]?.getBoundingClientRect().top ?? -1), live: !!document.querySelector('.msg.assistant.live') }); requestAnimationFrame(f) }; f()`)
    await bis(() => evs.some((e) => e.type === 'done'), 40_000)
    await bis(async () => !(await chat()).some((z) => z.includes('working')))
    const spur = await fenster<{ wartet: boolean; zahl: number; oben: number; live: boolean }[]>('return window.__spur')
    expect(spur.every((x) => x.zahl === 1)).toBe(true) // nie doppelt, nie weg
    const letzteWartend = spur.filter((x) => x.wartet).at(-1)!, ersteGelesen = spur.find((x) => !x.wartet)!
    // Beim Lesen bleibt sie stehen. Nur was das Modell bis dahin schrieb („Ich sehe“, darunter „Unterbrochen“), steht ab dann ueber ihr - im selben Bild oder eines davor
    const ruck = ersteGelesen.oben - letzteWartend.oben
    expect(ruck === 0 || (ruck > 30 && ruck < 60 && !letzteWartend.live)).toBe(true)
    // das Handy: erst die Nachricht, dann „gelesen“; die zurueckgezogene kommt nie an
    const nachricht = evs.findIndex((e) => e.message?.steerId === a.id), gelesen = evs.findIndex((e) => e.type === 'steer' && e.id === a.id && (e as { state?: string }).state === 'injected')
    expect(nachricht).toBeGreaterThan(-1)
    expect(gelesen).toBeGreaterThan(nachricht)
    expect(evs.filter((e) => e.message?.role === 'user').map((e) => e.message!.content.split('\n')[0])).toEqual(['Sieh dir a.txt an.', FRAGE])
    expect(evs.filter((e) => e.type === 'wunsch').map((e) => [e.text, e.stand])).toEqual([['b.txt anlegen', 'erledigt']])
    expect(readFileSync(join(cwd, 'b.txt'), 'utf8')).toBe('zwei\n')
    // der Server: was er schon gelesen hat, steht in der naechsten Anfrage Zeichen fuer Zeichen wieder am Anfang
    expect(srv.requests).toHaveLength(5)
    const vor = srv.requests[1]!.body.messages!, nach = srv.requests[2]!.body.messages!
    expect(JSON.stringify(nach.slice(0, vor.length))).toBe(JSON.stringify(vor))
    expect(nach.filter((m) => String(m['content']).startsWith(FRAGE))).toHaveLength(1)
    expect(JSON.stringify(nach)).not.toContain('Und c.txt.')
    // am PC: Frage, Antwort, Wunsch mit Haken, Abschluss - in dieser Reihenfolge, jede Zeile einmal
    const ende = await chat()
    expect(fest(ende).map((z) => z.split(' | ')[0])).toEqual(['msg.user', 'msg.assistant', 'msg.assistant', 'msg.user', 'msg.assistant', 'wunsch erledigt', 'msg.assistant'])
    expect(ende[3]).toContain(FRAGE)
    expect(ende[4]).toContain('Ich bin noch beim Lesen.')
    expect(ende[5]).toContain('Erledigt: b.txt anlegen')
    expect(ende.join('\n')).not.toContain('Kommt dazu')
    await bild('3-ende')
    await laedtNeu(); await oeffne(s.id)
    await bis(async () => (await chat()).length >= ende.length)
    expect(fest(await chat())).toEqual(fest(ende))
    // das Handy laedt den Chat neu: dieselbe Reihenfolge
    const neu = await c.call<Session>(CH.SESSION_GET, s.id)
    expect(neu.messages.filter((m) => m.role === 'user' && !m.content.startsWith('[Harness]')).map((m) => m.content.split('\n')[0])).toEqual(['Sieh dir a.txt an.', FRAGE])
    c.close()
  }, 120_000)

  it('am PC mit der Tastatur: Frage (Enter), dazu eine eingereihte Nachricht (Alt Enter) mit „Jetzt senden“ - beide einmal, in der Reihenfolge, kein zweiter Auftrag', async () => {
    const vorher = srv.requests.length
    srv.push(
      { toolCalls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] },
      { delayMs: 9_000, content: 'Ich sehe mir die Datei jetzt ganz in Ruhe an und überlege, was als Nächstes kommt. '.repeat(30), chunkDelayMs: 60 },
      { content: 'Noch einen Moment.\nKommt dazu: c.txt anlegen', toolCalls: [{ name: 'write_file', arguments: { path: 'c.txt', content: 'drei\n' } }] },
      { content: '## Fertig\n- Geändert: c.txt\n- Ergebnis: Steht.\nErledigt: c.txt anlegen' }
    )
    await fenster(`document.querySelector('.composer textarea').focus()`)
    await tippe('Sieh dir a.txt noch einmal an.'); await taste('Enter')
    await bis(() => srv.requests.length >= vorher + 2)
    await tippe('Dauert es noch?'); await taste('Enter')
    await bis(async () => (await blasen()).length === 1)
    await tippe('Leg auch c.txt an.'); await taste('Enter', ['alt'])
    await bis(() => fenster<boolean>(`return document.querySelectorAll('.queue-item').length === 1`))
    expect(await blasen()).toHaveLength(1) // eingereiht ist keine Blase: sie steht ueber dem Eingabefeld
    expect(await fenster<string>(`return document.querySelector('.composer textarea').value`)).toBe('')
    await bild('4-eingereiht')
    await fenster(`document.querySelector('.queue-item [aria-label="Jetzt senden"]').click()`)
    await bis(() => srv.remaining() === 0, 30_000)
    await bis(async () => !(await chat()).some((z) => z.includes('working') || z.includes('wartet')), 20_000)
    await warte(1500) // kaeme noch ein Auftrag mit der eingereihten Nachricht, waere er jetzt da
    // beide stehen einmal im Verlauf des Modells, zusammen, die Frage zuerst (danach fragt Forge nur noch den Lernspeicher)
    const zuletzt = srv.requests.at(-1)!.body.messages!.filter((m) => m['role'] === 'user').map((m) => String(m['content']).split('\n')[0])
    expect(zuletzt.filter((t) => !t.startsWith('[Harness]')).slice(-3)).toEqual(['Sieh dir a.txt noch einmal an.', 'Dauert es noch?', 'Leg auch c.txt an.'])
    expect(await fenster<number>(`return document.querySelectorAll('.queue-item, .steer-item').length`)).toBe(0)
    const ende = await chat()
    expect(fest(ende).slice(7).map((z) => z.split(' | ')[0])).toEqual(['msg.user', 'msg.assistant', 'msg.user', 'msg.user', 'msg.assistant', 'wunsch erledigt', 'msg.assistant'])
    expect(ende[9]).toContain('Dauert es noch?')
    expect(ende[10]).toContain('Leg auch c.txt an.')
    expect(readFileSync(join(cwd, 'c.txt'), 'utf8')).toBe('drei\n')
    await bild('5-ende')
    await laedtNeu()
    await bis(async () => (await chat()).length >= ende.length)
    expect(fest(await chat())).toEqual(fest(ende))
  }, 90_000)

  it('Nachricht vom Handy, während Forge die Schlussantwort schreibt: nichts wird zerschnitten, sie steht einmal da und wird beantwortet', async () => {
    const c = handy()
    c.connect()
    await bis(() => c.state === 'connected', 20_000)
    const evs: Ev[] = []
    c.on(CH.RUN_EVENT, (e) => evs.push(e as Ev))
    const vorher = srv.requests.length, davor = (await chat()).length
    const SCHLUSS = '## Fertig\n- Ergebnis: ' + 'In a.txt steht eins, sonst nichts. '.repeat(40)
    srv.push({ content: SCHLUSS, chunkDelayMs: 50 }, { content: 'c.txt gibt es schon, darin steht drei.' }, { content: '## Fertig\n- Ergebnis: Nichts weiter.' })
    const { runId } = await c.call<{ runId: string }>(CH.RUN_START, { sessionId: sid, sendeId: 'sende-3', userInput: 'Was steht in a.txt?', mode: 'auto', model: '' })
    await bis(() => srv.requests.length > vorher)
    await warte(600)
    const a = await c.call<{ ok: boolean; id?: string }>(CH.RUN_STEER, { runId, text: 'Und was ist mit c.txt?' })
    expect(a.ok).toBe(true)
    await bis(async () => (await blasen()).length === 1)
    await bild('6-schluss-wartet')
    await bis(() => evs.some((e) => e.message?.role === 'assistant' && e.message.content.includes('c.txt gibt es schon')), 30_000)
    await bis(async () => !(await chat()).some((z) => z.includes('working') || z.includes('wartet')), 20_000)
    await warte(1500)
    const ende = await chat()
    // am PC: Schlussantwort ganz, darunter die Frage, darunter die Antwort darauf - nichts doppelt, nichts „Unterbrochen“
    expect(fest(ende).slice(davor).map((z) => z.split(' | ')[0])).toEqual(['msg.user', 'msg.assistant', 'msg.user', 'msg.assistant'])
    expect(ende[davor + 2]).toContain('Und was ist mit c.txt?')
    expect(ende[davor + 3]).toContain('c.txt gibt es schon')
    expect(ende.slice(davor).join('\n')).not.toContain('Unterbrochen')
    const texte = evs.filter((e) => e.message?.role === 'assistant').map((e) => e.message!.content.replace(/\s+/g, ' ').trim())
    expect(texte[0]).toBe(SCHLUSS.replace(/\s+/g, ' ').trim()) // bis zum letzten Wort
    const nachricht = evs.findIndex((e) => e.message?.steerId === a.id), gelesen = evs.findIndex((e) => e.type === 'steer' && e.id === a.id && (e as { state?: string }).state === 'injected')
    expect(nachricht).toBeGreaterThan(evs.findIndex((e) => e.message?.role === 'assistant'))
    expect(gelesen).toBeGreaterThan(nachricht)
    expect(evs.filter((e) => e.message?.steerId).length).toBe(1)
    expect(evs.filter((e) => e.type === 'done')).toHaveLength(1) // ein Auftrag, kein zweiter
    await bild('7-schluss-ende')
    await laedtNeu(); await oeffne(sid)
    await bis(async () => (await chat()).length >= ende.length)
    expect(fest(await chat())).toEqual(fest(ende))
    c.close()
  }, 90_000)
})
