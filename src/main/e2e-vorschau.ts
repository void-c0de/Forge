// Pruefung der Vorschau im gebauten Electron (nur Tests, FORGE_E2E_CONFIG mit probe: 'vorschau'; test/w74-vorschau-e2e.test.ts). Echte
// Maus- und Tasten-Ereignisse, echtes <webview>, erfundene Seiten: von selbst oeffnen, Sperren, Zeigen und ändern, Zeitleiste, „Ab hier weiter“,
// weiterlaufender Entwicklungsserver. Misst nur und meldet; bewertet wird im Test.
import type { BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gastVon } from './preview-guard'

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** Echte Bedienung des Fensters fuer die Pruefungen der Vorschau. */
export function vorschauHelfer(win: BrowserWindow, cfg: { cwd: string; screenshotDir?: string }) { // eslint-disable-line @typescript-eslint/explicit-function-return-type
  const js = async <T,>(code: string): Promise<T> => (await win.webContents.executeJavaScript(code, true)) as T
  const bis = async (cond: string, ms = 15_000): Promise<void> => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) { if (await js<boolean>(`!!(${cond})`)) return; await sleep(40) }
    throw new Error(`Zeit abgelaufen: ${cond}`)
  }
  const gast = async <T,>(code: string): Promise<T> => { const g = gastVon(win.webContents); if (!g) throw new Error('keine Seite'); return (await g.executeJavaScript(code, true)) as T }
  const bisGast = async (cond: string, ms = 10_000): Promise<void> => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) { if (await gast<boolean>(`!!(${cond})`).catch(() => false)) return; await sleep(40) }
    throw new Error(`Zeit abgelaufen (Seite): ${cond}`)
  }
  const bild = async (name: string): Promise<void> => { if (cfg.screenshotDir) writeFileSync(join(cfg.screenshotDir, `${name}.png`), (await win.webContents.capturePage()).toPNG()) }
  const wc = win.webContents
  const maus = async (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number): Promise<void> => { wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) } as Electron.MouseInputEvent); await sleep(40) }
  const klick = async (sel: string): Promise<void> => {
    const r = await js<{ x: number; y: number }>(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
    await maus('mouseMove', r.x, r.y); await maus('mouseDown', r.x, r.y); await maus('mouseUp', r.x, r.y)
  }
  const tippe = async (t: string): Promise<void> => { await wc.insertText(t); await sleep(30) }
  const taste = async (keyCode: string, modifiers: Electron.InputEvent['modifiers'] = []): Promise<void> => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode, modifiers }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await sleep(60) }
  const datei = (n: string): string => { try { return readFileSync(join(cfg.cwd, n), 'utf8') } catch { return '(weg)' } }
  const senden = async (text: string): Promise<void> => {
    const n = await js<number>('window.__forgeTest.getState().runs.length')
    await js(`window.__forgeTest.send(${JSON.stringify(text)}); 1`)
    await bis(`window.__forgeTest.getState().runs.length > ${n} && ['success','error','aborted','incomplete'].includes(window.__forgeTest.getState().runs[0].status)`, 40_000)
  }
  /** Mitte eines Elements der Seite in Fenster-Pixeln. */
  const inSeite = async (sel: string): Promise<{ x: number; y: number; w: number; h: number }> => {
    const f = await js<{ x: number; y: number; w: number }>(`(() => { const b = document.querySelector('.pv-seite').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width } })()`)
    const r = await gast<{ x: number; y: number; w: number; h: number; vw: number }>(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, vw: innerWidth } })()`)
    const z = f.w / r.vw
    return { x: f.x + r.x * z, y: f.y + r.y * z, w: r.w * z, h: r.h * z }
  }
  return { js, bis, gast, bisGast, bild, maus, klick, tippe, taste, datei, senden, inSeite, wc }
}

export async function runVorschauProbe(win: BrowserWindow, cfg: { cwd: string; screenshotDir?: string }, finish: (status: number, result: unknown) => void): Promise<void> {
  const out: Record<string, unknown> = {}
  const { js, bis, gast, bisGast, bild, maus, klick, tippe, taste, datei, senden, inSeite } = vorschauHelfer(win, cfg)
  try {
    win.setSize(1500, 900)
    await bis("window.__forgeTest && document.querySelector('.app')")
    await js(`window.__forgeTest.newSession(${JSON.stringify(cfg.cwd)}); 1`)
    // ---- 1. baut eine Seite: die Vorschau oeffnet sich von selbst, die Schreibmarke bleibt im Eingabefeld ----
    await js(`document.querySelector('.composer textarea, textarea').focus(); 1`)
    await senden('Baue eine kleine Seite')
    await bis("document.querySelector('.pv-seite')")
    await bisGast("document.querySelector('h1')")
    await sleep(400)
    out['selbst'] = await js(`({ panel: window.__forgeTest.getState().panel, adresse: document.querySelector('.adr').value, fokus: document.activeElement.tagName, punkte: document.querySelectorAll('.tw i').length })`)
    // ---- 2. was die Seite nicht darf ----
    out['seite'] = await gast(`(async () => {
      const f = (u, o) => fetch(u, o).then((r) => r.status + '', (e) => 'gesperrt')
      return {
        node: typeof require + typeof process + typeof module, forge: typeof window.forge, electron: typeof window.electron, eltern: window.parent === window,
        zeiger: typeof window.starteZeiger, draussen: await f('https://example.com/', { mode: 'no-cors' }), heimnetz: await f('http://192.168.178.1/', { mode: 'no-cors' }),
        env: await f('/.env'), raus: await f('/..%2f..%2fgeheim.txt'), datei: await f('file:///etc/hostname'), popup: String(window.open('https://example.com/popup')),
        ws: await new Promise((ok) => { try { const w = new WebSocket('wss://example.com/'); w.onerror = () => ok('gesperrt'); w.onopen = () => ok('offen') } catch { ok('gesperrt') } }),
        kamera: await (navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'ja', (e) => e.name) : Promise.resolve('fehlt')),
        mikrofon: await (navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'ja', (e) => e.name) : Promise.resolve('fehlt')), // Welle 96: nur Forge selbst darf ans Mikrofon
        melden: Notification.permission, alert: (() => { const t = Date.now(); alert('hallo'); return Date.now() - t < 500 })()
      }
    })()`)
    const vorher = await gast<string>('location.href')
    await gast(`setTimeout(() => { location.href = 'https://example.com/boese' }, 0); 1`)
    await bis("/wollte zu example/.test(document.querySelector('.pv-m')?.textContent ?? '')")
    out['gesperrt'] = { zeile: await js(`document.querySelector('.pv-m').textContent`), bleibt: (await gast<string>('location.href')) === vorher }
    await klick('.pv-m .icon-btn')
    await gast(`setTimeout(() => { throw new Error('Kaputt hier') }, 0); 1`)
    await bis("/Fehler auf der Seite/.test(document.querySelector('.pv-f')?.textContent ?? '')")
    await klick('.pv-f .sbtn')
    await bis("/Kaputt hier/.test(document.querySelector('.pv-fehler')?.textContent ?? '')")
    out['fehler'] = await js(`document.querySelector('.pv-fehler').innerText`)
    await taste('Escape')
    // ---- 3. Tippen, waehrend die Seite neu laedt ----
    await js(`document.querySelector('.composer textarea, textarea').focus(); 1`)
    writeFileSync(join(cfg.cwd, 'stil.css'), `${datei('stil.css')}\nh1 { letter-spacing: 1px; }`)
    await bisGast(`getComputedStyle(document.querySelector('h1')).letterSpacing === '1px'`)
    await tippe('weiter')
    out['tippen'] = await js(`({ fokus: document.activeElement.tagName, text: document.activeElement.value })`)
    await js(`(() => { const t = document.activeElement; t.select(); document.execCommand('delete'); return 1 })()`)
    // ---- 4. Zeigen und ändern mit echter Maus ----
    await taste('C', ['control', 'shift'])
    await bis("document.querySelector('.av')")
    const h = await inSeite('h1')
    await maus('mouseMove', h.x + 20, h.y + h.h / 2)
    await maus('mouseMove', h.x + 24, h.y + h.h / 2)
    await bis("document.querySelector('.hl span')")
    const hl = await js<{ name: string; x: number; y: number; w: number }>(`(() => { const e = document.querySelector('.hl'); const b = e.getBoundingClientRect(); return { name: e.textContent, x: b.left + 5, y: b.top + 5, w: b.width - 10 } })()`)
    out['rahmen'] = { name: hl.name, passt: Math.abs(hl.x - h.x) < 3 && Math.abs(hl.y - h.y) < 3 && Math.abs(hl.w - h.w) < 4 }
    await bild('rahmen')
    await maus('mouseDown', h.x + 24, h.y + h.h / 2); await maus('mouseUp', h.x + 24, h.y + h.h / 2)
    await bis("document.activeElement && document.activeElement.closest('.nb')")
    await tippe('Mach das blau')
    await bild('schreiben')
    const n0 = await js<number>('window.__forgeTest.getState().runs.length')
    await taste('Return')
    await bis("document.querySelector('.nl .pin')")
    await bis(`window.__forgeTest.getState().runs.length > ${n0}`)
    await bis("document.querySelector('.nl .pin.fertig')", 40_000)
    await bisGast(`getComputedStyle(document.querySelector('h1')).color === 'rgb(0, 0, 255)'`)
    await sleep(500)
    out['notiz'] = await js(`({ karte: document.querySelector('.bubble.no').innerText, roh: document.querySelector('.bubble.no').innerHTML.includes('<b>'), punkte: [...document.querySelectorAll('.tw i')].length })`)
    // Die Marke wandert mit, wenn sich die Seite aendert
    const p0 = await js<number>(`document.querySelector('.nl .pin').getBoundingClientRect().top`)
    await gast(`document.querySelector('h1').style.marginTop = '140px'; 1`)
    await sleep(500)
    const p1 = await js<number>(`document.querySelector('.nl .pin').getBoundingClientRect().top`)
    out['wandert'] = Math.round(p1 - p0)
    await klick('.nl .pin')
    await bis("document.querySelector('.nth')")
    out['faden'] = await js(`document.querySelector('.nth').innerText`)
    await bild('faden')
    await taste('Escape')
    await bis("!document.querySelector('.nth')")
    // ---- 5. Bereich ziehen ----
    await taste('C', ['control', 'shift'])
    await bis("document.querySelector('.av')")
    const k = await inSeite('.karte')
    await maus('mouseMove', k.x + 8, k.y + 6); await maus('mouseDown', k.x + 8, k.y + 6); await maus('mouseMove', k.x + 60, k.y + 40); await maus('mouseMove', k.x + k.w - 8, k.y + k.h - 6); await maus('mouseUp', k.x + k.w - 8, k.y + k.h - 6)
    await bis("document.querySelector('.nb .nt')")
    out['bereich'] = await js(`document.querySelector('.nb .nt').textContent`)
    await taste('Escape')
    await bis("!document.querySelector('.nb')")
    // ---- 6. Zeitleiste: frueherer Stand, Arbeitsordner unberuehrt, zurueck und wieder vor ----
    const css = datei('stil.css')
    const waehle = async (i: number): Promise<void> => { await js(`(() => { const g = document.querySelector('.tw input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(g, '${i}'); g.dispatchEvent(new Event('input', { bubbles: true })); return 1 })()`) }
    await waehle(0)
    await bis("document.querySelector('.pv-satz')")
    const satz = await js<string>(`document.querySelector('.pv-satz').textContent`)
    const n = await js<number>(`Number(document.querySelector('.tw input').max)`)
    await waehle(n - 1)
    await bis("!document.querySelector('.pv-satz')")
    await bisGast(`document.querySelector('h1') && getComputedStyle(document.querySelector('h1')).color !== 'rgb(0, 0, 255)'`)
    out['zeitleiste'] = { satz, name: await js(`document.querySelector('.tn').textContent`), farbe: await gast(`getComputedStyle(document.querySelector('h1')).color`), dateiGleich: datei('stil.css') === css, marken: await js(`document.querySelectorAll('.nl .pin').length`) }
    await bild('zeitleiste')
    await klick('.tl .sbtn')
    await bis("[...document.querySelectorAll('.toast')].some((t) => /wiederhergestellt/.test(t.textContent))")
    const zurueck = !/blue/.test(datei('stil.css'))
    await bisGast(`document.querySelector('h1') && getComputedStyle(document.querySelector('h1')).color !== 'rgb(0, 0, 255)'`)
    await klick('.toast .toast-action')
    for (let i = 0; i < 100 && !/blue/.test(datei('stil.css')); i++) await sleep(40)
    out['zurueck'] = { zurueck, wieder: datei('stil.css') === css }
    // ---- 7. Screenshot in den Chat ----
    await klick('.url .icon-btn[aria-label="Mehr"]')
    await bis("[...document.querySelectorAll('.menu-pop [role=menuitem]')].some((m) => /Screenshot/.test(m.textContent))")
    await js(`[...document.querySelectorAll('.menu-pop [role=menuitem]')].find((m) => /Screenshot/.test(m.textContent)).click(); 1`)
    await bis("[...document.querySelectorAll('.schritt')].some((m) => /^Screenshot/.test(m.textContent))")
    out['screenshot'] = await js(`[...document.querySelectorAll('.schritt')].filter((m) => /^Screenshot/.test(m.textContent)).at(-1).innerText`)
    // ---- 8. zugemacht bleibt zu; Entwicklungsserver laeuft nach dem Auftrag weiter ----
    await js(`document.querySelector('[data-tab="vorschau"]') && 1`)
    await klick('.tb[aria-label="Vorschau"]')
    await bis("window.__forgeTest.getState().panel === null")
    await senden('Starte den Entwicklungsserver')
    await sleep(1500)
    out['zuBleibtZu'] = await js(`window.__forgeTest.getState().panel`)
    await klick('.tb[aria-label="Vorschau"]')
    await bis("document.querySelector('.pv-seite')")
    await bisGast("document.title === 'Probe-Server'")
    await sleep(400)
    out['server'] = { adresse: await js(`document.querySelector('.adr').value`), text: await gast(`document.body.innerText`) }
    await bild('server')
    // ---- 9. Entwicklungsserver: alte Staende als Bild von damals; „Ab hier weiter“ erfaehrt auch das Modell ----
    await senden('Erste Änderung')
    await sleep(2200)
    await senden('Zweite Änderung')
    await sleep(300)
    await waehle(await js<number>(`Number(document.querySelector('.tw input').max)`) - 1)
    await bis("document.querySelector('.pv-bild')")
    out['bildVonDamals'] = { breit: await js<number>(`document.querySelector('.pv-bild').naturalWidth`), text: datei('text.txt'), satz: await js(`document.querySelector('.pv-m').textContent`) }
    await klick('.tl .sbtn')
    await bis("[...document.querySelectorAll('.toast')].some((t) => /wiederhergestellt/.test(t.textContent))")
    out['bildVonDamals'] = { ...(out['bildVonDamals'] as object), danach: datei('text.txt') }
    await senden('Weiter')
    finish(0, out)
  } catch (e) {
    await bild('fehler').catch(() => undefined)
    finish(1, { error: (e as Error).message, ...out, zustand: await js(`JSON.stringify({ runs: window.__forgeTest?.getState().runs.map((r) => r.status + ':' + (r.endMessage || '')), toasts: window.__forgeTest?.getState().toasts.map((t) => t.text) })`).catch(() => '') })
  }
}
