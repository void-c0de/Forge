// Pruefung der Vorschau im gebauten Electron, zweiter Teil (nur Tests, FORGE_E2E_CONFIG mit probe: 'vorschau-rest' bzw. 'vorschau-server';
// test/w74-vorschau-rest-e2e.test.ts): Hinweise und Fragen der Seite, eingebettete Seiten, Ausschnitt und eigenes Bild an der Notiz, Notiz zu
// markiertem Text und waehrend ein Auftrag laeuft, Punkte durch Befehle, echter Entwicklungsserver, Ruhe. Misst nur; bewertet wird im Test.
import { app, BrowserWindow, webContents } from 'electron'
import { sleep, vorschauHelfer } from './e2e-vorschau'
import { gastVon } from './preview-guard'

export type Cfg = { cwd: string; screenshotDir?: string; server?: { url: string; stelle: string } }
export type Fertig = (status: number, result: unknown) => void
const LETZTE = "window.__forgeTest.getState().runs[0]"
const FERTIG = `['success','error','aborted','incomplete'].includes(${LETZTE}?.status)`

/** Alles, was beide Pruefungen brauchen. */
export function mehr(win: BrowserWindow, cfg: Cfg) { // eslint-disable-line @typescript-eslint/explicit-function-return-type
  const h = vorschauHelfer(win, cfg)
  const zeile = (): Promise<string> => h.js(`document.querySelector('.pv-m')?.innerText ?? ''`)
  const pfeil = async (): Promise<void> => { await h.taste('C', ['control', 'shift']) }
  /** Mitte eines Elements IN einer eingebetteten Seite, in Fenster-Pixeln. */
  const imRahmen = async (rahmen: string, sel: string): Promise<{ x: number; y: number; w: number; h: number }> => {
    const f = await h.inSeite(rahmen)
    const r = await h.gast<{ x: number; y: number; w: number; h: number; l: number; t: number }>(`(() => { const f = document.querySelector(${JSON.stringify(rahmen)}); const b = f.contentDocument.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, l: f.clientLeft, t: f.clientTop } })()`)
    return { x: f.x + r.l + r.x, y: f.y + r.t + r.y, w: r.w, h: r.h }
  }
  const zeigeAuf = async (p: { x: number; y: number; w: number; h: number }): Promise<{ name: string; x: number; y: number; w: number; h: number }> => {
    await pfeil(); await h.bis("document.querySelector('.av')")
    await h.maus('mouseMove', p.x + 6, p.y + p.h / 2); await h.maus('mouseMove', p.x + 9, p.y + p.h / 2)
    await h.bis("document.querySelector('.hl span')")
    return h.js(`(() => { const e = document.querySelector('.hl'); const b = e.getBoundingClientRect(); return { name: e.textContent, x: b.left + 5, y: b.top + 5, w: b.width - 10, h: b.height - 10 } })()`)
  }
  const klickAuf = async (p: { x: number; y: number; w: number; h: number }): Promise<void> => { await h.maus('mouseDown', p.x + 9, p.y + p.h / 2); await h.maus('mouseUp', p.x + 9, p.y + p.h / 2); await h.bis("document.activeElement?.closest('.nb')") }
  const pins = (): Promise<string[]> => h.js(`[...document.querySelectorAll('.nl .pin')].map((p) => p.dataset.notiz + ':' + p.className.replace('pin ', ''))`)
  const auftragFertig = async (n0: number): Promise<void> => { await h.bis(`window.__forgeTest.getState().runs.length > ${n0} && ${FERTIG}`, 40_000) }
  const runs = (): Promise<number> => h.js('window.__forgeTest.getState().runs.length')
  const start = async (): Promise<void> => {
    win.setSize(1500, 900)
    await h.bis("window.__forgeTest && document.querySelector('.app')")
    await h.js(`window.__forgeTest.newSession(${JSON.stringify(cfg.cwd)}); 1`)
  }
  const fehlschlag = async (e: unknown, out: object, finish: Fertig): Promise<void> => {
    await h.bild('fehler').catch(() => undefined)
    finish(1, { error: (e as Error).message, ...out, zustand: await h.js(`JSON.stringify({ zeile: document.querySelector('.pv-m')?.innerText, pins: [...document.querySelectorAll('.pin')].map((p) => p.className), runs: window.__forgeTest?.getState().runs.map((r) => r.status + ':' + (r.endMessage || '')), toasts: window.__forgeTest?.getState().toasts.map((t) => t.text) })`).catch(() => '') })
  }
  return { ...h, zeile, pfeil, imRahmen, zeigeAuf, klickAuf, pins, auftragFertig, runs, start, fehlschlag }
}

