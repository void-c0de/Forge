// Welle 74: Was kostet die Ausgabe? Misst die Oberflaeche beim Schreiben, Tippen und Nichtstun - mit erfundenen Daten.
//
//   npm run leistung                                  Oberflaeche im Browser mit Mock-API
//   npm run leistung -- --echt                        zusaetzlich die gebaute App (vorher npm run build; unter Linux mit xvfb-run)
//   npm run leistung -- --nur=text-100,ruhe           nur einzelne Messungen
//   npm run leistung -- --baum=/pfad/zu/altem/Forge   dieselbe Messung mit einem anderen Quellbaum (vorher/nachher)
//   npm run leistung -- --json=werte.json             Werte zusaetzlich als Datei
//
// Kein Modell-Server: im Browser speist die Seite selbst Ereignisse ein, in der App antwortet ein kleiner Server auf 127.0.0.1.
// Braucht Playwright mit Chromium (wie scripts/ui-shots.mjs), bewusst keine Abhaengigkeit des Projekts.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as httpServer } from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const root = resolve(opt('baum') ?? join(import.meta.dirname, '..'))
const only = opt('nur')?.split(',')
const SEK = Number(opt('sekunden') ?? 6)
const NACHRICHTEN = Number(opt('nachrichten') ?? 1500)

const require = createRequire(import.meta.url)
let chromium, electron
try { ({ chromium, _electron: electron } = require('playwright')) } catch {
  console.error('Playwright fehlt. Einmalig installieren: npm i -g playwright && npx playwright install chromium (unter Linux ggf. NODE_PATH="$(npm root -g)" setzen).')
  process.exit(1)
}

/** Name, Tokens je Sekunde, Art. Die Reihenfolge ist die Reihenfolge der Messung. */
const MESSUNGEN = [
  { name: 'ruhe', art: 'ruhe' },
  { name: 'text-40', rate: 40, art: 'text' },
  { name: 'text-100', rate: 100, art: 'text' },
  { name: 'text-250', rate: 250, art: 'text' },
  { name: 'denken-100', rate: 100, art: 'denken' },
  { name: 'code-100', rate: 100, art: 'code' },
  { name: 'tippen-100', rate: 100, art: 'text', tippen: true },
  { name: 'titel-100', rate: 100, art: 'text', titel: true }, // kurz vor dem ersten Wort findet Forge einen Titel (Leiste und Kopf wechseln ihn)
  // nur in der App (--echt): Reiter „Vorschau“ mit einer stillen Seite; die ruhende Seite misst ruheMessung()
  { name: 'vorschau-ruhe', art: 'ruhe', vorschau: 'still' },
  { name: 'vorschau-text-100', rate: 100, art: 'text', vorschau: 'still' },
]
const SEITEN = {
  still: '<!doctype html><title>Still</title><h1>Erfundene Seite</h1><p>Hier bewegt sich nichts.</p>',
  lebhaft: '<!doctype html><title>Lebhaft</title><style>@keyframes d{to{transform:rotate(360deg)}}div{width:120px;height:120px;background:#c2461c;animation:d 2s linear infinite}</style><h1>Erfundene Seite</h1><div></div><script>window.n=0;setInterval(()=>{for(let i=0;i<2e5;i++)n+=i},10);(function f(){n++;requestAnimationFrame(f)})()</script>'
}

