// Welle 74: Bilder der Oberflaeche mit einem Befehl, damit jeder das Aussehen pruefen kann.
//
//   npm run ui-shots -- <Ordner> [--nur=start,menue-modell] [--groesse=1680x950] [--hell]
//
// Startet die Oberflaeche in einem gewoehnlichen Browser mit der Mock-API (src/renderer/src/state/mockApi.ts, nur erfundene Daten):
// kein Electron, kein Modell-Server, keine Anfrage ins Netz. Braucht Playwright mit Chromium (`npm i -g playwright`,
// `npx playwright install chromium`); es ist bewusst keine Abhaengigkeit des Projekts.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const opt = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const out = resolve(args.find((a) => !a.startsWith('--')) ?? join(root, 'out', 'ui-shots'))
const only = opt('nur')?.split(',')
const allLight = args.includes('--hell')

const ASK = 'Füge eine Funktion sub() in src/math.ts hinzu und prüfe den Build'
/** Aufruf in den Store der laufenden Seite: dieselben Funktionen, die auch die Knoepfe benutzen. */
const store = (page, fn, ...a) => page.evaluate(([f, list]) => import('/src/state/store.ts').then((st) => { void st[f](...list) }), [fn, a])
const finishedRun = async (page) => {
  await store(page, 'send', ASK)
  await page.waitForSelector('.laufende', { timeout: 30_000 })
  await page.waitForTimeout(400)
}

/** Schritte: Demo-Chat oeffnen und auf Wunsch jede Zeile aufklappen (jeder Schritt muss lesbaren Inhalt haben). */
const demoChat = async (page, id, alle = false) => {
  await store(page, 'openSession', id)
  await page.waitForSelector('.laufende', { timeout: 15_000 })
  if (alle) await page.evaluate(() => document.querySelectorAll('.chat-inner .schritt[aria-expanded="false"]').forEach((e) => e.click()))
  await page.waitForTimeout(700)
}
const ordner = (page, fn, ...a) => page.evaluate(([f, list]) => import('/src/state/ordner.ts').then((o) => { void o[f](...list) }), [fn, a])
const wetter = async (page) => {
  await page.evaluate(async () => {
    const { getApi } = await import('/src/state/api.ts')
    await getApi().folders.saveProject({ name: 'wetter-app', folders: [{ path: 'C:\\Projekte\\wetter-app', access: 'aendern' }] })
    const st = await import('/src/state/store.ts')
    await st.refreshProjects()
    await (await import('/src/state/ordner.ts')).ladeProjekte()
    await st.newSession('C:\\Projekte\\wetter-app')
  })
  await page.waitForSelector('.leiste')
}

/** „Zwischendurch antworten“ (state/mockZwischen.ts): Nachricht waehrend ein Befehl laeuft. bis = wartet, antwort, ende. Springt die Nachricht beim
 *  Einspeisen, ist das ein Fehler. */
