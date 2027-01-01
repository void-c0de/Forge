// Welle 96: echter Durchlauf „Sprechen statt tippen“ im gebauten Electron mit dem echten Modell (nur mit FORGE_E2E_CONFIG, probe: 'sprechen';
// gestartet von scripts/sprache-echt.mjs, gehoert NICHT zur normalen Testreihe). Das Mikrofon ist eine Tondatei (Chromium:
// --use-fake-device-for-media-stream --use-file-for-fake-audio-capture), geladen wird von einem Dienst auf diesem PC, der dieselben Dateien
// ausliefert (FORGE_SPRACHE_QUELLE; die festen Pruefsummen gelten weiter). Echte Mausklicks, echte Bibliothek, echter Arbeiter. Misst und meldet nur.
import { app, type BrowserWindow } from 'electron'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { sleep, vorschauHelfer } from './e2e-vorschau'
import { dataDir } from './settings'
import type { E2eConfig } from './e2e'

const ARBEITER = 'Forge Spracherkennung'
/** Laufende Arbeiter der Spracherkennung mit ihrem Arbeitsspeicher in MB. */
const arbeiter = (): number[] => app.getAppMetrics().filter((m) => m.type === 'Utility' && (m.serviceName === ARBEITER || m.name === ARBEITER)).map((m) => Math.round(m.memory.workingSetSize / 1024))