// ---- erfundene Daten ---------------------------------------------------------------------------------------------------------
/** Langer Chat: Auftraege, Schritte mit Ausgaben, Antworten (zusammen rund 300 KB Antworttext). */
export function langerChat(n) {
  const out = []
  const at = () => 1_700_000_000_000 + out.length * 1000
  for (let k = 1; out.length < n; k++) {
    out.push({ role: 'user', content: `Erfundener Auftrag ${k}: bitte die Funktion rechne${k} in src/modul${k % 17}.ts prüfen.`, createdAt: at() })
    out.push({ role: 'assistant', content: '', reasoning: `Erfundener Gedanke ${k}. ` + 'Schritt für Schritt. '.repeat(15), toolCalls: [{ id: `c${k}`, name: k % 2 ? 'read_file' : 'run_command', arguments: k % 2 ? { path: `src/modul${k % 17}.ts` } : { command: `npm test -- modul${k % 17}` } }], createdAt: at() })
    out.push({ role: 'tool', toolCallId: `c${k}`, toolName: k % 2 ? 'read_file' : 'run_command', ok: true, content: `zeile ${k}: export const wert${k} = ${k} * 2\n`.repeat(30), createdAt: at() })
    out.push({ role: 'assistant', content: `Erledigt für Auftrag **${k}**. ` + 'Die Zeiten werden jetzt in der eingestellten Zone verglichen, der Fehler im Oktober ist weg. '.repeat(6) + `\n\n- \`rechne${k}\` korrigiert\n- Test ergänzt\n\n\`\`\`ts\nexport function rechne${k}(a: number): number {\n  return a * ${k}\n}\n\`\`\`\n\nSiehe src/modul${k % 17}.ts.`, createdAt: at() })
  }
  return out.slice(0, n)
}
const ABSATZ = 'Ich sehe mir die **Zeitumstellung** genauer an: In `src/zeit.ts` wird die Stunde zweimal gezählt, weil der Vergleich mit der Ortszeit läuft. Das ist im Oktober falsch, sonst fällt es nicht auf. Danach passe ich die Anzeige an und prüfe beide Fälle.\n\n'
const LISTE = '1. Die Zeiten in *UTC* vergleichen\n2. Den Wechsel in der Anzeige mit „A“ und „B“ kennzeichnen\n3. Einen Test für den 25. Oktober schreiben\n\n- kurz: `gmtOffset` beachten\n- lang: die alte Funktion bleibt für den Export erhalten\n\n'
const CODE_ZEILE = (i) => `  const stunde${i} = new Date(start.getTime() + ${i} * 3_600_000) // Stunde ${i} in der Zone des Ortes\n`
/** Text einer Messung in Stuecke von rund 3,5 Zeichen (ein Token). */
export function tokens(art, n) {
  let s = ''
  let i = 0
  if (art === 'code') { s = 'Hier ist die Datei:\n\n```ts\n'; while (s.length < n * 3.5) s += CODE_ZEILE(i++) }
  else if (art === 'denken') while (s.length < n * 3.5) s += `Schritt ${i++}: Der Vergleich läuft mit der Ortszeit, also zähle ich die Stunde doppelt. Was passiert beim Export?\n`
  else while (s.length < n * 3.5) s += i++ % 3 === 2 ? LISTE : ABSATZ
  const out = []
  for (let p = 0, k = 0; p < s.length && out.length < n; k++) { const l = [2, 5, 3, 4, 3, 4][k % 6]; out.push(s.slice(p, p + l)); p += l }
  return out
}

// ---- Auswertung (Chrome-Trace) -----------------------------------------------------------------------------------------------
const CATS = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'toplevel', 'blink.user_timing']
async function trace(cdp, run) {
  const events = []
  const onData = (d) => events.push(...d.value)
  cdp.on('Tracing.dataCollected', onData)
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: CATS, excludedCategories: ['*'] } })
  const extra = await run()
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.end')
  await done
  cdp.off('Tracing.dataCollected', onData)
  return { events, extra }
}
const runde = (x, n = 1) => Math.round(x * 10 ** n) / 10 ** n
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0)