const zwischen = async (page, bis) => {
  await store(page, 'newSession')
  await store(page, 'send', 'Baue die Exportseite um: eine Tabelle mit Vorschau und ein Export als CSV-Datei.')
  await page.waitForFunction(() => /npm run build/.test(document.querySelector('.schritt.now')?.textContent ?? ''), null, { timeout: 40_000 })
  await store(page, 'send', 'Kannst du den Knopf auch noch grün machen? Und wie weit bist du?')
  await page.waitForSelector('.wartet .bubble')
  await page.waitForTimeout(4000)
  const y = () => page.evaluate(() => [...document.querySelectorAll('.msg.user .bubble')].at(-1).getBoundingClientRect().y)
  const vorher = await y()
  if (bis === 'wartet') { await page.hover('.wartet .bubble'); return }
  await page.waitForSelector('.wartet', { state: 'detached', timeout: 15_000 })
  if (Math.abs((await y()) - vorher) > 0.5) throw new Error('Die Nachricht springt beim Einspeisen')
  await page.waitForSelector('.wunsch', { timeout: 15_000 })
  if (bis === 'ende') { await page.waitForSelector('.laufende', { timeout: 60_000 }); await page.waitForTimeout(1500) }
}
/** Zustand des Updaters einer einzelnen Forge.exe (erfunden). */
const umzug = (page, x) => store(page, 'applyUpdateStatus', {
  current: { version: '0.1.0', build: 60, sha: 'a1b2c3d', commit: 'a1b2c3d', builtAt: '2026-12-26T10:00:00Z' }, platform: 'windows', dev: false, autoCheck: true, token: { set: true, encrypted: true }, phase: 'idle', available: null,
  lastCheckAt: Date.parse('2026-12-26T09:00:00Z'), lastResult: 'aktuell', message: 'Forge ist aktuell (Build 60).', canInstall: true, target: 'C:\\Tools\\Forge.exe', umzug: { anbieten: true }, ...x
})
/** Zitieren: ein Stueck der ersten Antwort im Demo-Chat markieren (weit = so weit geht das Bild: Leiste, Blase, Karte, Nachricht). */
const zitieren = async (page, weit) => {
  await demoChat(page, 'demo-zeitumstellung')
  const [x1, x2, y] = await page.evaluate(() => {
    const n = document.createTreeWalker(document.querySelector('.antwort p'), NodeFilter.SHOW_TEXT).nextNode()
    const r = document.createRange(); r.setStart(n, 4); r.setEnd(n, 27)
    const b = r.getBoundingClientRect()
    return [b.left + 1, b.right - 1, b.top + b.height / 2]
  })
  await page.mouse.move(x1, y); await page.mouse.down(); await page.mouse.move(x2, y, { steps: 4 }); await page.mouse.up()
  await page.waitForSelector('.zl')
  if (weit === 'leiste') return page.waitForTimeout(200)
  await page.click('.zl button >> nth=0'); await page.keyboard.type('Gilt das auch im Oktober?'); await page.waitForTimeout(200)
  if (weit === 'blase') return
  await page.keyboard.press('Enter'); await page.waitForSelector('.zk'); await page.waitForTimeout(200)
  if (weit === 'karte') return
  await page.keyboard.type('Bitte im Test festhalten.'); await page.keyboard.press('Enter'); await page.waitForSelector('.zq'); await page.waitForTimeout(500)
}

/** Liste: viele erfundene Chats in zwei Projekten dazu. */
const viele = async (page) => {
  await page.evaluate(() => import('/src/state/store.ts').then((st) => {
    const jetzt = Date.now(), titel = ['Suche findet keine Umlaute', 'Export als PDF', 'Offline-Modus planen', 'Farben für Diagramme', 'Einheiten umrechnen', 'Tests für die Suche', 'Notizen verschlagworten', 'Import aus Textdateien', 'Rechtschreibung prüfen', 'Schnellere Liste']
    st.setStateForTests({ sessions: [...st.getState().sessions, ...Array.from({ length: 20 }, (_, i) => ({ id: `liste-${i}`, title: titel[i % 10], cwd: `C:\\Projekte\\${i % 3 ? 'notizen' : 'kassenbuch'}`, updatedAt: jetzt, createdAt: jetzt, lastUserAt: jetzt - (i + 1) * 3e6, messageCount: 2 }))] })
  }))
  await page.waitForTimeout(500)
}
/** Forge benennt den offenen Chat um; das Bild entsteht mitten im Wechsel. */
const titelNeu = async (page) => {
  await page.waitForTimeout(600)
  await page.evaluate(() => { setTimeout(() => import('/src/state/store.ts').then((st) => { const { session, sessions } = st.getState(), title = 'Sommerzeit im Verlauf beheben'; st.setStateForTests({ session: { ...session, title }, sessions: sessions.map((x) => (x.id === session.id ? { ...x, title } : x)) }) }), 60) })
}
/** Welle 74: erfundenes Handy moechte sich per Antippen koppeln. */
const koppelFrage = async (p) => { await p.evaluate(() => window.dispatchEvent(new Event('mock:koppeln'))); await p.waitForSelector('.kopplung') }
/** Chat, in dem gerade Text einlaeuft (lib/strom.ts) - fester Stand, damit das Bild immer gleich ist. */
const laufend = async (p, kanal, text) => {
  await demoChat(p, 'demo-zeitumstellung')
  await p.evaluate(async ([kanal, text]) => {
    const [st, strom] = [await import('/src/state/store.ts'), await import('/src/lib/strom.ts')]
    strom.stromDazu('r-bild', kanal, text)
    st.setStateForTests({ activeRunId: 'r-bild', [kanal === 'content' ? 'liveText' : 'liveDenkt']: true })
  }, [kanal, text])
  await p.waitForSelector('.msg.live .cur', { timeout: 15_000, state: 'attached' })
  await p.waitForTimeout(400)
}
/** Beispielchat mit Messwerten (state/mockSchritte.ts). */
const demo = async (page) => { await page.evaluate(() => import('/src/state/store.ts').then((st) => st.openSession(st.getState().sessions.find((x) => /Stundenverlauf/.test(x.title)).id))); await page.waitForTimeout(400) }
const LANG = Array.from({ length: 40 }, (_, i) => `Zeile ${i + 1} mit etwas Text darin`).join('\n')

