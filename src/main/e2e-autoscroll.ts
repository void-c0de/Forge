// Welle 18 Paket A: E2E-Pruefung des Mittelklick-Schnellscrollens im gebauten Electron (nur Tests, FORGE_E2E_CONFIG mit
// probe: 'autoscroll'). Echte Eingabe-Ereignisse ueber sendInputEvent - mit Bildschirmkoordinaten, sonst rechnet Chromium den
// Abstand zum Anker falsch. Ein Testbereich wird ueber die Oberflaeche gelegt; gemessen wird scrollTop.
// Mit Blink-Schalter (Standard) scrollt Chromium selbst (data-middle-scroll = works, kein Anker von Forge); mit
// FORGE_BLINK_AUTOSCROLL=0 uebernimmt der Ersatz aus lib/autoscroll.ts (broken + Anker, Ende mit Esc).
import { app, clipboard, type BrowserWindow } from 'electron'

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
  throw new Error('E2E-Timeout: ' + cond)
}

const SETUP = `(function(){
  var old = document.getElementById('w18-probe'); if (old) old.remove();
  var oldI = document.getElementById('w18-probe-in'); if (oldI) oldI.remove();
  var box = document.createElement('div'); box.id = 'w18-probe';
  box.style.cssText = 'position:fixed;left:200px;top:120px;width:420px;height:320px;overflow-y:auto;z-index:99999;background:#222;color:#ddd';
  var inner = document.createElement('div'); inner.style.cssText = 'height:8000px;background:linear-gradient(#333,#111)'; inner.textContent = 'Testbereich (erfunden)';
  box.appendChild(inner); document.body.appendChild(box);
  var wrap = document.createElement('div'); wrap.id = 'w18-probe-in';
  wrap.style.cssText = 'position:fixed;left:660px;top:120px;width:260px;height:220px;overflow-y:auto;z-index:99999;background:#222';
  var ta = document.createElement('textarea'); ta.style.cssText = 'display:block;width:240px;height:1200px';
  ta.value = Array.from({ length: 90 }, function(_, i){ return 'Eingabefeld Zeile ' + (i + 1) + ' (erfunden)' }).join('\\n');
  wrap.appendChild(ta); document.body.appendChild(wrap);
  return 1 })()`

interface Cycle { stateAfterClick: string; afterDown: number; afterUp: number; markerShown: boolean; scrolled: number; markerAfterEsc: boolean; afterEsc: number; later: number }

/** Mittelklick, Maus nach unten ziehen, Esc - und dabei messen. startTop = Scrollposition vor dem Klick. */
async function cycle(win: BrowserWindow, sel: string, x: number, y: number, startTop = 0): Promise<Cycle> {
  const wc = win.webContents
  const b = win.getContentBounds()
  const at = (cx: number, cy: number): { x: number; y: number; globalX: number; globalY: number } => ({ x: cx, y: cy, globalX: b.x + cx, globalY: b.y + cy })
  await js(win, `(function(){ document.querySelector(${JSON.stringify(sel)}).scrollTop = ${startTop}; return 1 })()`)
  wc.sendInputEvent({ type: 'mouseMove', ...at(x, y) })
  await sleep(60)
  wc.sendInputEvent({ type: 'mouseDown', button: 'middle', clickCount: 1, ...at(x, y) })
  await sleep(60)
  const afterDown = await js<number>(win, `document.querySelector(${JSON.stringify(sel)}).scrollTop`)
  wc.sendInputEvent({ type: 'mouseUp', button: 'middle', clickCount: 1, ...at(x, y) })
  await sleep(150)
  const afterUp = await js<number>(win, `document.querySelector(${JSON.stringify(sel)}).scrollTop`)
  const stateAfterClick = await js<string>(win, 'document.documentElement.dataset.middleScroll || ""')
  for (let i = 1; i <= 10; i++) {
    wc.sendInputEvent({ type: 'mouseMove', ...at(x, y + i * 15) })
    await sleep(40)
  }
  await sleep(700)
  const markerShown = await js<boolean>(win, "!!document.querySelector('.w18-autoscroll-anchor')")
  const scrolled = await js<number>(win, `document.querySelector(${JSON.stringify(sel)}).scrollTop`)
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await sleep(200)
  const markerAfterEsc = await js<boolean>(win, "!!document.querySelector('.w18-autoscroll-anchor')")
  const afterEsc = await js<number>(win, `document.querySelector(${JSON.stringify(sel)}).scrollTop`)
  await sleep(500)
  const later = await js<number>(win, `document.querySelector(${JSON.stringify(sel)}).scrollTop`)
  // Chromiums eigenes Scrollen sicher beenden (ein Klick beendet es immer)
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at(x, y + 150) })
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at(x, y + 150) })
  await sleep(150)
  return { stateAfterClick, afterDown, afterUp, markerShown, scrolled, markerAfterEsc, afterEsc, later }
}

export async function runAutoscrollProbe(win: BrowserWindow, finish: (status: number, result: unknown) => void): Promise<void> {
  try {
    await waitFor(win, "document.querySelector('.app')", 15000)
    await sleep(300)
    await js(win, SETUP)
    await sleep(150)
    const area = await cycle(win, '#w18-probe', 410, 200)
    // Eingabefeld: Mittelklick darf weder den Anker zeigen noch den Bereich darum scrollen (Position 120 bleibt erhalten);
    // unter Linux fuegt er die Auswahl ein (X11-PRIMARY) - das muss weiter gehen
    if (process.platform === 'linux') await clipboard.selection?.writeText('W18A-EINGEFUEGT')
    const input = await cycle(win, '#w18-probe-in', 760, 200, 120)
    const pasted = await js<boolean>(win, "document.querySelector('#w18-probe-in textarea').value.includes('W18A-EINGEFUEGT')")
    const blinkFeatures = app.commandLine.getSwitchValue('enable-blink-features')
    finish(0, { ok: true, area, input, pasted, state: await js<string>(win, 'document.documentElement.dataset.middleScroll || ""'), blinkFeatures })
  } catch (e) {
    finish(1, { ok: false, error: (e as Error).message })
  }
}