/** Hauptstrang der Seite: der Strang CrRendererMain mit den meisten Aufgaben. von/bis in Mikrosekunden (Marken der Seite). */
export function auswerten(events, sekunden) {
  const mains = events.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map((e) => `${e.pid}:${e.tid}`)
  const zahl = new Map()
  for (const e of events) { const k = `${e.pid}:${e.tid}`; if (mains.includes(k) && e.name === 'RunTask') zahl.set(k, (zahl.get(k) ?? 0) + 1) }
  const main = [...zahl.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const mark = (n) => events.find((e) => e.name === n && e.cat.includes('user_timing'))?.ts
  const t0 = mark('messung-start') ?? Math.min(...events.filter((e) => e.ts).map((e) => e.ts))
  const t1 = mark('messung-ende') ?? t0 + sekunden * 1e6
  const on = events.filter((e) => `${e.pid}:${e.tid}` === main && e.ts >= t0 && e.ts <= t1)
  const secs = (t1 - t0) / 1e6
  const tasks = on.filter((e) => e.name === 'RunTask' && e.dur)
  const busy = tasks.reduce((a, e) => a + e.dur, 0) / 1000
  const commits = on.filter((e) => e.name === 'Commit').map((e) => e.ts).sort((a, b) => a - b)
  // Bilder je Sekunde: Fenster von einer Sekunde ab dem ersten Bild
  if (opt('teile')) { // --teile=1: wohin die Zeit geht (fuer die Suche nach Bremsen)
    const je = new Map()
    for (const e of on) if (e.dur && e.name !== 'RunTask' && !/ThreadController|ThreadPool/.test(e.name)) je.set(e.name, (je.get(e.name) ?? 0) + e.dur / 1000 / secs)
    console.log('   ' + [...je].sort((a, b) => b[1] - a[1]).slice(0, 22).map(([n, v]) => `${n} ${runde(v)}`).join(' · '))
  }
  // Anfang (Absenden bis eine halbe Sekunde nach dem ersten Wort) und Ende (bis 1,5 s nach dem letzten): dort passiert das meiste auf einmal
  const [ab, bis] = [mark('messung-absenden'), mark('messung-nachlauf')]
  const laengste = (von, zu) => runde(Math.max(0, ...events.filter((e) => `${e.pid}:${e.tid}` === main && e.name === 'RunTask' && e.dur && e.ts + e.dur >= von && e.ts <= zu).map((e) => e.dur)) / 1000)
  const buckets = []
  for (let t = t0; t + 1e6 <= t1; t += 1e6) buckets.push(commits.filter((c) => c >= t && c < t + 1e6).length)
  let missed = 0
  for (let i = 1; i < commits.length; i++) missed += Math.max(0, Math.round((commits[i] - commits[i - 1]) / 16_667) - 1)
  return {
    sekunden: runde(secs, 2),
    hauptstrangMsJeSek: runde(busy / secs),
    laengsteAufgabeMs: runde(Math.max(0, ...tasks.map((e) => e.dur)) / 1000),
    ...(ab && bis ? { laengsteAmAnfangMs: laengste(ab, t0), laengsteAmEndeMs: laengste(t1, bis) } : {}),
    bilderMin: buckets.length ? Math.min(...buckets) : 0,
    bilderMedian: median(buckets),
    fehlendeBilder: missed,
    aufwachenJeSek: runde(tasks.length / secs),
    timerJeSek: runde(on.filter((e) => e.name === 'TimerFire').length / secs),
    skriptMs: runde(on.filter((e) => ['FunctionCall', 'TimerFire', 'FireAnimationFrame', 'RunMicrotasks', 'EventDispatch'].includes(e.name)).reduce((a, e) => a + (e.dur ?? 0), 0) / 1000 / secs),
    layoutMs: runde(on.filter((e) => e.name === 'Layout' || e.name === 'UpdateLayoutTree').reduce((a, e) => a + (e.dur ?? 0), 0) / 1000 / secs)
  }
}

// ---- Oberflaeche im Browser ----------------------------------------------------------------------------------------------------
async function browserMessung() {
  const cacheDir = join(tmpdir(), `forge-leistung-${process.pid}`)
  // Die Mock-API gibt ihren Ereignis-Weg heraus (window.__ev), damit die Messung Tokens wie der Hauptprozess schicken kann
  const haken = { name: 'leistung-haken', enforce: 'pre', transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/state/api.ts')) return null
    return code.replace('cached = createMockApi()', 'cached = createMockApi(); { const a = cached as any; const on = a.runs.onEvent; a.runs.onEvent = (cb: any) => { const w = window as any; (w.__alle ??= new Set()).add(cb); w.__ev = (e: unknown) => w.__alle.forEach((f: any) => f(e)); return on(cb) }; const get = a.sessions.get; a.sessions.get = (id: string) => ((window as any).__chats?.[id] ? Promise.resolve((window as any).__chats[id]) : get(id)) }')
  } }
  const server = await createServer({
    configFile: false, root: join(root, 'src/renderer'), cacheDir, logLevel: 'error',
    define: { __FORGE_VERSION__: '"0.1.0"', __FORGE_COMMIT__: '"dev"', __FORGE_BUILT_AT__: '"2026-01-01T00:00:00Z"', __FORGE_BUILD__: '0', __FORGE_SHA__: '"dev"' },
    resolve: { alias: { '@renderer': join(root, 'src/renderer/src'), '@core': join(root, 'src/core'), ...(existsSync(join(root, 'node_modules/gsap')) ? {} : { gsap: join(root, 'mobile/node_modules/gsap') }) } }, // gsap: siehe vitest.config.ts
    plugins: [react(), haken],
    server: { host: '127.0.0.1', port: Number(opt('port') ?? 5302), strictPort: true, hmr: false, watch: null, fs: { strict: false } }
  })
  await server.listen()
  const url = server.resolvedUrls.local[0]
  const browser = await chromium.launch()
  const rows = []
  const fs = `/@fs/${root.replace(/\\/g, '/').replace(/^\//, '')}/src/core/strom-buendel.ts`
  const buendel = existsSync(join(root, 'src/core/strom-buendel.ts')) ? fs : null
  try {
    for (const m of MESSUNGEN.filter((x) => !x.vorschau)) {
      if (only && !only.includes(m.name)) continue
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      page.on('pageerror', (e) => console.error('Seitenfehler:', e.message))
      await page.goto(url)
      await page.waitForSelector('.app', { timeout: 60_000 })
      await page.waitForTimeout(1500)
      const chat = langerChat(NACHRICHTEN)
      const oeffnen = await page.evaluate(async ({ chat, art }) => {
        const st = await import('/src/state/store.ts')
        const s = { id: 's-leistung', title: 'Erfundener langer Chat', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: chat, stats: null }
        window.__chats = { [s.id]: s }
        if (art !== 'ruhe') st.setStateForTests({ runs: [{ runId: 'r-leistung', sessionId: s.id, title: 't', status: 'running', startedAt: Date.now(), verifyGreen: false }] })
        const t = performance.now()
        await st.openSession(s.id)
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))) // erstes Bild steht
        const ms = performance.now() - t
        if (art !== 'ruhe' && st.getState().activeRunId !== 'r-leistung') throw new Error('Messung: der Auftrag ist nicht aktiv')
        return ms
      }, { chat, art: m.art })
      await page.waitForTimeout(m.art === 'ruhe' ? 11_500 : 1200)
      if (opt('css')) await page.addStyleTag({ content: opt('css') })
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Performance.enable')
      const einmal = async () => {
        const fertig = page.evaluate(async ({ list, rate, channel, sek, buendel, titel }) => {
          const ev = window.__ev
          let schick = ev
          if (buendel) { const { StromBuendel } = await import(/* @vite-ignore */ buendel); const b = new StromBuendel(ev); schick = (e) => b.nimm(e) }
          if (titel) {
            const st = await import('/src/state/store.ts')
            window.__nr = (window.__nr ?? 0) + 1
            const title = `Erfundener Titel Nummer ${window.__nr}`
            st.setStateForTests({ session: { ...st.getState().session, title }, sessions: [{ id: 's-leistung', title, cwd: '/tmp/erfunden', updatedAt: Date.now(), createdAt: 1, messageCount: 9 }] })
            await new Promise((r) => setTimeout(r, 200))
          }
          performance.mark('messung-start')
          const t0 = performance.now()
          if (rate) await new Promise((r) => {
            let i = 0
            const f = () => {
              const soll = Math.min(list.length, Math.floor(((performance.now() - t0) / 1000) * rate))
              while (i < soll) schick({ type: 'token', runId: 'r-leistung', text: list[i++], channel })
              if (performance.now() - t0 < sek * 1000) setTimeout(f, 1000 / rate); else r()
            }
            f()
          })
          else await new Promise((r) => setTimeout(r, sek * 1000))
          performance.mark('messung-ende')
        }, { list: m.rate ? tokens(m.art, m.rate * SEK) : [], rate: m.rate, channel: m.art === 'denken' ? 'reasoning' : 'content', sek: SEK, buendel, titel: !!m.titel })
        if (m.tippen) {
          await page.focus('.composer textarea')
          const bis = Date.now() + SEK * 1000 - 600
          while (Date.now() < bis) await page.keyboard.type('Hallo ', { delay: 70 })
        }
        await fertig
      }
      // Zwei Durchgaenge: erst die Kosten ohne Aufzeichnung (die bremst selbst), dann mit Aufzeichnung die Bilder und Aufgaben
      const werte = async () => { const { metrics } = await cdp.send('Performance.getMetrics'); return (n) => metrics.find((x) => x.name === n)?.value ?? 0 }
      const v0 = await werte()
      await einmal()
      const v1 = await werte()
      const kosten = { hauptstrangMsJeSek: runde(((v1('TaskDuration') - v0('TaskDuration')) * 1000) / SEK), skriptMs: runde(((v1('ScriptDuration') - v0('ScriptDuration')) * 1000) / SEK), layoutMs: runde(((v1('LayoutDuration') + v1('RecalcStyleDuration') - v0('LayoutDuration') - v0('RecalcStyleDuration')) * 1000) / SEK) }
      if (opt('teile')) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start') }
      const { events } = await trace(cdp, einmal)
      if (opt('teile')) { const { profile } = await cdp.send('Profiler.stop'); const je = new Map(); const per = (profile.endTime - profile.startTime) / profile.samples.length / 1000 / SEK; const z = new Map(); for (const id of profile.samples) z.set(id, (z.get(id) ?? 0) + 1); for (const n of profile.nodes) { const k = `${n.callFrame.functionName || '?'}@${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber}`; je.set(k, (je.get(k) ?? 0) + (z.get(n.id) ?? 0) * per) } console.log('   JS: ' + [...je].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([n, v]) => `${n} ${runde(v)}`).join(' · ')) }
      const w = auswerten(events, SEK)
      const met = await werte()
      rows.push({ name: m.name, ...w, mitAufzeichnungMsJeSek: w.hauptstrangMsJeSek, ...kosten, domKnoten: met('Nodes'), speicherMB: runde(met('JSHeapUsedSize') / 1e6), oeffnenMs: runde(oeffnen, 0) })
      if (m.rate) { const n = await page.evaluate(() => document.querySelector('.msg.assistant.live')?.textContent.length ?? 0); if (!n) console.error('Achtung: kein Live-Text im Chat', await page.evaluate(() => [typeof window.__ev, document.querySelector('.chat')?.innerText.slice(-300)])) }
      console.log(zeile(rows.at(-1)))
      if (opt('bild')) await page.screenshot({ path: `${opt('bild')}-${m.name}.png` })
      await page.close()
    }
  } finally {
    await browser.close()
    await server.close()
    rmSync(cacheDir, { recursive: true, force: true })
  }
  return rows
}

