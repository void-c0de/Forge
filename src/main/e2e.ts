// End-zu-End-Treiber: nur aktiv mit FORGE_E2E_CONFIG=<json-datei>. Steuert die echte UI ueber
// window.__forgeTest, wartet auf das Ende des Runs und schreibt das Ergebnis als JSON nach stdout.
// Kein GPU-Modell: die Basis-URL zeigt auf den Mock-Server (test/mock-openai-server.mjs).
import { app, type BrowserWindow } from 'electron'
import { readFileSync } from 'node:fs'
import { DEFAULT_SETTINGS } from '../core/types'
import { killAllBackground } from '../core/tools/background'
import { saveSettings } from './settings'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export interface E2eConfig {
  baseUrl: string
  cwd: string
  steps: { userInput: string; mode: 'auto' | 'manual' | 'accept_edits' | 'plan' }[]
  // optional: Screenshots des echten Fensters (PNG) - <dir>/step<N>-running.png, step<N>-done.png, gedaechtnis.png
  screenshotDir?: string
  // optional: Gedaechtnis vorab fuellen (zeigt, ob der Abruf im Systemprompt landet)
  seedMemory?: { title: string; body: string; tags?: string[] }[]
  // optional: wie lange ein einzelner Run hoechstens beobachtet wird (Standard 60 s; Benchmark mit echtem Modell braucht mehr)
  runTimeoutMs?: number
  // optional: Agent-Einstellungen ueberschreiben (z. B. maxToolRounds fuer lange Benchmark-Aufgaben)
  agent?: Partial<typeof DEFAULT_SETTINGS.agent>
  // optional: Modell-Einstellungen ueberschreiben (z. B. maxTokens fuer Denkmodelle)
  model?: Partial<typeof DEFAULT_SETTINGS.model>
  // optional (Linux, Dual-Boot): statt eines Agent-Laufs die Windows-Daten pruefen. 'offer' = Startdialog „Deine Forge-Daten
  // von Windows gefunden“ abwarten und „Ja, gemeinsam nutzen“ klicken; 'list' = Wissenspunkte ueber memory:list lesen.
  // Suchorte kommen aus FORGE_WINDATA_SCAN (erfundener Fake-Mount-Ordner), Einstellungen bleiben unangetastet.
  winData?: 'offer' | 'list'
  // optional (Welle 18c): statt eines Agent-Laufs „Projekt löschen“ in der Seitenleiste mit ECHTEN Mausklicks (sendInputEvent:
  // mousedown, mouseup, click wie von Hand - ein .click() per JavaScript haette den Fehler „Menue schliesst vor dem Klick“ nie
  // gezeigt). phase 'delete' (Standard) = Projekt cwd loeschen, 'list' = nur die Seitenleiste lesen (z. B. nach einem Neustart).
  projectDelete?: { cwd: string; chats: 'delete' | 'move'; phase?: 'delete' | 'list' }
  // optional (Welle 18): statt eines Agent-Laufs eine Oberflaechen-Pruefung ('autoscroll' = Mittelklick-Schnellscrollen)
  // 'offen' (Welle 74): Fenster nur oeffnen und offen lassen - scripts/leistung.mjs bedient es von aussen
  // 'vorschau' (Welle 74) = echte Seite im Seitenfenster, siehe e2e-vorschau.ts
  // 'sprechen' (Welle 96) = echter Durchlauf mit Mikrofon aus einer Tondatei, siehe e2e-sprechen.ts
  probe?: 'autoscroll' | 'offen' | 'vorschau' | 'vorschau-rest' | 'vorschau-server' | 'vorschau-leistung' | 'vorschau-haenger' | 'sprechen'
  /** nur 'sprechen': Dienst auf diesem PC, der die Dateien ausliefert; Dauer der ersten Aufnahme; Fenstergroesse; am Ende loeschen */
  sprechen?: { quelle?: string; sekunden?: number; groesse?: string; loeschen?: boolean; leerlauf?: boolean }
  /** optional: Aussehen (z. B. theme: 'light' fuer Bilder der hellen Oberflaeche) */
  ui?: Partial<typeof DEFAULT_SETTINGS.ui>
  /** nur 'vorschau-server': Befehl des Entwicklungsservers und die Stelle, auf die gezeigt wird */
  server?: { url: string; stelle: string }
}

