// Pruefung der Vorschau im gebauten Electron, dritter Teil (nur Tests, probe: 'vorschau-haenger'; test/w74-vorschau-haenger-e2e.test.ts):
// Seiten in einer Endlosschleife, Dauerfeuer in die Konsole, Drucken aus eingebetteten Seiten. Misst nur; bewertet wird im Test.
import { webContents, type BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sleep } from './e2e-vorschau'
import { mehr, type Cfg, type Fertig } from './e2e-vorschau-rest'
import { gastVon } from './preview-guard'

/** Laengste Pause im Hauptprozess, waehrend etwas anderes laeuft. */
function pausen(): () => number {
  let laengste = 0
  let t = Date.now()
  const uhr = setInterval(() => { const n = Date.now(); laengste = Math.max(laengste, n - t - 10); t = n }, 10)
  return () => { clearInterval(uhr); return Math.max(laengste, Date.now() - t - 10) }
}
const SCHLEIFE = 'setTimeout(() => { while (true) { /* endlos */ } }, 0); 1'
const FRAGEN = "setTimeout(() => { while (true) confirm('Noch einmal?') }, 0); 1"

export async function runVorschauHaenger(win: BrowserWindow, cfg: Cfg, finish: Fertig): Promise<void> {
  const out: Record<string, unknown> = {}
  const t = mehr(win, cfg)
  const { js, bis, bild, klick, senden } = t
  /** Wie t.gast, wartet aber nicht ewig auf eine haengende Seite. */
  const gast = async <T,>(code: string): Promise<T> => Promise.race([t.gast<T>(code), sleep(6000).then((): T => { throw new Error(`Seite antwortet nicht: ${code.slice(0, 80)}`) })])
  const basis = cfg.server!.url
  const server = async (was: string): Promise<Record<string, number>> => (await (await fetch(`${basis}steuern?${was}`)).json()) as Record<string, number>
  const adresse = async (pfad: string): Promise<void> => { await js(`(async () => { await window.forge.vorschau.oeffne({ sessionId: window.__forgeTest.getState().session.id, adresse: ${JSON.stringify(basis + pfad)} }); return 1 })()`) }
  const seite = async (pfad: string): Promise<void> => {
    await adresse(pfad)
    if ((await js('window.__forgeTest.getState().panel')) !== 'vorschau') await klick('.tb[aria-label="Vorschau"]')
    if ((await dauert(`location.pathname === '/${pfad}' && document.querySelector('h1')`, 12_000)) < 0) throw new Error(`Seite kommt nicht: ${pfad}`)
  }
  const neuLaden = (): Promise<void> => klick('.url .icon-btn[aria-label="Neu laden"]')
  const titel = (text: string): string => `document.querySelector('h1')?.textContent === '${text}'`
  /** Zeit bis zur Bedingung in der Seite; -1 = kam nicht (gefragt wird am JavaScript der Seite vorbei an einer Schleife nicht). */
  const dauert = async (cond: string, ms = 8000): Promise<number> => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      const g = gastVon(win.webContents)
      const ja = g && (await Promise.race([g.mainFrame.executeJavaScript(`!!(${cond})`).catch(() => false), sleep(300).then(() => false)]))
      if (ja) return Date.now() - t0
      await sleep(40)
    }
    return -1
  }
  const pid = (): number => gastVon(win.webContents)?.getOSProcessId() ?? 0
  const teile: Record<string, () => Promise<void>> = {
    schleifen: async () => {
      // ---- 1. Schleife, dann „Neu laden“: die behobene Seite ist da ----
      await seite('ruhig')
      await gast(SCHLEIFE); await sleep(300)
      await server('fassung=2')
      await neuLaden()
      out['neuLaden'] = await dauert(titel('Fassung 2'))
      // ---- 2. Fragen-Schleife: keine neue Frage nach dem Neuladen ----
      await seite('zwei')
      await gast(FRAGEN)
      await bis("document.querySelector('.pv-m.frage')")
      await server('fassung=3')
      await neuLaden(); await sleep(300)
      const wieder = await js(`!!document.querySelector('.pv-m.frage')`)
      out['fragen'] = { ms: await dauert(titel('Zwei 3')), wieder, danach: await js(`document.querySelector('.pv-m')?.innerText ?? ''`) }
      // auch nach „Nicht mehr fragen“
      await seite('ruhig')
      await gast(FRAGEN)
      for (let i = 0; i < 3; i++) { await bis("document.querySelector('.pv-m.frage')"); if (i < 2) { await klick('.pv-kn .sbtn'); await sleep(450) } }
      await js(`[...document.querySelectorAll('.pv-kn .sbtn')].find((b) => /Nicht mehr/.test(b.textContent)).click(); 1`)
      await bis("/hängt/.test(document.querySelector('.pv-m')?.innerText ?? '')", 12_000).then(() => { out['stummHaengt'] = true }, () => { out['stummHaengt'] = false })
      await sleep(700); await bild('haengt')
      await server('fassung=4')
      await neuLaden()
      out['fragenStumm'] = await dauert(titel('Fassung 4'))
      // ---- 3. Schleife, dann eine andere Adresse desselben Servers ----
      await gast(SCHLEIFE); await sleep(300)
      await adresse('zwei')
      out['andereAdresse'] = await dauert(titel('Zwei 4'))
      // ---- 4. Seite, die beim Verlassen nachfragen will, haengt ----
      await seite('verlassen')
      await gast(SCHLEIFE); await sleep(300)
      await neuLaden()
      out['verlassen'] = await dauert(titel('Verlassen 4'))
    },
    laden: async () => {
      // ---- 4b. allererste Seite bei einem Server, der sich Zeit laesst: es gibt noch gar keine Seite, die antworten koennte ----
      await server('warte=6000')
      const t2 = Date.now()
      await seite('langsam')
      out['erste'] = { ms: Date.now() - t2, anfragen: (await server('')).langsam }
      await server('warte=0')
      // ---- 5. haengt schon beim Laden: Zeile mit „Neu laden“; behoben kommt sie sofort ----
      await seite('ruhig')
      await adresse('ladeschleife')
      const t0 = Date.now()
      const kam = await bis("/hängt/.test(document.querySelector('.pv-m')?.innerText ?? '')", 12_000).then(() => true, () => false)
      out['zeile'] = { kam, ms: Date.now() - t0, text: await t.zeile(), forge: await js('1 + 1') }
      await sleep(700); await bild('haengt-laden')
      await server('fassung=2')
      await js(`document.querySelector('.pv-m .sbtn')?.click(); 1`)
      out['zeileNeuLaden'] = { ms: await dauert(titel('Schleife 2')), zeile: await t.zeile(), satz: await js(`document.querySelector('.pv-satz')?.innerText ?? ''`) }
      // ---- 6. langsamer Server ist keine haengende Seite: nichts wird beendet, nur eine Anfrage ----
      await seite('langsam')
      const p0 = pid()
      const vor = (await server('')).langsam ?? 0
      await gast('window.alt = 1; 1')
      await server('warte=5000')
      await neuLaden()
      const ms = await dauert('window.alt === undefined && document.querySelector("h1")', 12_000)
      out['langsam'] = { ms, gleich: pid() === p0, anfragen: ((await server('')).langsam ?? 0) - vor }
      await server('warte=0')
      // ---- 7. kurz beschaeftigt: die Zeile geht von selbst wieder weg ----
      await gast(`setTimeout(() => { const e = Date.now() + 9000; while (Date.now() < e) { /* rechnet */ } }, 0); 1`)
      await klick('.pv-seite')
      const da = await bis("/hängt/.test(document.querySelector('.pv-m')?.innerText ?? '')", 9000).then(() => true, () => false)
      const weg = await bis("!document.querySelector('.pv-m')", 9000).then(() => true, () => false)
      out['beschaeftigt'] = { da, weg, gleich: pid() === p0 }
      // ---- 8. Reiter zu: die haengende Seite rechnet nicht weiter ----
      await gast(SCHLEIFE); await sleep(200)
      const g = gastVon(win.webContents)!
      await klick('[data-tab="aenderungen"]')
      const t1 = Date.now()
      while (Date.now() - t1 < 15_000 && !g.isDestroyed() && !g.isCrashed()) await sleep(100)
      out['zu'] = { ms: Date.now() - t1, beendet: g.isDestroyed() || g.isCrashed(), id: webContents.fromId(g.id) !== undefined }
      await klick('[data-tab="vorschau"]'); await sleep(400)
      out['zuSatz'] = await js(`document.querySelector('.pv-satz')?.innerText ?? ''`)
      await bild('beendet')
      await js(`document.querySelector('.pv-satz .sbtn')?.click(); 1`)
      out['zuNeu'] = await dauert(titel('Langsam 2'))
      // ---- 9. HTML-Datei des Projekts haengt beim Laden, wird behoben: kommt von selbst ----
      const datei = (kopf: string, skript: string): void => writeFileSync(join(cfg.cwd, 'schleife.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8"></head><body><h1>${kopf}</h1><script>${skript}</script></body></html>`)
      datei('Kaputt', 'while (true) {}')
      await js(`(async () => { await window.forge.vorschau.oeffne({ sessionId: window.__forgeTest.getState().session.id, adresse: 'schleife.html' }); return 1 })()`)
      await sleep(1500)
      datei('Heil', '')
      out['vonSelbst'] = await dauert(titel('Heil'))
    },
    nachladen: async () => {
      // ---- 10. Der Server laedt sonst selbst nach (Vite): die haengende Seite hoert ihn nicht, Forge holt sie nach der Aenderung ----
      await seite('selbst')
      await gast(SCHLEIFE)
      await klick('.pv-seite')
      await bis("/hängt/.test(document.querySelector('.pv-m')?.innerText ?? '')", 12_000)
      await server('fassung=2')
      await senden('Behebe die Schleife')
      out['server'] = await dauert(titel('Selbst 2'))
      // gesund: Forge laedt nicht zusaetzlich neu
      await gast('window.merkmal = 7; 1')
      await senden('Noch etwas')
      await sleep(1500)
      out['gesund'] = await gast('window.merkmal ?? null')
    },
    konsole: async () => {
      // ---- 11. Dauerfeuer in die Konsole ----
      await seite('ruhig')
      const feuer = async (code: string, ms = 5000): Promise<{ pause: number; ruf: number; haengt: number }> => {
        const messe = pausen()
        await gast(`setTimeout(() => { ${code} }, 0); 1`)
        let ruf = 0
        const e = Date.now() + ms
        while (Date.now() < e) { const a = Date.now(); await js('1'); ruf = Math.max(ruf, Date.now() - a); await sleep(50) }
        const pause = messe()
        await neuLaden()
        return { pause, ruf, haengt: await dauert(titel('Fassung 1'), 15_000) }
      }
      const zeile = "'Zeile ' + i++ + ' aus der Schleife'"
      out['log'] = await feuer(`let i = 0; while (true) console.log(${zeile})`)
      out['fehler'] = await feuer(`let i = 0; while (true) console.error(${zeile})`)
      out['gemerkt'] = await feuer(`const l = console.log.bind(console); let i = 0; while (true) l(${zeile})`)
      out['gemerktFehler'] = await feuer(`const l = console.error; let i = 0; while (true) l(${zeile})`)
      out['rahmen'] = await feuer(`const f = document.querySelector('iframe'); f.contentWindow.setTimeout('let i = 0; while (true) console.log(${zeile.replace(/'/g, '`')})', 0)`)
      out['werker'] = await feuer(`new Worker(URL.createObjectURL(new Blob(["let i = 0; while (true) console.log('Zeile ' + i++)"])))`)
      // Ein gewoehnlicher Fehler steht weiter mit Datei und Zeile im Reiter, auch nach vielen Zeilen
      await seite('fehler')
      await bis("document.querySelector('.pv-f')", 6000)
      await klick('.pv-f .sbtn')
      out['stelle'] = await js(`document.querySelector('.pv-fehler li')?.innerText ?? ''`)
      out['anzahl'] = await js(`document.querySelectorAll('.pv-fehler li').length`)
    },
    drucken: async () => {
      // ---- 12. Drucken aus eingebetteten Seiten ----
      await seite('rahmen')
      const druck = async (code: string): Promise<{ zeile: string; lebt: boolean }> => {
        await gast(`setTimeout(() => { ${code} }, 0); 1`)
        await bis("/drucken/.test(document.querySelector('.pv-m')?.innerText ?? '')", 3000).catch(() => undefined)
        const r = { zeile: await t.zeile(), lebt: (await dauert('true', 1500)) >= 0 }
        await js(`document.querySelector('.pv-m .icon-btn')?.click(); 1`); await sleep(100)
        return r
      }
      out['oben'] = await druck('print()')
      out['execOben'] = await druck("document.execCommand('print')")
      out['kopieren'] = await gast(`(() => { const d = document.createElement('div'); d.contentEditable = 'true'; d.textContent = 'fett'; document.body.append(d); d.focus(); document.execCommand('selectAll'); document.execCommand('bold'); return d.innerHTML })()`)
      out['innen'] = await druck("document.querySelector('.karte').contentWindow.setTimeout('print()', 0)")
      out['execInnen'] = await druck(`document.querySelector('.karte').contentWindow.setTimeout('document.execCommand("print")', 0)`)
      out['srcdoc'] = await druck(`const f = document.createElement('iframe'); f.srcdoc = '<script>print()</' + 'script>'; document.body.append(f)`)
      out['fremd'] = await druck(`const f = document.createElement('iframe'); f.sandbox = 'allow-scripts allow-modals'; f.srcdoc = '<script>print()</' + 'script>'; document.body.append(f)`)
      out['leer'] = await druck(`const f = document.createElement('iframe'); document.body.append(f); f.contentWindow.document.body.textContent = 'Rechnung'; f.contentWindow.focus(); f.contentWindow.print()`)
      out['leerGeschrieben'] = await druck(`const f = document.createElement('iframe'); document.body.append(f); const d = f.contentDocument; d.open(); d.write('<p>Rechnung</p><script>window.print()</' + 'script>'); d.close()`)
      out['frageInnen'] = await (async () => { await gast(`document.querySelector('.karte').contentWindow.setTimeout('parent.antwort = prompt("Von innen?", "x")', 0); 1`); await bis("document.querySelector('.pv-ein')", 3000); await js(`document.querySelector('.pv-m.frage').requestSubmit(); 1`); return (await dauert("window.antwort === 'x'", 3000)) >= 0 })()
      out['forge'] = await gast(`JSON.stringify([typeof require, typeof process, typeof window.forge, document.querySelector('.karte').contentWindow.eval('typeof require + typeof process + typeof ipcRenderer')])`)
      await bild('drucken-innen')
    }
  }
  try {
    await t.start()
    await senden('Hallo')
    await server('fassung=1')
    await Promise.race([teile[cfg.server!.stelle]!(), sleep(85_000).then(() => { throw new Error('Pruefung dauert zu lange') })])
    finish(0, out)
  } catch (e) { await Promise.race([t.fehlschlag(e, out, finish), sleep(5000).then(() => finish(1, { error: (e as Error).message, ...out }))]) }
}