// ---- die gebaute App -------------------------------------------------------------------------------------------------------------
/** Kleiner Modell-Server auf 127.0.0.1: schickt je Auftrag Tokens mit festem Tempo (kein Modell, nur erfundener Text). */
function modellServer() {
  const server = httpServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', async () => {
      const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (/\/models$/.test(req.url)) return json({ object: 'list', data: [{ id: 'erfunden', object: 'model' }] })
      if (/\/running$/.test(req.url)) return json({ running: [{ model: 'erfunden', state: 'ready' }] })
      if (/\/props$/.test(req.url)) return json({ default_generation_settings: { n_ctx: 98304 } })
      if (/\/slots$/.test(req.url)) return json([])
      if (!/chat\/completions$/.test(req.url)) { res.writeHead(404); return res.end() }
      const o = JSON.parse(body)
      const text = JSON.stringify(o.messages.at(-1)?.content ?? '')
      const m = /MESSUNG (\w+) (\d+) (\d+)/.exec(text)
      if (!m || !o.stream) return json({ choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
      const [, art, rate, sek] = m
      const list = tokens(art, Number(rate) * Number(sek))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const t0 = performance.now()
      let i = 0
      const schick = () => {
        if (res.destroyed) return
        const soll = Math.min(list.length, Math.floor(((performance.now() - t0) / 1000) * rate))
        while (i < soll) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: art === 'denken' ? { reasoning_content: list[i++] } : { content: list[i++] } }] })}\n\n`)
        if (i < list.length) return setTimeout(schick, 1000 / rate)
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: ' Ende.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: list.length } })}\n\n`)
        res.end('data: [DONE]\n\n')
      }
      schick()
    })
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() })))
}