// Nur aktiv, wenn auch FORGE_E2E_DATA gesetzt ist; sonst wuerden echte Einstellungen in %APPDATA%\Forge ueberschrieben.
export const e2eConfigPath = (): string | undefined =>
  process.env['FORGE_E2E_CONFIG'] && process.env['FORGE_E2E_DATA'] ? process.env['FORGE_E2E_CONFIG'] : undefined

export function applyE2eSettings(): void {
  const p = e2eConfigPath()
  if (!p) return
  const cfg = JSON.parse(readFileSync(p, 'utf8')) as E2eConfig
  if (cfg.winData) return // Fake-Windows-Einstellungen nicht ueberschreiben
  saveSettings({
    ...DEFAULT_SETTINGS,
    model: { ...DEFAULT_SETTINGS.model, ...(cfg.model ?? {}), baseUrl: cfg.baseUrl },
    agent: { ...DEFAULT_SETTINGS.agent, ...(cfg.agent ?? {}) },
    ui: { ...DEFAULT_SETTINGS.ui, ...(cfg.ui ?? {}) }
  })
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function js<T>(win: BrowserWindow, code: string): Promise<T> {
  return (await win.webContents.executeJavaScript(code, true)) as T
}

async function waitFor(win: BrowserWindow, cond: string, timeoutMs: number): Promise<void> {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(win, `!!(${cond})`)) return
    await sleep(50)
  }
  // Smoke-Diagnose: letzte Hinweise der Oberflaeche mitgeben (z. B. Serverfehler), sonst ist ein Timeout nicht zu deuten
  const info = await js<string>(win, "(function(){ try { var s=window.__forgeTest.getState(); return JSON.stringify({ toasts: (s.toasts||[]).slice(-5).map(function(t){return t.text}), runs: (s.runs||[]).slice(-3).map(function(r){return r.status}) }) } catch(e) { return '' } })()").catch(() => '')
  throw new Error('E2E-Timeout: ' + cond + (info ? ' · Zustand: ' + info : ''))
}

function finish(status: number, result: unknown): void {
  process.stdout.write('FORGE_E2E_RESULT ' + JSON.stringify(result) + '\n')
  killAllBackground() // app.exit() ueberspringt „will-quit“: Entwicklungsserver aus der Pruefung sollen nicht weiterlaufen
  app.exit(status)
}

async function shot(win: BrowserWindow, dir: string | undefined, name: string): Promise<void> {
  if (!dir) return
  try {
    mkdirSync(dir, { recursive: true })
    const img = await win.webContents.capturePage()
    writeFileSync(join(dir, name + '.png'), img.toPNG())
  } catch {
    /* Screenshot ist optional */
  }
}