/** Vorschau mit der erfundenen Wetterseite (state/mockVorschau.ts); stelle = dort zeigen und schreiben. */
/** Zustand der Vorschau stellen, den im Browser keine echte Seite ausloest. */
const vstand = async (p, o) => { await p.evaluate(async (o) => { const m = await import('/src/state/vorschau.ts'); m.setzeVorschau(o) }, o); await p.waitForTimeout(300) }
const vorschau = async (p) => {
  await store(p, 'openSession', 'demo-zeitumstellung')
  await p.waitForSelector('.laufende', { timeout: 15_000 })
  await store(p, 'openPanel', 'vorschau')
  await p.waitForSelector('.pv-seite')
  await p.waitForTimeout(900)
}
const zeige = async (p, stelle, text, gleich = true) => {
  await p.keyboard.press('Control+Shift+C')
  const b = await (await (await p.$('.pv-seite')).contentFrame()).$(stelle).then((e) => e.boundingBox())
  await p.mouse.move(b.x + 30, b.y + 10)
  await p.waitForSelector('.nl .hl')
  await p.mouse.down(); await p.mouse.up()
  await p.waitForSelector('.nb')
  if (!gleich) { await p.uncheck('.nc input'); await p.focus('.nb textarea') }
  await p.keyboard.type(text)
  await p.waitForTimeout(150)
}
const notieren = async (p, stelle, text, gleich) => { await zeige(p, stelle, text, gleich); await p.keyboard.press('Enter'); await p.waitForSelector('.nb', { state: 'detached' }); await p.waitForTimeout(250) }

/** Neuigkeiten nach einem Update: drei Updates sind noch nicht gelesen. */
const NEUES = JSON.parse(readFileSync(join(root, 'NEUIGKEITEN.json'), 'utf8')).eintraege
const ungelesen = async (p) => {
  await demo(p)
  await p.evaluate((x) => import('/src/state/store.ts').then((st) => { const e = st.getState().settings; st.setStateForTests({ settings: { ...e, ui: { ...e.ui, ...x } } }) }), { newsSeenId: NEUES[3].id, newsToastId: NEUES[0].id })
  await p.waitForSelector('.news-zeichen')
}
const neues = async (p) => { await ungelesen(p); await p.evaluate(() => document.querySelector('.news-zeichen').click()); await p.waitForSelector('.news-dialog') } // nicht p.click: der rollt beim Suchen die ganze Oberflaeche