export async function runVorschauRest(win: BrowserWindow, cfg: Cfg, finish: Fertig): Promise<void> {
  const out: Record<string, unknown> = {}
  const t = mehr(win, cfg)
  const { js, bis, gast, bisGast, bild, maus, klick, tippe, taste, datei, senden, inSeite } = t
  try {
    await t.start()
    await senden('Baue eine Seite mit einer eingebetteten')
    await bis("document.querySelector('.pv-seite')")
    await bisGast("document.querySelector('iframe')?.contentDocument?.querySelector('h2')")
    await sleep(300)
    const fenster = BrowserWindow.getAllWindows().length
    const konsole: string[] = []
    const horch = (): void => { gastVon(win.webContents)?.on('console-message', (e) => { if (e.level === 'error') konsole.push(`${e.message} (${e.sourceId}:${e.lineNumber})`) }) }
    horch()
    out['konsole'] = konsole
    // ---- 1. Hinweise und Fragen ----
    await js(`document.querySelector('.composer textarea, textarea').focus(); 1`)
    out['alert'] = { weiter: await gast(`(() => { const t = Date.now(); alert('Gespeichert'); return Date.now() - t < 400 })()`), zeile: (await bis("document.querySelector('.pv-m')"), await t.zeile()), fokus: await js('document.activeElement.tagName') }
    await bild('alert')
    await gast(`setTimeout(() => { window.antwort = confirm('Wirklich alles löschen?\\nDas lässt sich nicht zurücknehmen.') }, 0); 1`)
    await bis("document.querySelector('.pv-m.frage')")
    const confirmZeile = await js<string>(`document.querySelector('.pv-m.frage').innerText`)
    await sleep(300); await bild('confirm')
    // die Seite steht, Forge nicht
    out['waehrendFrage'] = { forge: await js('1 + 1'), fokus: await js('document.activeElement.tagName') }
    await klick('.pv-m.frage .ja')
    await bisGast("window.antwort === true")
    out['confirm'] = { zeile: confirmZeile, weg: await js(`!document.querySelector('.pv-m.frage')`) }
    await gast(`setTimeout(() => { window.antwort = confirm('Noch eins?') }, 0); 1`)
    await bis("document.querySelector('.pv-m.frage')")
    await klick('.pv-kn .sbtn')
    await bisGast("window.antwort === false")
    await gast(`setTimeout(() => { window.antwort = prompt('Wie heißt du?', 'Vorgabe') }, 0); 1`)
    await bis("document.querySelector('.pv-ein')")
    out['prompt'] = { vorgabe: await js(`document.querySelector('.pv-ein').value`), oft: await js(`document.querySelector('.pv-m.frage').innerText`) }
    await js(`document.querySelector('.pv-ein').focus(); document.querySelector('.pv-ein').select(); 1`)
    await tippe('Käthe'); await bild('prompt'); await taste('Return')
    await bisGast("window.antwort === 'Käthe'")
    // aus der eingebetteten Seite
    await gast(`document.querySelector('iframe').contentWindow.setTimeout('parent.antwort = confirm("Von innen?")', 0); 1`)
    await bis("/Von innen/.test(document.querySelector('.pv-m.frage')?.innerText ?? '')")
    // Neuladen, waehrend die Seite wartet: geht sofort
    const t0 = Date.now()
    await klick('.url .icon-btn[aria-label="Neu laden"]')
    await bisGast("window.antwort === undefined && document.readyState === 'complete'", 6000)
    out['neuLaden'] = { ms: Date.now() - t0, frage: await js(`!!document.querySelector('.pv-m.frage')`) }
    // Dauerfeuer: Forge bleibt bedienbar, die Fragen lassen sich abstellen
    await gast(`setTimeout(() => { for (let i = 0; i < 40; i++) alert('Nummer ' + i); window.durch = 0; while (window.durch < 30) { confirm('Noch einmal?'); window.durch++ } }, 0); 1`)
    let laengste = 0
    for (let i = 0; i < 20; i++) { const a = Date.now(); await js('1'); laengste = Math.max(laengste, Date.now() - a); await sleep(25) }
    for (let i = 0; i < 3; i++) { await bis("document.querySelector('.pv-m.frage')", 20_000); if (i < 2) { await klick('.pv-kn .sbtn'); await sleep(450) } }
    out['dauerfeuer'] = { laengste, knopf: await js(`document.querySelector('.pv-kn').innerText`) }
    await js(`[...document.querySelectorAll('.pv-kn .sbtn')].find((b) => /Nicht mehr/.test(b.textContent)).click(); 1`)
    await bisGast('window.durch === 30', 20_000)
    out['stumm'] = await js(`!document.querySelector('.pv-m.frage')`)
    await gast(`setTimeout(() => { print(); window.close() }, 0); 1`)
    await bis("/drucken/.test(document.querySelector('.pv-m')?.innerText ?? '')")
    out['drucken'] = await t.zeile()
    out['fenster'] = BrowserWindow.getAllWindows().length - fenster
    out['nochDa'] = await gast(`!!document.querySelector('h1')`)
    await klick('.pv-m .icon-btn')
    // auf Umwegen schliesst sie sich doch: Satz statt leerer Flaeche, „Neu laden“ holt sie zurueck
    await gast(`setTimeout(() => { const f = document.createElement('iframe'); document.body.append(f); frames[frames.length - 1].close.call(window) }, 0); 1`)
    await bis("/geschlossen/.test(document.querySelector('.pv-satz')?.innerText ?? '')")
    await klick('.pv-satz .sbtn')
    await bis("!document.querySelector('.pv-satz')")
    await bisGast("document.querySelector('h1')")
    horch()
    // ---- 2. Zeigen in der eingebetteten Seite ----
    await klick('.url .icon-btn[aria-label="Neu laden"]')
    await bisGast("document.querySelector('iframe')?.contentDocument?.querySelector('h2')")
    await sleep(400)
    const h2 = await t.imRahmen('iframe.karte', 'h2')
    const hl = await t.zeigeAuf(h2)
    out['rahmen'] = { name: hl.name, passt: Math.abs(hl.x - h2.x) < 3 && Math.abs(hl.y - h2.y) < 3 && Math.abs(hl.w - h2.w) < 4 }
    await bild('eingebettet')
    await t.klickAuf(h2)
    await tippe('Größer bitte')
    // ---- 3. eigenes Bild an derselben Notiz (wie aus der Zwischenablage) ----
    await js(`(async () => { const c = new OffscreenCanvas(60, 40); const x = c.getContext('2d'); x.fillStyle = 'green'; x.fillRect(0, 0, 60, 40); const f = new File([await c.convertToBlob({ type: 'image/png' })], 'Vorlage.png', { type: 'image/png' }); const d = new DataTransfer(); d.items.add(f); document.querySelector('.nb textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()`)
    await bis("document.querySelector('.nb .ni img')")
    await sleep(500)
    await bild('notiz-bild')
    let n0 = await t.runs()
    await taste('Return')
    await bis("document.querySelector('.nl .pin.fertig')", 40_000)
    await t.auftragFertig(n0)
    out['notizRahmen'] = await js(`document.querySelector('.bubble.no').innerText`)
    await bisGast("document.querySelector('iframe').contentDocument?.querySelector('h2') && getComputedStyle(document.querySelector('iframe').contentDocument.querySelector('h2')).fontSize === '40px'")
    await sleep(400)
    // Marke folgt, wenn in der eingebetteten Seite gerollt wird
    const pin = (): Promise<{ x: number; y: number }> => js(`(() => { const b = document.querySelector('.nl .pin').getBoundingClientRect(); return { x: b.left, y: b.top } })()`)
    const p0 = await pin()
    await gast(`document.querySelector('iframe').contentWindow.scrollTo(0, 30); 1`)
    await sleep(350)
    out['markeRollt'] = Math.round((await pin()).y - p0.y)
    await gast(`document.querySelector('iframe').contentWindow.scrollTo(0, 0); 1`)
    // ---- 4. markierter Text ----
    await gast(`(() => { const p = document.querySelector('p.satz').firstChild; const r = document.createRange(); r.setStart(p, 4); r.setEnd(p, 14); getSelection().removeAllRanges(); getSelection().addRange(r); return 1 })()`)
    await t.pfeil()
    await bis("document.activeElement?.closest('.nb')")
    out['markiert'] = { name: await js(`document.querySelector('.nb .nt').textContent`) }
    await bild('markiert')
    await tippe('Anders formulieren')
    n0 = await t.runs()
    await taste('Return')
    await bis("document.querySelectorAll('.nl .pin.fertig').length === 2", 40_000)
    await t.auftragFertig(n0)
    await bisGast("/neuer Satz/.test(document.querySelector('p.satz').textContent)")
    await sleep(300)
    out['markiert'] = { ...(out['markiert'] as object), pins: await t.pins() }
    // ---- 5. Notiz, waehrend ein Auftrag laeuft ----
    n0 = await t.runs()
    await js(`window.__forgeTest.send('Etwas, das dauert'); 1`)
    await bis(`${LETZTE}?.status === 'running' && window.__forgeTest.getState().runs.length > ${n0}`)
    await sleep(500)
    const h1 = await inSeite('h1')
    await t.zeigeAuf(h1); await t.klickAuf(h1); await tippe('Rot bitte'); await taste('Return')
    await bis("document.querySelector('.nl .pin[data-notiz=\"3\"]')")
    const gleich = await t.pins()
    await bis("document.querySelector('.nl .pin.arbeitet[data-notiz=\"3\"]')", 30_000)
    const auftraege = (await t.runs()) - n0
    await bild('waehrend')
    await bis("document.querySelector('.nl .pin.fertig[data-notiz=\"3\"]')", 40_000)
    await bis(FERTIG, 20_000)
    await bisGast("getComputedStyle(document.querySelector('h1')).color === 'rgb(255, 0, 0)'")
    out['waehrend'] = { gleich, auftraege, faden: (await klick('.nl .pin[data-notiz="3"]'), await bis("document.querySelector('.nth')"), await js(`document.querySelector('.nth').innerText`)) }
    await bild('waehrend-faden')
    await taste('Escape')
    // ---- 6. Punkt durch einen Befehl ----
    const punkte = await js<number>(`document.querySelectorAll('.tw i').length`)
    await senden('Ersetze die Farbe mit einem Befehl')
    await bisGast("getComputedStyle(document.querySelector('h1')).color === 'rgb(0, 128, 0)'")
    await bis(`document.querySelectorAll('.tw i').length > ${punkte}`)
    const waehle = async (i: number): Promise<void> => { await js(`(() => { const g = document.querySelector('.tw input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(g, '${i}'); g.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`) }
    const max = await js<number>(`Number(document.querySelector('.tw input').max)`)
    await waehle(max - 1)
    await bisGast(`document.querySelector('h1') && getComputedStyle(document.querySelector('h1')).color === 'rgb(255, 0, 0)'`)
    const davor = await js<string>(`document.querySelector('.tn').textContent`)
    await waehle(max)
    await sleep(300)
    out['befehl'] = { neu: max + 1 - punkte, davor, datei: /green/.test(datei('stil.css')), namen: await js(`JSON.stringify((await window.forge.vorschau.stand(window.__forgeTest.getState().session.id)).punkte.map((p) => p.t))`.replace(/^JSON/, '(async () => JSON') + ')()') }
    await maus('mouseMove', 5, 5)
    // ---- 7. Ruhe: Reiter zu, wieder da, entladen ----
    await gast(`window.merkmal = 7; window.takt = 0; setInterval(() => window.takt++, 10); 1`)
    const id = gastVon(win.webContents)!.id
    await klick('[data-tab="aenderungen"]')
    await sleep(200)
    out['ruhe'] = { lebt: !webContents.fromId(id)?.isDestroyed() }
    await klick('[data-tab="vorschau"]')
    await sleep(300)
    out['ruhe'] = { ...(out['ruhe'] as object), gleich: gastVon(win.webContents)?.id === id, merkmal: await gast('window.merkmal') }
    await klick('[data-tab="aenderungen"]')
    await sleep(6500) // angehalten
    await klick('[data-tab="vorschau"]')
    await sleep(500)
    const takt = await gast<number>('window.takt')
    await sleep(300)
    out['ruhe'] = { ...(out['ruhe'] as object), nochmal: await gast('window.merkmal'), takt, laeuftWieder: (await gast<number>('window.takt')) > takt }
    finish(0, out)
  } catch (e) { await t.fehlschlag(e, out, finish) }
}