export async function runE2e(win: BrowserWindow): Promise<void> {
  const cfg = JSON.parse(readFileSync(e2eConfigPath()!, 'utf8')) as E2eConfig
  if (cfg.winData) return runWinDataE2e(win, cfg)
  if (cfg.projectDelete) return runProjectDeleteE2e(win, cfg.projectDelete, cfg.screenshotDir)
  if (cfg.probe === 'offen') return
  if (cfg.probe === 'vorschau-rest') return (await import('./e2e-vorschau-rest')).runVorschauRest(win, cfg, finish)
  if (cfg.probe === 'vorschau-leistung') return (await import('./e2e-vorschau-rest')).runVorschauLeistung(win, cfg, finish)
  if (cfg.probe === 'vorschau-server') return (await import('./e2e-vorschau-rest')).runVorschauServer(win, cfg, finish)
  if (cfg.probe === 'vorschau-haenger') return (await import('./e2e-vorschau-haenger')).runVorschauHaenger(win, cfg, finish)
  if (cfg.probe === 'vorschau') return (await import('./e2e-vorschau')).runVorschauProbe(win, cfg, finish)
  if (cfg.probe === 'autoscroll') return (await import('./e2e-autoscroll')).runAutoscrollProbe(win, finish)
  if (cfg.probe === 'sprechen') return (await import('./e2e-sprechen')).runSprechenProbe(win, cfg, finish)
  try {
    if (cfg.seedMemory?.length) {
      const { memoryStore } = await import('./services')
      for (const m of cfg.seedMemory) memoryStore.remember(m)
    }
    await waitFor(win, "window.__forgeTest && document.querySelector('.app')", 15000)
    await js(win, `window.__forgeTest.newSession(${JSON.stringify(cfg.cwd)})`)
    // "Neu" legt nur einen Entwurf an (Ordner gewaehlt, noch keine Sitzung) - die Sitzung entsteht beim ersten Senden.
    await waitFor(win, `window.__forgeTest.getState().draftCwd === ${JSON.stringify(cfg.cwd)}`, 5000)
    const results: unknown[] = []
    for (const step of cfg.steps) {
      await js(win, `(function(){ var t=window.__forgeTest; t.setMode && t.setMode(${JSON.stringify(step.mode)}); return 1 })()`)
      await js(win, `window.__forgeTest.send(${JSON.stringify(step.userInput)})`)
      await waitFor(win, '(function(){ var s=window.__forgeTest.getState(); return s.activeRunId || (s.runs||[]).length })()', 30000)
      let permissionCards = 0
      let shotTaken = false
      const stepNo = cfg.steps.indexOf(step) + 1
      // Lauf beobachten: Berechtigungsfragen (Modus manuell) in der UI erkennen und beantworten.
      const t0 = Date.now()
      while (Date.now() - t0 < (cfg.runTimeoutMs ?? 60000)) {
        const st = await js<{ active: string | null; perms: { runId: string; call: { id: string; name: string } }[]; cards: number }>(
          win,
          `(function(){ var s=window.__forgeTest.getState(); return { active: s.activeRunId, perms: s.permissions, cards: document.querySelectorAll('.karte.freigabe').length } })()`
        )
        if (st.perms.length > 0) {
          permissionCards += st.cards
          const p = st.perms[0]
          await js(win, `window.__forgeTest.replyPermission(${JSON.stringify(p)}, true, false)`)
        }
        if (!st.active) break
        if (!shotTaken && Date.now() - t0 > 900) { shotTaken = true; await shot(win, cfg.screenshotDir, `step${stepNo}-running`) }
        await sleep(60)
      }
      await sleep(400) // Session-Nachladen nach done abwarten
      await shot(win, cfg.screenshotDir, `step${stepNo}-done`)
      const snap = await js<Record<string, unknown>>(
        win,
        `(function(){
          var s=window.__forgeTest.getState();
          var text=function(e,sel){ var n=e.querySelector(sel); return n ? n.textContent : '' };
          var tools=[].slice.call(document.querySelectorAll('.schritt[data-schritt]')).map(function(e){return {kind:e.getAttribute('data-schritt'), text:(text(e,'.v')+' '+text(e,'.o')).trim(), result:text(e,'.r')}});
          return {
            runId: s.activeRunId, messages: s.session.messages.length,
            roles: s.session.messages.map(function(m){return m.role}),
            stats: s.session.stats,
            ctxLabel: (document.querySelector('.stat button:last-of-type')||{getAttribute:function(){return null}}).getAttribute('aria-label'),
            toolCards: tools, doneCard: (document.querySelector('.laufende')||{textContent:null}).textContent,
            chatText: (document.querySelector('.chat-inner')||document.body).innerText,
            runs: s.runs.map(function(r){return {status:r.status, verifyGreen:r.verifyGreen}})
          } })()`
      )
      results.push({ ...snap, permissionCards })
    }
    // Nach dem Neuladen des Fensters: Sitzung von der Platte oeffnen und den sichtbaren Chat-Text lesen (Harness-Block bleibt
    // unsichtbar); dazu der Markdown-Export derselben Sitzung.
    const sessionId = await js<string | null>(win, 'window.__forgeTest.getState().session ? window.__forgeTest.getState().session.id : null')
    let reload: { chatText: string; userContents: string[]; exportMd: string } | null = null
    // Welle 88: Messwerte des letzten Laufs fuer die Ergebniszeile des Benchmarks (nur Zahlen und kurze Kennungen)
    let lauf: Record<string, number | string | undefined> | null = null
    if (sessionId) {
      win.webContents.reload()
      await sleep(500)
      await waitFor(win, "window.__forgeTest && document.querySelector('.app')", 15000)
      await js(win, `window.__forgeTest.openSession(${JSON.stringify(sessionId)}).then(function(){ return 1 })`)
      await waitFor(win, `window.__forgeTest.getState().session && window.__forgeTest.getState().session.id === ${JSON.stringify(sessionId)} && !!document.querySelector('.chat-inner .msg.user')`, 10000)
      await sleep(300)
      const chatText = await js<string>(win, "(document.querySelector('.chat-inner')||document.body).innerText")
      const { getSession } = await import('./sessions')
      const { sessionToMarkdown } = await import('./fork')
      const sess = getSession(sessionId)
      reload = { chatText, userContents: sess.messages.filter((m) => m.role === 'user').map((m) => m.content), exportMd: sessionToMarkdown(sess) }
      const letzter = Object.values(sess.runRecords ?? {}).sort((a, b) => b.endedAt - a.endedAt)[0]
      if (letzter) {
        const t = letzter.telemetry
        lauf = { cacheHitPct: t?.cacheHitPct, cachedTokens: t?.cachedTokens, newTokens: t?.newTokens, rereadTokens: t?.rereadTokens, serverStand: letzter.serverStand, denkstufe: letzter.denkstufe, forgeBuild: letzter.forgeBuild, commit: letzter.commit }
      }
    }
    if (cfg.screenshotDir) {
      await js(win, `(function(){ var b=document.querySelector('.sb-gedaechtnis'); b && b.click(); return 1 })()`)
      await sleep(500)
      await shot(win, cfg.screenshotDir, 'gedaechtnis')
    }
    const memory = (await import('./services')).memoryStore.list().map((p) => ({ title: p.title, tags: p.tags, links: p.links.length, uses: p.uses }))
    finish(0, { ok: true, steps: results, memory, reload, lauf })
  } catch (e) {
    finish(1, { ok: false, error: (e as Error).message })
  }
}