async function appMessung() {
  if (!existsSync(join(root, 'out/main/index.js'))) { console.error('Die App ist nicht gebaut: erst npm run build.'); return [] }
  const srv = await modellServer()
  const data = join(tmpdir(), `forge-leistung-app-${process.pid}`)
  const cwd = join(data, 'projekt')
  mkdirSync(cwd, { recursive: true })
  mkdirSync(join(data, 'Forge', 'sessions'), { recursive: true })
  const cfg = join(data, 'e2e.json')
  writeFileSync(cfg, JSON.stringify({ baseUrl: srv.url, cwd, steps: [], probe: 'offen', model: { model: 'erfunden' }, agent: { criticReview: false, reproFirst: false, reflection: false, prewarm: false } }))
  const rows = []
  const app = await electron.launch({
    executablePath: createRequire(join(root, 'package.json'))('electron'),
    args: [root, ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...(opt('schalter')?.split(' ') ?? [])],
    env: { ...process.env, FORGE_E2E_CONFIG: cfg, FORGE_E2E_DATA: data, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined }
  })
  try {
    const page = await app.firstWindow()
    page.on('pageerror', (e) => console.error('Seitenfehler:', e.message))
    await page.waitForFunction(() => window.__forgeTest && document.querySelector('.app'), null, { timeout: 60_000 })
    for (const m of MESSUNGEN) {
      if (only && !only.includes(m.name)) continue
      const id = `s-leistung-${m.name}`
      const s = await page.evaluate((o) => window.forge.sessions.create(o), { cwd, mode: 'plan' })
      const datei = join(data, 'Forge', 'sessions', `${id}.json`)
      writeFileSync(datei, JSON.stringify({ ...s, id, title: 'Erfundener langer Chat', messages: langerChat(NACHRICHTEN) }))
      const oeffnen = await page.evaluate(async (id) => {
        const t = performance.now()
        await window.__forgeTest.openSession(id)
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
        return performance.now() - t
      }, id)
      if (m.vorschau) {
        writeFileSync(join(cwd, `${m.vorschau}.html`), SEITEN[m.vorschau])
        await page.evaluate((o) => window.forge.vorschau.oeffne(o), { sessionId: id, adresse: `${m.vorschau}.html` })
        await page.waitForTimeout(600)
        if (await page.evaluate(() => window.__forgeTest.getState().panel) !== 'vorschau') await page.click('.tb[aria-label="Vorschau"]')
        await page.waitForSelector('.pv-seite')
      }
      await page.waitForTimeout(m.art === 'ruhe' ? 12_000 : 1000)
      const gastPid = await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview')?.getOSProcessId() ?? 0)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Performance.enable')
      const werte = async () => { const { metrics } = await cdp.send('Performance.getMetrics'); return (n) => metrics.find((x) => x.name === n)?.value ?? 0 }
      const cpu = () => app.evaluate(({ app: a }) => a.getAppMetrics().map((p) => ({ pid: p.pid, art: p.type, cpu: p.cpu.cumulativeCPUUsage ?? 0, mb: Math.round(p.memory.workingSetSize / 1024) })))
      const lauf = async () => {
        if (m.rate) {
          // Vorlauf (Prompt bauen, erstes Token) gehoert nicht zur Messung
          await page.evaluate((t) => { performance.mark('messung-absenden'); void window.__forgeTest.send(t) }, `MESSUNG ${m.art} ${m.rate} ${SEK + 2}`)
          await page.waitForSelector('.msg.assistant.live', { timeout: 30_000 })
          await page.waitForTimeout(500)
        }
        await page.evaluate(() => performance.mark('messung-start'))
        const [v0, c0] = [await werte(), await cpu()]
        if (m.tippen) {
          await page.focus('.composer textarea')
          const bis = Date.now() + SEK * 1000
          while (Date.now() < bis) await page.keyboard.type('Hallo ', { delay: 70 })
        } else await page.waitForTimeout(SEK * 1000)
        const [v1, c1] = [await werte(), await cpu()]
        await page.evaluate(() => performance.mark('messung-ende'))
        if (m.rate) await page.waitForFunction(() => !window.__forgeTest.getState().activeRunId, null, { timeout: 60_000 })
        await page.waitForTimeout(1500)
        await page.evaluate(() => performance.mark('messung-nachlauf'))
        const seite = (l) => l.find((p) => p.pid === gastPid)
        const anteil = (art) => runde(((c1.filter((p) => p.art === art).reduce((a, p) => a + p.cpu, 0) - c0.filter((p) => p.art === art).reduce((a, p) => a + p.cpu, 0)) * 1000) / SEK)
        return {
          hauptstrangMsJeSek: runde(((v1('TaskDuration') - v0('TaskDuration')) * 1000) / SEK), skriptMs: runde(((v1('ScriptDuration') - v0('ScriptDuration')) * 1000) / SEK),
          layoutMs: runde(((v1('LayoutDuration') + v1('RecalcStyleDuration') - v0('LayoutDuration') - v0('RecalcStyleDuration')) * 1000) / SEK),
          domKnoten: v1('Nodes'), speicherMB: runde(v1('JSHeapUsedSize') / 1e6), cpuFensterMsJeSek: anteil('Tab'), cpuHauptprozessMsJeSek: anteil('Browser'), cpuGrafikMsJeSek: anteil('GPU'),
          grafikMB: c1.filter((p) => p.art === 'GPU').reduce((a, p) => a + p.mb, 0), fensterMB: c1.filter((p) => p.art === 'Tab' && p.pid !== gastPid).reduce((a, p) => a + p.mb, 0),
          ...(m.vorschau ? { seiteMsJeSek: seite(c1) && seite(c0) ? runde(((seite(c1).cpu - seite(c0).cpu) * 1000) / SEK) : 0, seiteMB: seite(c1)?.mb ?? 0 } : {})
        }
      }
      const kosten = await lauf()
      // Wie nach einer laengeren Pause: Chromium wirft Uebersetztes (Suchmuster, selten benutzter Code) nach einigen Aufraeumrunden weg.
      // Gemessen werden Absenden und Ende also kalt, so wie sie der Benutzer meistens erlebt.
      if (m.rate) for (let i = 0; i < 8; i++) await cdp.send('HeapProfiler.collectGarbage')
      const { events } = await trace(cdp, lauf)
      const w = auswerten(events, SEK)
      rows.push({ name: m.name, ...w, ...kosten, oeffnenMs: runde(oeffnen, 0) })
      console.log(zeile(rows.at(-1)))
      if (opt('bild')) await page.screenshot({ path: `${opt('bild')}-app-${m.name}.png` })
      if (m.vorschau) { await page.evaluate(() => window.__forgeTest.newSession(null)).catch(() => undefined); await page.waitForTimeout(500) }
      await cdp.detach()
      rmSync(datei, { force: true })
    }
  } finally {
    await app.close().catch(() => undefined)
    srv.close()
    rmSync(data, { recursive: true, force: true })
  }
  return rows
}
const zeile = (r) => `${r.name.padEnd(12)} Hauptstrang ${String(r.hauptstrangMsJeSek).padStart(6)} ms/s · längste ${String(r.laengsteAufgabeMs).padStart(6)} ms${r.laengsteAmEndeMs === undefined ? '' : ` (beim Absenden ${r.laengsteAmAnfangMs}, am Ende ${r.laengsteAmEndeMs})`} · Bilder ${r.bilderMin}/${r.bilderMedian} · fehlend ${r.fehlendeBilder} · Aufwachen ${r.aufwachenJeSek}/s · Timer ${r.timerJeSek}/s · Skript ${r.skriptMs} · Layout ${r.layoutMs}${r.domKnoten ? ` · DOM ${r.domKnoten} · ${r.speicherMB} MB` : ''}${r.oeffnenMs ? ` · öffnen ${r.oeffnenMs} ms` : ''}${r.cpuFensterMsJeSek !== undefined ? ` · Prozesse Fenster/Haupt/Grafik ${r.cpuFensterMsJeSek}/${r.cpuHauptprozessMsJeSek}/${r.cpuGrafikMsJeSek} ms/s · Fenster ${r.fensterMB} MB, Grafik ${r.grafikMB} MB` : ''}${r.seiteMB === undefined ? '' : ` · Seite ${r.seiteMsJeSek} ms/s, ${r.seiteMB} MB`}`