/** Echter Entwicklungsserver (Vite): das Modell startet ihn, die Seite kommt von selbst, laedt sich selbst nach, die Notiz kennt die Quelle. */
export async function runVorschauServer(win: BrowserWindow, cfg: Cfg, finish: Fertig): Promise<void> {
  const out: Record<string, unknown> = {}
  const t = mehr(win, cfg)
  const { js, bis, gast, bisGast, bild, tippe, taste, senden, inSeite } = t
  try {
    await t.start()
    await senden('Starte den Entwicklungsserver')
    await bis("document.querySelector('.pv-seite')", 20_000)
    await bisGast("document.querySelector('h1')", 20_000)
    await sleep(500)
    out['adresse'] = await js(`document.querySelector('.adr').value`)
    // Merkmal ueberlebt, wenn die Seite sich selbst nachlaedt statt ganz neu zu laden
    await gast('window.merkmal = 7; 1')
    const p = await inSeite(cfg.server!.stelle)
    out['name'] = (await t.zeigeAuf(p)).name
    await t.klickAuf(p)
    await tippe('Bitte anders')
    const n0 = await t.runs()
    await taste('Return')
    await bis("document.querySelector('.nl .pin.fertig')", 40_000)
    await t.auftragFertig(n0)
    await bisGast("/Neuer Titel/.test(document.querySelector('h1').textContent)", 10_000)
    await sleep(600)
    out['nachgeladen'] = { merkmal: await gast('window.merkmal ?? null'), pins: await t.pins(), marke: await js(`(() => { const p = document.querySelector('.nl .pin').getBoundingClientRect(); return p.width > 0 })()`) }
    await sleep(1800) // Bild vom neuen Stand
    out['punkte'] = await js(`(async () => JSON.stringify((await window.forge.vorschau.stand(window.__forgeTest.getState().session.id)).punkte))()`)
    await bild('server-nachgeladen')
    finish(0, out)
  } catch (e) { await t.fehlschlag(e, out, finish) }
}