/** Name, Fenstergroesse, hell?, Schritte. Die Reihenfolge ist die Reihenfolge der Bilder. */
const SCENES = [
  { name: 'start', run: (p) => store(p, 'newSession') },
  { name: 'chat-fertig', run: finishedRun },
  { name: 'chat-fertig-hell', light: true, run: finishedRun },
  { name: 'gedanke-laeuft', run: (p) => laufend(p, 'reasoning', 'Der Oktober-Tag hat 25 Stunden, 2 Uhr kommt zweimal vor. Der Test muss prüfen, dass beide Einträge getrennt bleiben und die Summe stimmt.') },
  { name: 'text-laeuft-hell', light: true, run: (p) => laufend(p, 'content', 'Am 25. Oktober gibt es **2 Uhr zweimal**. Ich kennzeichne die zweite Stunde:\n\n1. Zeiten in `UTC` vergleichen\n2. Anzeige „2b Uhr“\n\n```ts\nexport const doppelt = (t: Date): boolean => t.getHours() === 2\nconst morgen = new Date(t') },
  { name: 'chat-laeuft', run: async (p) => { await store(p, 'send', ASK); await p.waitForSelector('.schritt.now', { timeout: 15_000 }); await p.waitForTimeout(500) } },
  { name: 'zwischen-wartet', run: (p) => zwischen(p, 'wartet') },
  { name: 'zwischen-antwort', run: (p) => zwischen(p, 'antwort') },
  { name: 'zwischen-antwort-hell', light: true, run: (p) => zwischen(p, 'antwort') },
  { name: 'zwischen-ende', run: (p) => zwischen(p, 'ende') },
  { name: 'chat-rueckfrage', run: async (p) => { await store(p, 'send', 'Frag mich, wo die Ergebnisse hin sollen'); await p.waitForSelector('.karte.frage', { timeout: 15_000 }) } },
  { name: 'vorschau', run: vorschau },
  { name: 'vorschau-schreiben-hell', light: true, run: async (p) => { await vorschau(p); await zeige(p, 'h2', 'größer und blau') } },
  { name: 'vorschau-liste', run: async (p) => { await vorschau(p); await notieren(p, 'h1', 'rot', false); await notieren(p, '.h', 'Balken grün', false); await p.click('[aria-label="Alle Notizen"]'); await p.waitForSelector('.nlist') } },
  { name: 'vorschau-faden', run: async (p) => { await vorschau(p); await notieren(p, 'h2', 'größer und blau', true); await p.waitForSelector('.nl .pin.fertig', { timeout: 30_000 }); await p.waitForTimeout(500); await p.click('.nl .pin.fertig'); await p.waitForSelector('.nth') } },
  { name: 'vorschau-zeitleiste-hell', light: true, run: async (p) => { await vorschau(p); await p.focus('.tw input'); await p.keyboard.press('Home'); await p.waitForTimeout(800) } },
  // Fragen und Hinweise der Seite (in Forge kommen sie aus dem eigenen Prozess der Seite, hier gestellt)
  { name: 'vorschau-frage', run: async (p) => { await vorschau(p); await vstand(p, { frage: { id: 1, art: 'confirm', text: 'Wirklich alle Einträge löschen?\nDas lässt sich nicht zurücknehmen.' }, fehler: ['Kaputt'] }) } },
  { name: 'vorschau-frage-hell', light: true, run: async (p) => { await vorschau(p); await vstand(p, { frage: { id: 1, art: 'prompt', text: 'Wie soll die Liste heißen?', vorgabe: 'Einkauf', oft: true }, hinweise: ['Gespeichert'] }) } },
  { name: 'vorschau-handy', run: async (p) => { await vorschau(p); await p.click('.url [aria-label="Mehr"]'); await p.click('[role="menuitem"]:has-text("Handy-Breite")'); await p.waitForTimeout(600) } },
  { name: 'menue-modell', run: (p) => p.click('.pl.modell') },
  { name: 'menue-punkte', run: (p) => p.click('.tb-mehr') },
  { name: 'menue-chat', run: (p) => p.click('.sb-item >> nth=0', { button: 'right' }) },
  { name: 'befehle', run: (p) => store(p, 'openPalette', true) },
  // Einstellungen und Gedaechtnis
  ...['allgemein', 'modell', 'verhalten', 'aussehen', 'wissen', 'system'].map((x, i) => ({ name: `einstellungen-${x}`, light: i % 2 === 1, run: (p) => store(p, 'openSettings', true, x) })),
  { name: 'einstellungen-erweitert', size: [1000, 4200], run: async (p) => { await store(p, 'openSettings', true, 'stichwoerter'); await p.waitForTimeout(400) } },
  { name: 'einstellungen-suche', run: async (p) => { await store(p, 'openSettings', true); await p.fill('.set-kopf input', 'schrift'); await p.waitForTimeout(300) } },
  { name: 'gedaechtnis', run: async (p) => { await store(p, 'openMemory', 'aaaaaa01'); await p.waitForTimeout(400) } },
  // Welle 85: Arbeitsstand („Gebaut“) mit „Weiterbauen“, Schalter „In jedem Chat zeigen“, Anhang am Eingabefeld
  { name: 'gedaechtnis-gebaut', run: async (p) => { await store(p, 'openMemory'); await p.click('.ga button:has-text("Gebaut")'); await p.waitForTimeout(300); await p.click('.gz >> nth=0'); await p.click('.gz >> nth=1'); await p.waitForTimeout(300) } },
  { name: 'gedaechtnis-gebaut-hell', light: true, run: async (p) => { await store(p, 'openMemory'); await p.click('.ga button:has-text("Gebaut")'); await p.waitForTimeout(300); await p.click('.gz >> nth=0'); await p.click('.gz >> nth=1'); await p.waitForTimeout(300) } },
  { name: 'weiterbauen', run: async (p) => { await store(p, 'openMemory', 'bbbbbb01'); await p.waitForTimeout(400); await p.click('.sbtn:has-text("Weiterbauen")'); await p.waitForTimeout(500) } },
  { name: 'weiterbauen-hell', light: true, run: async (p) => { await store(p, 'openMemory', 'bbbbbb01'); await p.waitForTimeout(400); await p.click('.sbtn:has-text("Weiterbauen")'); await p.waitForTimeout(500) } },
  { name: 'gedaechtnis-datei-hell', light: true, run: async (p) => { await store(p, 'openMemory'); await p.fill('.gf input', 'datei'); await p.waitForTimeout(300); await p.click('.gz >> nth=0'); await p.waitForTimeout(200) } },
  { name: 'gedaechtnis-regeln', run: async (p) => { await store(p, 'openMemory'); await p.click('[data-tab="regeln"]'); await p.waitForTimeout(400) } },
  { name: 'gedaechtnis-quellen', light: true, run: async (p) => { await store(p, 'openMemory'); await p.click('[data-tab="quellen"]'); await p.waitForTimeout(400); await p.click('.gz >> nth=0') } },
  { name: 'doktor', run: async (p) => { await store(p, 'openDoctor', true); await p.waitForSelector('.doc-item', { timeout: 15_000 }) } },
  { name: 'panel-aenderungen', run: async (p) => { await finishedRun(p); await store(p, 'togglePanel', 'changes'); await p.waitForTimeout(600) } },
  { name: 'panel-terminal-hell', light: true, run: async (p) => { await finishedRun(p); await store(p, 'togglePanel', 'terminal') } },
  { name: 'neuigkeiten-zeichen', run: ungelesen },
  { name: 'neuigkeiten-zeichen-schmal', size: [900, 700], run: ungelesen },
  { name: 'neuigkeiten', run: neues },
  { name: 'neuigkeiten-hell', light: true, run: neues },
  { name: 'neuigkeiten-aelter', run: async (p) => { await neues(p); await p.click('.news-zeile.haupt'); await p.fill('.news-suche input', 'cache'); await p.waitForTimeout(300); await p.evaluate(() => document.querySelector('.news-suche').scrollIntoView()) } },
  { name: 'neuigkeiten-einstellung-hell', light: true, run: (p) => store(p, 'openSettings', true, 'feld:block:neuigkeiten') },
  { name: 'nutzung', run: (p) => p.evaluate(() => import('/src/state/zahlen.ts').then((z) => z.openAnalyse(undefined, 'alles'))) },
  { name: 'schmal', size: [1000, 700], run: finishedRun },
  // Projekte mit mehreren Ordnern (dieselben erfundenen Projekte wie in docs/design/entwurf.html)
  { name: 'ordner-leiste', run: async (p) => { await wetter(p); await p.click('.leiste .plus2'); await p.waitForSelector('.ow .oz') } },
  { name: 'ordner-projekt-hell', light: true, run: async (p) => { await wetter(p); await ordner(p, 'projektFenster', 'C:\\Projekte\\wetter-app'); await p.waitForSelector('.dlg') } },
  { name: 'ordner-frage', run: async (p) => { await wetter(p); await store(p, 'send', 'Nimm die Farben aus unserem design-system.'); await p.waitForSelector('.ordner-frage', { timeout: 15_000 }) } },
  { name: 'ordner-baum-datei', run: async (p) => { await wetter(p); await ordner(p, 'dazu', [{ path: 'C:\\Projekte\\design-system' }]); await store(p, 'openFile', 'src/zeit.ts'); await store(p, 'revealInTree', 'src/zeit.ts'); await p.waitForSelector('.datei .dif'); await p.waitForTimeout(600) } },
  // Eingabefeld: Menüs, kleine Fenster der Statuszeile, langer Text, Karten, Suche
  { name: 'eingabe-plus', run: async (p) => { await demo(p); await p.click('.box .ib') } },
  { name: 'eingabe-modus', light: true, run: async (p) => { await demo(p); await p.click('.box .pl >> nth=0') } },
  { name: 'eingabe-tempo', run: async (p) => { await demo(p); await p.click('.stat button >> nth=0') } },
  { name: 'eingabe-cache', light: true, run: async (p) => { await demo(p); await p.click('.stat button >> nth=1') } },
  { name: 'eingabe-kontext', run: async (p) => { await demo(p); await p.click('.stat button >> nth=2') } },
  { name: 'eingabe-lang', run: async (p) => { await demo(p); await p.fill('.composer textarea', LANG); await p.waitForTimeout(300) } },
  { name: 'eingabe-klein', light: true, run: async (p) => { await demo(p); await p.fill('.composer textarea', LANG); await p.waitForTimeout(200); await p.click('.feld-pfeil'); await p.waitForTimeout(400) } },
  { name: 'eingabe-laeuft', run: async (p) => { await store(p, 'send', ASK); await p.waitForSelector('.stg'); await p.waitForTimeout(1500); await p.click('.stg-zeile'); await p.fill('.composer textarea', 'Nimm bitte auch negative Zahlen'); await p.click('.go-mehr') } },
  { name: 'eingabe-freigabe', light: true, run: async (p) => { await store(p, 'setMode', 'manual'); await store(p, 'send', ASK); await p.waitForSelector('.karte.freigabe', { timeout: 15_000 }); await p.waitForTimeout(300) } },
  { name: 'eingabe-befehle', run: async (p) => { await demo(p); await p.fill('.composer textarea', '/') } },
  { name: 'eingabe-suche', run: async (p) => { await demo(p); await p.keyboard.press('Control+f'); await p.waitForTimeout(200); await p.keyboard.type('Stunden'); await p.waitForTimeout(400) } },
  // Aufbau: Leisten, Seitenfenster, Dateibaum, schmale Fenster
  { name: 'seitenfenster-ordner', run: async (p) => { await store(p, 'openPanel', 'vorschau'); await store(p, 'toggleTree', true); await p.waitForTimeout(500) } },
  { name: 'leisten-zu', run: async (p) => { await p.keyboard.press('Control+b'); await p.waitForTimeout(400) } },
  { name: 'projekt-zu', light: true, run: async (p) => { await p.click('.pj >> nth=0'); await p.waitForTimeout(400) } },
  { name: 'server-aus', run: async (p) => { await p.evaluate(() => import('/src/state/store.ts').then((st) => { st.setStateForTests({ serverStatus: { state: 'stopped', managedByForge: false, pid: null, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: null } }) })); await p.click('.srv-zeile') } },
  { name: 'schmal-seitenfenster', size: [1000, 700], run: async (p) => { await store(p, 'openPanel', 'aenderungen'); await store(p, 'toggleTree', true); await p.waitForTimeout(500) } },
  // Einzelne Forge.exe unter Windows: Angebot, sich fest zu installieren (Karte und Zeile in den Einstellungen), Laden, Fehler
  { name: 'umzug-karte', run: async (p) => { await umzug(p, {}); await p.click('.tb-update') } },
  { name: 'umzug-laedt-hell', light: true, run: async (p) => { await umzug(p, { phase: 'downloading', progress: { received: 34e6, total: 93e6 }, umzug: { anbieten: true, laeuft: true } }); await p.click('.tb-update') } },
  { name: 'umzug-einstellungen', run: async (p) => { await umzug(p, {}); await store(p, 'openSettings', true, 'updates'); await p.waitForTimeout(400) } },
  { name: 'umzug-fehler-hell', light: true, run: async (p) => { await umzug(p, { phase: 'error', lastResult: 'fehler', message: 'Die Installation hat nicht geklappt – Forge läuft unverändert weiter. Du kannst es noch einmal versuchen.', umzug: { anbieten: false } }); await store(p, 'openSettings', true, 'updates'); await p.waitForTimeout(400) } },
  // Chats ordnen und benennen: Plus am Projekt, neuer Chat obenauf, „Mehr (12)“, Titel wechselt gerade
  { name: 'liste-plus', run: (p) => p.hover('.pjw >> nth=1') },
  { name: 'liste-neuer-chat', run: async (p) => { await viele(p); await p.hover('.pjw >> nth=2'); await p.click('.pjw >> nth=2 >> .hpl') } },
  { name: 'liste-mehr-hell', light: true, run: async (p) => { await viele(p); await p.hover('.sb-mehr >> nth=0') } },
  { name: 'titel-wechsel', run: titelNeu },
  { name: 'titel-wechsel-hell', light: true, run: titelNeu },
  // Schritt-Zeilen: alle Arten zu und offen, laufender Befehl mit Live-Ausgabe, Bild gross, Seitenfenster Änderungen
  { name: 'schritte', run: (p) => demoChat(p, 'demo-zeitumstellung') },
  { name: 'schritte-offen', size: [1440, 3200], run: (p) => demoChat(p, 'demo-zeitumstellung', true) },
  { name: 'schritte-offen-hell', light: true, size: [1440, 3200], run: (p) => demoChat(p, 'demo-wochendiagramm', true) },
  { name: 'schritte-laeuft', run: async (p) => { await demoChat(p, 'demo-zeitumstellung'); await store(p, 'send', 'Lauf abspielen'); await p.click('.schritt.now[data-schritt=run_command]', { timeout: 20_000 }); await p.waitForTimeout(3000) } },
  { name: 'schritte-bild', run: async (p) => { await demoChat(p, 'demo-zeitumstellung', true); await p.click('.chat-inner .shot >> nth=0') } },
  { name: 'schritte-aenderungen', run: async (p) => { await demoChat(p, 'demo-zeitumstellung'); await store(p, 'openPanel', 'aenderungen'); await p.waitForTimeout(500); await p.click('.aend .file > button >> nth=0') } },
  { name: 'zitat-leiste', run: (p) => zitieren(p, 'leiste') },
  { name: 'zitat-blase-hell', light: true, run: (p) => zitieren(p, 'blase') },
  { name: 'zitat-karte', run: (p) => zitieren(p, 'karte') },
  { name: 'zitat-nachricht-hell', light: true, run: (p) => zitieren(p, 'nachricht') },
  { name: 'hintergrund', run: async (p) => { await demoChat(p, 'demo-zeitumstellung'); await store(p, 'openPanel', 'hintergrund'); await p.click('.job-kopf >> nth=0'); await p.waitForTimeout(300) } },
  { name: 'analyse', run: async (p) => { await demoChat(p, 'demo-zeitumstellung'); await store(p, 'openPanel', 'analyse'); await p.waitForTimeout(300) } },
  { name: 'analyse-hell', light: true, run: async (p) => { await demoChat(p, 'demo-zeitumstellung'); await store(p, 'openPanel', 'analyse'); await p.waitForTimeout(300) } },
  { name: 'kopplung', run: koppelFrage },
  { name: 'kopplung-hell', light: true, run: koppelFrage },
  { name: 'schublade', size: [760, 650], run: async (p) => { await p.keyboard.press('Control+b'); await p.waitForTimeout(400) } }
]