export async function runSprechenProbe(win: BrowserWindow, cfg: E2eConfig, finish: (status: number, result: unknown) => void): Promise<void> {
  const out: Record<string, unknown> = {}
  const { js, bis, bild, klick, tippe, taste, wc } = vorschauHelfer(win, cfg)
  const o = cfg.sprechen ?? {}
  const quelle = async (pfad: string): Promise<string> => (o.quelle ? (await fetch(o.quelle + pfad)).text() : '')
  const feld = (): Promise<string> => js<string>(`document.querySelector('.composer textarea').value`)
  const klickText = async (sel: string, text: string): Promise<void> => {
    await bis(`[...document.querySelectorAll(${JSON.stringify(sel)})].some((e) => e.textContent.includes(${JSON.stringify(text)}))`)
    await js(`(() => { document.querySelectorAll('[data-e2e]').forEach((e) => e.removeAttribute('data-e2e')); [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.includes(${JSON.stringify(text)})).setAttribute('data-e2e', '1'); document.querySelector('[data-e2e]').scrollIntoView({ block: 'center' }); return 1 })()`)
    await sleep(120)
    await klick('[data-e2e]')
  }
  const stand = (): Promise<{ bereit: boolean; laedt: boolean; geladen: number; gesamt: number; belegt: number; fehler: string | null }> => js(`window.forge.sprache.stand()`)
  try {
    const [b, h] = (o.groesse ?? '1280x820').split('x').map(Number)
    win.setSize(b!, h!)
    await bis("window.__forgeTest && document.querySelector('.app')")
    await js(`window.__forgeTest.newSession(${JSON.stringify(cfg.cwd)}); 1`)
    await bis("document.querySelector('.composer .ib.mikro')")
    await js(`document.querySelector('.composer textarea').focus(); 1`)
    await sleep(600)
    out['arbeiterBeimStart'] = arbeiter().length
    await bild('ruhe')

    if (!(await stand()).bereit) {
      // ---- 1. Erstes Mal: Karte. Bis zum Klick auf „Laden“ keine Anfrage ----
      await klick('.composer .ib.mikro')
      await bis("document.querySelector('.sprech-karte')")
      await sleep(250)
      out['karte'] = await js(`document.querySelector('.sprech-karte').innerText`)
      out['anfragenVorLaden'] = Number(await quelle('/__zahl'))
      await bild('karte')
      // ---- 2. Fehler: der Dienst antwortet nicht brauchbar ----
      await quelle('/__modus?m=kaputt')
      await klickText('.sprech-karte .ao', 'Laden')
      await bis("document.querySelector('.sprech-fehler')", 20_000)
      await sleep(200)
      out['fehler'] = await js(`document.querySelector('.sprech-karte').innerText`)
      await bild('fehler')
      // ---- 3. Laden, anhalten, fortsetzen ----
      await quelle('/__modus?m=langsam')
      await klickText('.sprech-karte .ao', 'Noch einmal versuchen')
      await bis("document.querySelector('.sprech-balken')")
      const halb = Date.now()
      while ((await stand()).geladen < 60e6 && Date.now() - halb < 120_000) await sleep(150)
      await bild('laedt')
      await klickText('.sprech-karte .ao', 'Anhalten')
      await bis("/weiter laden/i.test(document.querySelector('.sprech-karte .aq')?.textContent ?? '')")
      await sleep(200)
      out['angehalten'] = { karte: await js(`document.querySelector('.sprech-karte').innerText`), stand: await stand(), teil: readdirSync(join(dataDir(), 'sprache'), { recursive: true }).map(String).filter((n) => n.endsWith('.teil')) }
      await bild('angehalten')
      await quelle('/__modus?m=schnell')
      await klickText('.sprech-karte .ao', 'Weiter laden')
      const t0 = Date.now()
      while (!(await stand()).bereit) { if (Date.now() - t0 > 600_000) throw new Error(`Laden dauert zu lange: ${JSON.stringify(await stand())}`); await sleep(500) }
      out['ladenMs'] = Date.now() - t0
      out['fortgesetzt'] = await quelle('/__bereiche')
      await bis("!document.querySelector('.sprech-karte')")
      out['geladen'] = { stand: await stand(), dateien: readdirSync(join(dataDir(), 'sprache'), { recursive: true }).map(String).sort(), hinweis: await js(`document.querySelector('.toast')?.textContent ?? ''`) }
      out['arbeiterNachLaden'] = arbeiter().length
      await sleep(3800) // Hinweis „ist bereit“ geht wieder
    }

    // ---- 4. Aufnahme: Pegel, Zeit, Text kommt abschnittsweise ----
    const a0 = Date.now()
    await klick('.composer .ib.mikro')
    await bis("document.querySelector('.sprech-pegel')", 20_000)
    out['mikroOffenMs'] = Date.now() - a0
    await bis("!/Sprich jetzt/.test(document.querySelector('.sprech-text').textContent)", 40_000)
    out['ersterTextMs'] = Date.now() - a0
    await sleep(600)
    out['aufnahme'] = await js(`({ zeile: document.querySelector('.sprech').innerText, pegel: [...document.querySelectorAll('.sprech-pegel i')].map((e) => e.style.transform), knopf: document.querySelector('.ib.mikro').getAttribute('aria-pressed'), rest: !!document.querySelector('.composer .row .pl') })`)
    await bild('aufnahme')
    await sleep(Math.max(0, (o.sekunden ?? 20) * 1000 - (Date.now() - a0)))
    out['arbeiter'] = arbeiter()
    const e0 = Date.now()
    await klick('.sprech-fertig')
    await bis("/Schreibt auf/.test(document.querySelector('.sprech')?.textContent ?? '') || document.querySelector('.composer textarea').value")
    await bild('schreibt')
    out['schreibt'] = await js(`document.querySelector('.sprech')?.innerText ?? ''`)
    await bis("document.querySelector('.composer textarea').value", 60_000)
    out['aufschreibenMs'] = Date.now() - e0
    await sleep(300)
    out['text'] = await feld()
    out['gesendet'] = await js(`window.__forgeTest.getState().runs.length + (window.__forgeTest.getState().session?.messages.length ?? 0)`)
    await bild('text')
    // ---- 5. Strg Z nimmt den Text wieder heraus, Strg Y bringt ihn zurueck ----
    wc.undo(); await sleep(300)
    out['nachRueckgaengig'] = await feld()
    wc.redo(); await sleep(300)
    out['nachWiederholen'] = (await feld()) === out['text']
    // ---- 6. Vorhandener Text bleibt, der neue steht an der Schreibmarke ----
    await js(`(() => { const t = document.querySelector('.composer textarea'); t.focus(); t.select(); document.execCommand('insertText', false, 'Anfang  Ende'); t.setSelectionRange(7, 7); return 1 })()`)
    await klick('.composer .ib.mikro')
    await bis("document.querySelector('.sprech-pegel')", 20_000)
    await sleep(6500)
    await klick('.composer .ib.mikro') // zweiter Klick auf den Knopf beendet
    await bis("document.querySelector('.composer textarea').value.length > 14", 60_000)
    await sleep(200)
    out['mitten'] = await feld()
    // ---- 7. Esc verwirft ----
    const vorher = await feld()
    await klick('.composer .ib.mikro')
    await bis("document.querySelector('.sprech-pegel')", 20_000)
    await sleep(2500)
    await taste('Escape')
    await bis("!document.querySelector('.sprech')")
    await sleep(800)
    out['verworfen'] = { gleich: (await feld()) === vorher, zeile: await js(`!!document.querySelector('.composer .row .pl')`) }
    // ---- 8. Tastenkuerzel: antippen startet, antippen beendet ----
    await taste('Space', ['control', 'shift'])
    await bis("document.querySelector('.sprech-pegel')", 20_000)
    await sleep(5000)
    await taste('Space', ['control', 'shift'])
    await bis("!document.querySelector('.sprech')", 60_000)
    out['taste'] = (await feld()).length > vorher.length
    // ---- 8b. Ohne Benutzung endet der Arbeiter von selbst; die naechste Aufnahme startet ihn neu ----
    if (o.leerlauf) {
      const l0 = Date.now()
      while (arbeiter().length && Date.now() - l0 < 60_000) await sleep(250)
      out['leerlauf'] = { arbeiter: arbeiter().length, nachMs: Date.now() - l0 }
      const davor = await feld()
      await klick('.composer .ib.mikro')
      await bis("document.querySelector('.sprech-pegel')", 20_000)
      await sleep(6000)
      await klick('.sprech-fertig')
      await bis("!document.querySelector('.sprech')", 60_000)
      out['nachLeerlauf'] = { arbeiter: arbeiter().length, text: (await feld()).length > davor.length }
    }
    // ---- 9. Ton wurde nirgends abgelegt ----
    const tonDateien = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter((n) => /\.(wav|webm|ogg|pcm|raw|mp3|flac)$/i.test(n)) : [])
    out['tonAufPlatte'] = tonDateien(dataDir())
    // ---- 10. Einstellungen ----
    await js(`(() => { const t = document.querySelector('.composer textarea'); t.focus(); t.select(); document.execCommand('delete'); return 1 })()`)
    await bild('ruhe-danach')
    await taste(',', ['control'])
    await klickText('.set .opt button', 'Öffnen') // „Sprechen“ steht unter „Erweitert“
    await bis("document.querySelector('[data-abschnitt=\"sprechen\"]')")
    await js(`document.querySelector('[data-abschnitt="sprechen"]').scrollIntoView({ block: 'start' }); 1`)
    await sleep(500)
    out['einstellungen'] = await js(`document.querySelector('[data-abschnitt="sprechen"]').innerText`)
    await bild('einstellungen')
    await klickText('[data-feld="block:sprechMikro"] button', 'Ausprobieren')
    await bis("document.querySelector('.sprech-probe i')", 20_000)
    await sleep(1500)
    out['probe'] = await js(`({ balken: document.querySelector('.sprech-probe i').style.transform, namen: [...document.querySelectorAll('[data-feld="block:sprechMikro"] option')].map((e) => e.textContent) })`)
    await bild('einstellungen-probe')
    await klickText('[data-feld="block:sprechMikro"] button', 'Beenden')
    await taste('Escape')
    if (o.loeschen) {
      await taste(',', ['control'])
      await bis("document.querySelector('[data-feld=\"block:sprechModell\"]')") // „Erweitert“ bleibt offen, solange Forge läuft
      await klickText('[data-feld="block:sprechModell"] button', 'Löschen')
      await klickText('[data-feld="block:sprechModell"] .nachfrage button', 'Löschen')
      await bis("/Noch nicht geladen/.test(document.querySelector('[data-feld=\"block:sprechModell\"]').textContent)", 20_000)
      out['geloescht'] = { stand: await stand(), ordner: existsSync(join(dataDir(), 'sprache')), arbeiter: arbeiter().length }
    }
    finish(0, out)
  } catch (e) {
    out['error'] = e instanceof Error ? e.message : String(e)
    try { await bild('fehlschlag') } catch { /* nur zur Ansicht */ }
    finish(1, out)
  }
}
