// Welle 88 (Messlatte): Einlese-Tempo des laufenden Modellservers messen - wie viele Tokens je Sekunde liest er ein?
//
//   node scripts/einlese-tempo.mjs [--url http://127.0.0.1:8080] [--model <id>] [--groessen 8000,32000,64000] [--out bench-out/einlese-tempo.jsonl]
//
// Schickt drei ERFUNDENE Texte (rund 8.000, 32.000 und 64.000 Tokens; Wortsalat aus einer festen Liste, kein Inhalt von dir) an den
// LAUFENDEN llama-swap und liest ab, wie lange das Einlesen dauert. Ergebnis: eingelesene Tokens je Sekunde bei drei Größen.
//
// - Startet NIE einen Server und nie ein Programm: ist keiner erreichbar, bricht das Skript mit einem Satz ab (GPU-Regel).
// - Spricht nur mit diesem Rechner (127.0.0.1 / localhost) - nie mit dem Netz.
// - Jeder Text beginnt mit einer frischen Zufallszahl: so liegt nichts davon im Cache und es wird wirklich eingelesen.
// - Hinweis: Danach hat der Server den Cache deines letzten Chats verdrängt - dessen nächste Nachricht liest einmal neu ein.
// - Gespeichert werden nur Zahlen und der Name des Modells.
import { appendFile, mkdir } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const STANDARD_GROESSEN = [8000, 32000, 64000]
export const STANDARD_MODELL = 'Qwen3.8-27B-lokal'
/** Feste erfundene Wörter - daraus entsteht der Text (nichts Privates, auf jedem Rechner gleich). */
export const WOERTER = ['Apfel', 'Brücke', 'Wolke', 'Lampe', 'Fluss', 'Garten', 'Ziegel', 'Kompass', 'Feder', 'Tunnel', 'Hafen', 'Mühle', 'Kreide', 'Wiese', 'Anker', 'Laterne', 'Schraube', 'Teller', 'Nebel', 'Gipfel', 'Kiesel', 'Zeltplatz', 'Uhrwerk', 'Papier', 'Regal', 'Sattel', 'Trommel', 'Vogelhaus', 'Wurzel', 'Zahnrad', 'sieben', 'zwölf', 'grün', 'leise', 'rund', 'hinter', 'neben', 'über', 'zählt', 'dreht', 'trägt', 'liegt']

export function parseArgs(argv) {
  const a = { url: '', model: '', groessen: [...STANDARD_GROESSEN], out: '', timeout: 900 }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--url') a.url = String(argv[++i] ?? '')
    else if (k === '--model') a.model = String(argv[++i] ?? '')
    else if (k === '--groessen') a.groessen = String(argv[++i] ?? '').split(',').map((x) => Math.floor(Number(x))).filter((n) => n > 0)
    else if (k === '--out') a.out = String(argv[++i] ?? '')
    else if (k === '--timeout') a.timeout = Math.max(5, Number(argv[++i]) || 900)
    else throw new Error('Unbekannte Angabe: ' + k + ' (erlaubt: --url, --model, --groessen, --out, --timeout)')
  }
  if (!a.groessen.length) throw new Error('--groessen braucht Zahlen, z. B. 8000,32000,64000')
  return a
}

/** Nur dieser Rechner: 127.0.0.1, localhost, ::1. Alles andere wird abgelehnt (keine Anfrage ins Netz). */
export function lokaleUrl(url) {
  let u
  try { u = new URL(url) } catch { throw new Error('Keine gültige Adresse: ' + url) }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('Nur der Modellserver auf diesem Rechner ist erlaubt (http://127.0.0.1:…), nicht: ' + url)
  return u.origin
}