let chromium
try { ({ chromium } = createRequire(import.meta.url)('playwright')) } catch {
  console.error('Playwright fehlt. Einmalig installieren: npm i -g playwright && npx playwright install chromium (unter Linux ggf. NODE_PATH="$(npm root -g)" setzen).')
  process.exit(1)
}

const cacheDir = join(tmpdir(), `forge-ui-shots-${process.pid}`)
const server = await createServer({
  configFile: false,
  root: join(root, 'src/renderer'),
  cacheDir,
  logLevel: 'error',
  define: { __FORGE_VERSION__: '"0.1.0"', __FORGE_COMMIT__: '"bilder"', __FORGE_BUILT_AT__: '"2026-01-01"', __FORGE_BUILD__: '1', __FORGE_SHA__: '"bilder"' },
  resolve: { alias: { '@renderer': join(root, 'src/renderer/src'), '@core': join(root, 'src/core'), ...(existsSync(join(root, 'node_modules/gsap')) ? {} : { gsap: join(root, 'mobile/node_modules/gsap') }) } }, // gsap: siehe vitest.config.ts
  plugins: [react()],
  server: { host: '127.0.0.1', port: 0 }
})
await server.listen()
const url = server.resolvedUrls?.local[0] ?? `http://127.0.0.1:${server.httpServer.address().port}/`
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] })
mkdirSync(out, { recursive: true })
let bad = 0
try {
  for (const [i, s] of SCENES.entries()) {
    if (only && !only.includes(s.name)) continue
    const [width, height] = opt('groesse')?.split('x').map(Number) ?? s.size ?? [1440, 900]
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => { if (!/^(data|blob):/.test(r.url()) && !r.url().startsWith(url)) errors.push(`Anfrage nach aussen: ${r.url()}`) })
    try {
      await page.goto(url)
      await page.waitForSelector('.composer textarea', { timeout: 30_000 })
      if (s.light || allLight) await page.evaluate(() => import('/src/state/store.ts').then((st) => { const e = st.getState().settings; return st.saveSettings({ ...e, ui: { ...e.ui, theme: 'light' } }) }))
      await page.waitForTimeout(300)
      await s.run(page)
      await page.waitForTimeout(500)
    } catch (e) { errors.push(String(e.message).split('\n')[0]) }
    const file = join(out, `${String(i + 1).padStart(2, '0')}-${s.name}.png`)
    await page.screenshot({ path: file })
    await page.close()
    if (errors.length) bad++
    console.log(`${errors.length ? 'FEHLER' : 'ok    '} ${file}${errors.length ? `  ${[...new Set(errors)].slice(0, 3).join(' | ')}` : ''}`)
  }
} finally {
  await browser.close()
  await server.close()
  rmSync(cacheDir, { recursive: true, force: true })
}
process.exit(bad ? 1 : 0)
