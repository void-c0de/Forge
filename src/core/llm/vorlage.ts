// Welle 78: Chat-Vorlage eines Modells (Jinja) ohne Server rendern - @huggingface/jinja in einem eigenen Thread. Eine kaputte, endlose oder
// boeswillige Vorlage kostet hoechstens diesen Thread: Zeit, Speicher und Laenge sind begrenzt, jeder Fehler heisst "unbekannt".
import { Worker } from 'node:worker_threads'
import { ermittleProfil, VORLAGE_MAX_ZEICHEN, type ModellProfil, type VorlagenAuftrag, type Zeichner } from './modell-profil'

/** Laengster gerenderter Text (die Proben sind kurz, mehr als das ist ein Fehler der Vorlage). */
const TEXT_MAX_ZEICHEN = 512 * 1024
/** So viel darf der Speicher waehrend des Lesens wachsen. Electron beachtet resourceLimits nicht (gemessen mit 44.5: der Thread zog den
 *  ganzen Prozess mit), darum wacht zusaetzlich der Hauptprozess. */
const SPEICHER_MAX = 400 * 1024 * 1024
export const VORLAGE_FRIST_MS = 4000

/** Laeuft im Thread. Bewusst als Text: so braucht weder die gebaute App noch der Test eine eigene Datei dafuer. */
const WERKER = `
const { parentPort, workerData } = require('node:worker_threads')
// Feste Uhrzeit: Vorlagen mit Datum (strftime_now) saehen sonst bei jedem Rendern anders aus
const Uhr = Date
globalThis.Date = class extends Uhr { constructor(...a) { super(...(a.length ? a : [1767268800000])) } }
let vorlage = null
// 'Text {}'.format(NAME) kennt das Paket nicht (Hunyuan, DeepSeek) - gleichbedeutend als Filter
const text = workerData.vorlage.replace(/('[^'\\\\\\n]{0,200}'|"[^"\\\\\\n]{0,200}")\\.format\\((\\w{1,60})\\)/g, "($1 | replace('{}', $2))")
// Tests mit einem Wert dahinter (x is sameas false, x is eq 'a', x is in liste, n is divisibleby 2) kennt das Paket nicht (Muse) - gleichbedeutend
// umgeschrieben, nur innerhalb von {{ }} und {% %} und nie in Zeichenketten
const WERT = "('(?:\\\\\\\\.|[^'\\\\\\\\])*'|\\"(?:\\\\\\\\.|[^\\"\\\\\\\\])*\\"|[\\\\w.]+)"
const TESTS = new RegExp("'(?:\\\\\\\\.|[^'\\\\\\\\])*'|\\"(?:\\\\\\\\.|[^\\"\\\\\\\\])*\\"|\\\\bis\\\\s+(not\\\\s+)?(?:in\\\\b|(sameas|equalto|eq|divisibleby)(?:\\\\s*\\\\(\\\\s*" + WERT + "\\\\s*\\\\)|\\\\s+" + WERT + "))", 'g')
const umgeschrieben = text.replace(/\\{[%{][^]*?[%}]\\}/g, (teil) => teil.replace(TESTS, (alles, nicht, test, a, b) => {
  const wert = a ?? b
  if (!alles.startsWith('is')) return alles
  if (!test) return (nicht ? 'not ' : '') + 'in'
  if (test === 'divisibleby') return '% ' + wert + (nicht ? ' != 0' : ' == 0')
  if (/^(true|false|none)$/i.test(wert)) return 'is ' + (nicht ? 'not ' : '') + wert.toLowerCase()
  return (nicht ? '!= ' : '== ') + wert
}))
try { vorlage = new Jinja.Template(umgeschrieben) } catch {}
// dict(a, b=1) fehlt dem Paket ebenfalls (DeepSeek)
const roh = (v) => v instanceof Map ? Object.fromEntries([...v].map(([k, x]) => [k, roh(x)])) : Array.isArray(v) ? v.map(roh) : v && typeof v === 'object' && 'value' in v ? roh(v.value) : v
const dict = (...a) => Object.assign({}, ...a.map(roh))
const eins = (a) => {
  if (!vorlage) return null
  try {
    const t = vorlage.render({ messages: a.messages, ...(a.tools ? { tools: a.tools } : {}), add_generation_prompt: a.add_generation_prompt === true, bos_token: '<s>', eos_token: '</s>', dict, ...(a.felder || {}) })
    return typeof t === 'string' && t.length <= workerData.max ? t : null
  } catch { return null }
}
parentPort.on('message', (auftraege) => parentPort.postMessage(auftraege.map(eins)))
`

/** Thread mit dieser Vorlage; ende() raeumt ihn weg. Nach Ablauf der Frist (fuer alles zusammen) scheitert jede offene Anfrage. */
export async function oeffneVorlage(vorlage: string, fristMs = VORLAGE_FRIST_MS): Promise<{ zeichne: Zeichner; ende(): void }> {
  // Erst hier laden: gebraucht wird es einmal je Modell, danach ist das Profil gemerkt
  const { default: jinja } = await import('../../../node_modules/@huggingface/jinja/dist/index.cjs?raw')
  const w = new Worker(`const Jinja = (() => { const module = { exports: {} }; let exports = module.exports;\n${jinja}\n;return module.exports })()\n${WERKER}`, {
    eval: true, env: {}, workerData: { vorlage, max: TEXT_MAX_ZEICHEN }, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 24, stackSizeMb: 4 }
  })
  w.unref()
  let scheitern: ((e: Error) => void) | null = null
  let tot: Error | null = null
  const aus = (e: Error): void => {
    tot ??= e
    clearTimeout(uhr)
    clearInterval(wacht)
    scheitern?.(tot)
    void w.terminate()
  }
  const uhr = setTimeout(() => aus(new Error('Chat-Vorlage braucht zu lange')), fristMs)
  const vorher = process.memoryUsage.rss()
  const wacht = setInterval(() => { if (process.memoryUsage.rss() - vorher > SPEICHER_MAX) aus(new Error('Chat-Vorlage braucht zu viel Speicher')) }, 20)
  w.on('error', aus)
  w.on('exit', () => aus(new Error('Chat-Vorlage nicht lesbar')))
  return {
    zeichne: (auftraege: VorlagenAuftrag[]) => new Promise((gut, schlecht) => {
      if (tot) return schlecht(tot)
      scheitern = schlecht
      w.once('message', (r: (string | null)[]) => { scheitern = null; gut(r) })
      w.postMessage(auftraege)
    }),
    ende: () => aus(new Error('beendet'))
  }
}

/** Profil zu einer Vorlage. null = nicht lesbar, zu gross oder zu langsam. Wirft nie. */
export async function profilAusVorlage(vorlage: string, fristMs = VORLAGE_FRIST_MS): Promise<ModellProfil | null> {
  if (!vorlage.trim() || vorlage.length > VORLAGE_MAX_ZEICHEN) return null
  let v: Awaited<ReturnType<typeof oeffneVorlage>> | null = null
  try {
    v = await oeffneVorlage(vorlage, fristMs)
    return await ermittleProfil(vorlage, v.zeichne)
  } catch {
    return null
  } finally {
    v?.ende()
  }
}