/** Deterministische Zufallsfolge (mulberry32) - gleiche Saat, gleicher Text, auf jedem Rechner. */
function folge(saat) {
  let a = saat >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Erfundener Text mit ungefähr `zeichen` Zeichen. kennung steht ganz vorn (frisch je Messung = nichts liegt im Cache). */
export function erfundenerText(zeichen, saat, kennung = '') {
  const z = folge(saat)
  const teile = [kennung ? `Messung ${kennung}.` : 'Messung.']
  let n = teile[0].length
  let imSatz = 0
  while (n < zeichen) {
    let w = WOERTER[Math.floor(z() * WOERTER.length)]
    imSatz++
    if (imSatz >= 9 + Math.floor(z() * 6)) { w += '.'; imSatz = 0 }
    teile.push(w)
    n += w.length + 1
  }
  return teile.join(' ')
}

async function post(url, body, timeoutSec) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutSec * 1000)
  const t0 = performance.now()
  try {
    // redirect 'error': einer Umleitung wird nie gefolgt - der Text geht nur an die geprüfte Adresse auf diesem Rechner
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer local' }, body: JSON.stringify(body), signal: ctl.signal, redirect: 'error' })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* kein JSON */ }
    return { ok: res.ok, status: res.status, json, ms: performance.now() - t0, text: text.slice(0, 300) }
  } catch (e) {
    // Zeitlimit oder abgerissene Verbindung: als „nicht gemessen“ melden statt abzubrechen - schon gemessene Größen bleiben erhalten
    const grund = ctl.signal.aborted ? `Zeitlimit von ${timeoutSec} s erreicht` : 'keine Antwort (' + String(e?.cause?.code ?? e?.cause?.message ?? e?.message ?? e).slice(0, 80) + ')'
    return { ok: false, status: 0, json: null, ms: performance.now() - t0, text: grund }
  } finally {
    clearTimeout(t)
  }
}

const anfrage = (model, inhalt) => ({ model, messages: [{ role: 'user', content: inhalt }], max_tokens: 1, temperature: 0, stream: false, cache_prompt: false })

/** Eine Messung: Text schicken, Einlese-Zeit ablesen (timings des Servers; fehlen sie, zählt die Gesamtzeit - als „geschätzt“ markiert). */
export async function messe(basis, model, inhalt, timeoutSec = 900) {
  const r = await post(basis + '/v1/chat/completions', anfrage(model, inhalt), timeoutSec)
  if (!r.ok) return { ok: false, status: r.status, fehler: String(r.json?.error?.message ?? r.json?.error ?? r.text).slice(0, 200) }
  const tm = r.json?.timings
  const gesamt = Number(r.json?.usage?.prompt_tokens) || 0
  if (tm && Number(tm.prompt_n) > 0 && Number(tm.prompt_ms) > 0) {
    const tokens = Number(tm.prompt_n)
    const ms = Number(tm.prompt_ms)
    return { ok: true, tokens, ausCache: Number(tm.cache_n) || 0, promptTokens: gesamt || tokens + (Number(tm.cache_n) || 0), ms: Math.round(ms), tokensProSek: Math.round((tokens / ms) * 1000), geschaetzt: false }
  }
  if (gesamt > 0) return { ok: true, tokens: gesamt, ausCache: 0, promptTokens: gesamt, ms: Math.round(r.ms), tokensProSek: Math.round((gesamt / r.ms) * 1000), geschaetzt: true }
  return { ok: false, status: r.status, fehler: 'Der Server nennt weder Einlese-Zeit (timings) noch Token-Zahl (usage).' }
}

/**
 * Ganzer Ablauf: erst ein kurzer Probetext (wie viele Zeichen sind bei diesem Modell ein Token?), dann je Größe ein Text.
 * Liefert nur Zahlen und den Modellnamen. kennung: frisch je Lauf (Tests geben eine feste).
 */