/** Linux (Dual-Boot): Startdialog fuer Windows-Daten bedienen bzw. Wissenspunkte lesen. */
async function runWinDataE2e(win: BrowserWindow, cfg: E2eConfig): Promise<void> {
  try {
    await waitFor(win, "document.querySelector('.app')", 15000)
    if (cfg.winData === 'offer') {
      await waitFor(win, "document.querySelector('.windata-offer .windata-adopt')", 30000)
      const offerText = await js<string>(win, "document.querySelector('.windata-offer').innerText")
      if (cfg.screenshotDir) await sleep(1500) // Einblend-Animation abwarten
      await shot(win, cfg.screenshotDir, 'windata-offer')
      await js(win, "(function(){ document.querySelector('.windata-offer .windata-adopt').click(); return 1 })()")
      await waitFor(win, "document.querySelector('.windata-offer .windata-result')", 30000)
      const resultText = await js<string>(win, "document.querySelector('.windata-offer .windata-result').innerText")
      if (cfg.screenshotDir) await sleep(1500)
      await shot(win, cfg.screenshotDir, 'windata-result')
      finish(0, { ok: true, offerText, resultText })
      return
    }
    const memory = await js<{ title: string; readOnly: boolean }[]>(
      win,
      'window.forge.memory.list().then(function(l){ return l.map(function(p){ return { title: p.title, readOnly: !!p.readOnly } }) })'
    )
    const info = await js<Record<string, unknown>>(win, 'window.forge.dataDir.info()')
    if (cfg.screenshotDir) {
      await js(win, `(function(){ var b=document.querySelector('.sb-gedaechtnis'); b && b.click(); return 1 })()`)
      await sleep(500)
      await shot(win, cfg.screenshotDir, 'windata-gedaechtnis')
    }
    finish(0, { ok: true, memory, info })
  } catch (e) {
    finish(1, { ok: false, error: (e as Error).message })
  }
}

/**
 * Welle 18c: „Projekt löschen“ wie ein Mensch bedienen - Rechtsklick auf den Kopf des Projekts,
 * „Projekt löschen“, im Dialog die Wahl fuer die Chats, bestaetigen. Alles mit echten Maus-Ereignissen (sendInputEvent).
 * Ergebnis: Seitenleiste vorher/nachher, Dialogtext, Hinweise und wie oft sessions:changed an die App ging (Fernzugriff-Senke).
 */