/**
 * Vorschau mit einer lebhaften Seite (Takt 10 ms, Dauer-Animation): sichtbar, Reiter zu, Fenster weg, entladen. Ohne Playwright, weil es
 * jede Seite kuenstlich sichtbar haelt - die App misst sich selbst (main/e2e-vorschau-rest.ts), je Prozess ueber app.getAppMetrics().
 */
async function ruheMessung() {
  const data = join(tmpdir(), `forge-leistung-ruhe-${process.pid}`)
  const cwd = join(data, 'projekt')
  mkdirSync(join(data, 'Forge'), { recursive: true }); mkdirSync(cwd, { recursive: true })
  for (const [n, t] of Object.entries(SEITEN)) writeFileSync(join(cwd, `${n}.html`), t)
  const cfg = join(data, 'e2e.json')
  writeFileSync(cfg, JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', cwd, steps: [], probe: 'vorschau-leistung', model: { model: 'erfunden' } }))
  const env = { ...process.env, FORGE_E2E_CONFIG: cfg, FORGE_E2E_DATA: data }
  delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS
  const aus = await new Promise((ok) => {
    const p = spawn(createRequire(join(root, 'package.json'))('electron'), [root, ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : [])], { env })
    let t = ''
    p.stdout.on('data', (d) => { t += d })
    const uhr = setTimeout(() => p.kill('SIGKILL'), 170_000)
    p.on('close', () => { clearTimeout(uhr); ok(t) })
  })
  rmSync(data, { recursive: true, force: true })
  const zeileR = aus.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  const r = zeileR ? JSON.parse(zeileR.slice(17)) : { error: 'kein Ergebnis' }
  if (r.error) { console.error(`Ruhe der Vorschau: ${r.error}`); return [] }
  for (const x of r.werte) console.log(`${x.name.padEnd(26)} Seite ${x.seite} ms/s, ${x.seiteMB} MB · Fenster ${x.fenster} · Hauptprozess ${x.haupt} · Grafik ${x.grafik} ms/s${x.takte === undefined ? '' : ` · Takte der Seite ${x.takte}/s`}`)
  return r.werte
}

console.log(`Leistung: ${root} · ${NACHRICHTEN} Nachrichten · ${SEK} s je Messung`)
const ergebnis = { browser: args.includes('--nur-echt') ? [] : await browserMessung(), echt: [] }
if (args.includes('--echt') || args.includes('--nur-echt')) { console.log('Gebaute App:'); ergebnis.echt = await appMessung(); if (!only || only.includes('vorschau-ruht')) ergebnis.ruhe = await ruheMessung() }
if (opt('json')) writeFileSync(opt('json'), JSON.stringify(ergebnis, null, 1))
process.exit(0)