export async function messeAlle(o) {
  const basis = lokaleUrl(o.url)
  const kennung = o.kennung ?? `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`
  const probeText = erfundenerText(6000, 1, kennung + '-0')
  const probe = await messe(basis, o.model, probeText, o.timeout)
  if (!probe.ok) throw new Error(`Der Modellserver unter ${basis} hat die Probe nicht beantwortet (${probe.status}): ${probe.fehler}`)
  const zeichenJeToken = probeText.length / Math.max(1, probe.promptTokens)
  const zeilen = []
  for (const [i, ziel] of o.groessen.entries()) {
    const inhalt = erfundenerText(Math.round(ziel * zeichenJeToken), 100 + i, `${kennung}-${i + 1}`)
    const m = await messe(basis, o.model, inhalt, o.timeout)
    zeilen.push(m.ok
      ? { ziel, ok: true, tokens: m.tokens, ausCache: m.ausCache, ms: m.ms, tokensProSek: m.tokensProSek, geschaetzt: m.geschaetzt }
      : { ziel, ok: false, status: m.status, fehler: m.fehler })
    o.melde?.(zeilen.at(-1))
  }
  return { at: new Date().toISOString(), model: o.model, zeichenJeToken: Math.round(zeichenJeToken * 100) / 100, messungen: zeilen }
}

/** Adresse und Modell aus den Forge-Einstellungen (nur diese zwei Werte), sonst Standard. */
export function ausEinstellungen() {
  const std = { url: 'http://127.0.0.1:8080', model: STANDARD_MODELL }
  try {
    const appData = process.env.APPDATA || join(process.env.HOME || '', '.config')
    const p = join(appData, 'Forge', 'settings.json')
    if (!existsSync(p)) return std
    const m = JSON.parse(readFileSync(p, 'utf8')).model ?? {}
    return { url: typeof m.baseUrl === 'string' && m.baseUrl ? m.baseUrl : std.url, model: typeof m.model === 'string' && m.model ? m.model : std.model }
  } catch {
    return std
  }
}

export function tabelle(erg) {
  const kopf = '| Größe (Ziel) | eingelesen | Zeit | Tokens je Sekunde |\n|---:|---:|---:|---:|'
  const z = erg.messungen.map((m) => m.ok
    ? `| ${m.ziel.toLocaleString('de-DE')} | ${m.tokens.toLocaleString('de-DE')} Tokens | ${(m.ms / 1000).toFixed(1)} s | ${m.tokensProSek.toLocaleString('de-DE')}${m.geschaetzt ? ' (geschätzt, Server nennt keine Einlese-Zeit)' : ''} |`
    : `| ${m.ziel.toLocaleString('de-DE')} | – | – | nicht gemessen: ${m.fehler} |`)
  return [kopf, ...z].join('\n')
}

const isCli = process.argv[1] && /einlese-tempo\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (isCli) {
  try {
    const a = parseArgs(process.argv.slice(2))
    const std = ausEinstellungen()
    const url = a.url || std.url
    const model = a.model || std.model
    const basis = lokaleUrl(url)
    // Läuft der Server? Nur nachsehen - gestartet wird hier nichts.
    const da = await fetch(basis + '/v1/models', { signal: AbortSignal.timeout(5000), redirect: 'error' }).then((r) => r.ok, () => false)
    if (!da) {
      console.error(`Unter ${basis} antwortet kein Modellserver. Dieses Skript startet keinen - bitte llama-swap wie gewohnt starten (z. B. über Forge) und noch einmal aufrufen.`)
      process.exit(2)
    }
    console.log(`Einlese-Tempo\n  Server: ${basis}\n  Modell: ${model}\n  Größen: ${a.groessen.join(', ')} Tokens (erfundene Texte)\n`)
    const erg = await messeAlle({ url: basis, model, groessen: a.groessen, timeout: a.timeout, melde: (m) => console.log(m.ok ? `  ${m.ziel}: ${m.tokens} Tokens in ${(m.ms / 1000).toFixed(1)} s` : `  ${m.ziel}: nicht gemessen (${m.fehler})`) })
    console.log('\n' + tabelle(erg))
    const out = a.out ? resolve(a.out) : join(root, 'bench-out', 'einlese-tempo.jsonl')
    await mkdir(dirname(out), { recursive: true })
    await appendFile(out, JSON.stringify(erg) + '\n')
    console.log(`\nErgebniszeile: ${out}`)
    process.exit(erg.messungen.some((m) => m.ok) ? 0 : 2)
  } catch (e) {
    console.error(String(e?.message ?? e))
    process.exit(1)
  }
}