/** Was eine lebhafte Seite kostet, wenn man sie sieht, und wenn nicht (scripts/leistung.mjs). Rechenzeit je Prozess in ms je Sekunde. */
export async function runVorschauLeistung(win: BrowserWindow, cfg: Cfg, finish: Fertig): Promise<void> {
  const t = mehr(win, cfg)
  const werte: Record<string, unknown>[] = []
  const oeffne = async (seite: string): Promise<void> => {
    await t.js(`(async () => { const s = window.__forgeTest.getState().session; await window.forge.vorschau.oeffne({ sessionId: s.id, adresse: '${seite}.html' }); return 1 })()`)
    await sleep(500)
    if ((await t.js('window.__forgeTest.getState().panel')) !== 'vorschau') await t.klick('.tb[aria-label="Vorschau"]')
    await t.bisGast(`document.title.toLowerCase() === '${seite}'`)
  }
  const takte = async (): Promise<number | null> => Promise.race([t.gast<number>('window.n ?? 0').catch(() => null), sleep(800).then(() => null)])
  const messe = async (name: string, sek = 6): Promise<void> => {
    const g = gastVon(win.webContents)
    const pid = g?.getOSProcessId() ?? -1
    const stand = (): Electron.ProcessMetric[] => app.getAppMetrics()
    const v = stand(); const a = Date.now()
    await sleep(sek * 1000)
    const n = stand(); const s = (Date.now() - a) / 1000
    const je = (f: (p: Electron.ProcessMetric) => boolean): number => { const sum = (l: Electron.ProcessMetric[]): number => l.filter(f).reduce((x, p) => x + (p.cpu.cumulativeCPUUsage ?? 0), 0); return Math.round(((sum(n) - sum(v)) * 10_000) / s) / 10 }
    werte.push({ name, seite: je((p) => p.pid === pid), seiteMB: Math.round((n.find((p) => p.pid === pid)?.memory.workingSetSize ?? 0) / 1024), fenster: je((p) => p.type === 'Tab' && p.pid !== pid), haupt: je((p) => p.type === 'Browser'), grafik: je((p) => p.type === 'GPU') })
  }
  try {
    await t.start()
    await t.js(`(async () => { const s = await window.forge.sessions.create({ cwd: ${JSON.stringify(cfg.cwd)}, mode: 'auto' }); await window.__forgeTest.openSession(s.id); return 1 })()`)
    await sleep(8000)
    await messe('ohne Vorschau')
    await oeffne('still'); await sleep(4000)
    await messe('stille Seite offen')
    await oeffne('lebhaft'); await sleep(2000)
    await messe('lebhafte Seite offen')
    await t.klick('[data-tab="aenderungen"]'); await sleep(6500)
    await messe('Reiter zu, angehalten')
    await t.klick('[data-tab="vorschau"]'); await sleep(1000)
    const da = await takte()
    win.hide(); await sleep(6500)
    await messe('Fenster weg, angehalten')
    win.show(); await sleep(1000)
    const wieder = await takte()
    await t.klick('[data-tab="aenderungen"]'); await sleep(62_000)
    await messe('nach einer Minute entladen')
    finish(0, { werte, weiter: da !== null && wieder !== null && wieder > da, weg: gastVon(win.webContents) === null })
  } catch (e) { await t.fehlschlag(e, { werte }, finish) }
}