async function runProjectDeleteE2e(win: BrowserWindow, pd: NonNullable<E2eConfig['projectDelete']>, screenshotDir?: string): Promise<void> {
  // JS-Ausdruck fuer den Selektor der Projektgruppe (Pfad per CSS.escape im Renderer)
  const proj = `'.sb-proj[data-proj="' + CSS.escape(${JSON.stringify(pd.cwd)}) + '"]'`
  const sidebar = (): Promise<{ projects: string[]; chats: string[] }> => js(win, `(function(){ return {
    projects: [].slice.call(document.querySelectorAll('.sb-proj[data-proj]')).map(function(e){ return e.getAttribute('data-proj') }),
    chats: [].slice.call(document.querySelectorAll('.sb-proj.lose .sb-item-title')).map(function(e){ return e.textContent }) } })()`)
  /** Mitte eines sichtbaren Elements (selExpr = JS-Ausdruck, der den Selektor liefert) in Fensterkoordinaten. */
  const center = async (selExpr: string): Promise<{ x: number; y: number }> => {
    const p = await js<{ x: number; y: number } | null>(win, `(function(){ var e=document.querySelector(${selExpr}); if(!e) return null;
      var r=e.getBoundingClientRect(); if(!r.width||!r.height) return null; return { x: Math.round(r.left+r.width/2), y: Math.round(r.top+r.height/2) } })()`)
    if (!p) throw new Error('Element nicht sichtbar: ' + selExpr)
    return p
  }
  const move = async (p: { x: number; y: number }): Promise<void> => { win.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y }); await sleep(120) }
  const click = async (selExpr: string, button: 'left' | 'right' = 'left'): Promise<void> => {
    const p = await center(selExpr)
    await move(p)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button, clickCount: 1 })
    await sleep(80)
    win.webContents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button, clickCount: 1 })
    await sleep(250)
  }
  const toasts = (): Promise<string[]> => js<string[]>(win, 'window.__forgeTest.getState().toasts.map(function(t){ return t.text })').catch(() => [])
  try {
    await waitFor(win, "window.__forgeTest && document.querySelector('.app') && document.querySelector('.side')", 15000)
    await sleep(500) // Einblend-Animation der Seitenleiste
    if (pd.phase === 'list') { finish(0, { ok: true, sidebar: await sidebar() }); return }
    await waitFor(win, `!!document.querySelector(${proj})`, 10000)
    const before = await sidebar()
    const { addSink } = await import('./bus')
    const { IPC } = await import('../core/ipc-channels')
    let sessionsChanged = 0
    const off = addSink((ch) => { if (ch === IPC.SESSIONS_CHANGED) sessionsChanged++ })
    win.focus()
    await click(`${proj} + ' .pj'`, 'right')
    await waitFor(win, "!!document.querySelector('.sb-proj-menu')", 5000)
    await shot(win, screenshotDir, 'project-menu')
    await click("'.sb-proj-menu .sb-proj-weg'")
    await waitFor(win, "!!document.querySelector('.pd-dialog')", 5000)
    const dialogText = await js<string>(win, "document.querySelector('.pd-dialog').innerText")
    if (pd.chats === 'delete' && (await js<boolean>(win, "!!document.querySelector('.pd-dialog .pd-opt.danger')"))) await click("'.pd-dialog .pd-opt.danger'")
    await shot(win, screenshotDir, `project-delete-${pd.chats}`)
    const checked = await js<string | null>(win, `(function(){ var r=document.querySelector('.pd-dialog input[name="pd-chats"]:checked'); return r ? r.value : null })()`)
    await click("'.pd-dialog .pd-confirm'")
    await waitFor(win, `!document.querySelector(${proj}) && !document.querySelector('.pd-dialog')`, 10000)
    await sleep(400)
    off()
    finish(0, { ok: true, before, after: await sidebar(), dialogText, checked, toasts: await toasts(), sessionsChanged })
  } catch (e) {
    finish(1, { ok: false, error: (e as Error).message, toasts: await toasts() })
  }
}
