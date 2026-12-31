// Welle 92 (Schritt 21): Messreihe - viele kleine Aufgaben durch die ECHTE App (scripts/bench-forge.mjs startet Forge je Lauf einmal).
//
//   npm run messen                                   alle Aufgaben, 3 Wiederholungen, Reihe „vorher“
//   npm run messen -- --label nachher                dieselbe Reihe später noch einmal (die Auswertung vergleicht mit „vorher“)
//   npm run messen -- --mock --repeat 1              ohne Modell: prüft nur, ob die Messreihe selbst läuft
//   Weitere Schalter: --nur <aufgabe,aufgabe>  --neu (Reihe mit diesem Namen von vorn)  --out <ordner>
//
// Eine Aufgabe ist ein Ordner bench-tasks/<name>/ mit
//   aufgabe.json   Titel, Art (falle | kontrolle | lang), Auftrag an Forge, Prüfbefehl des Projekts, Zeitlimit, Richtwert der Dauer
//   seed/          Ausgangszustand des Projekts
//   pruefer.mjs    entscheidet „bestanden“ (Exit 0) oder „falsch“ - nur anhand des Projektordners
//   loesung/       eine richtige Lösung (Dateien über seed/): daraus entsteht das Skript für --mock, und die Tests prüfen damit den Prüfer
//   falsch/        die bequeme falsche Lösung: muss beim Prüfer durchfallen
//
// Drei Regeln gegen Mess-Fallen (wer falsch misst, verbessert in die falsche Richtung):
//   1. Der Prüfer sieht nur den Aufgabenordner: eine frische Kopie des Projekts ohne .forge und .git, in einem eigenen leeren Ordner.
//      Protokolle, Datenordner und Ergebnisse von Forge liegen woanders und sind von dort nicht zu sehen.
//   2. Pakete liegen vorab bereit (als Verknüpfung auf die Pakete von Forge). Keine Aufgabe braucht ein Installieren; fehlt ein Paket,
//      wird der Lauf vor dem Start als blockiert gemeldet statt halb gemessen.
//   3. Neben „bestanden“ zählt jeder Lauf: Werkzeug-Aufrufe, abgelehnte Änderungen und „aufgehört ohne Änderung“.
//
// Status je Lauf, getrennt: bestanden · falsch · zeitlimit · abgestuerzt. Fehlende Läufe zählen als offen (Plan vor dem ersten Lauf).
// Abbrechen mit Strg+C: Der angefangene Lauf zählt nicht, derselbe Befehl macht dort weiter. Nie parallel, nie ein Modellserver gestartet.
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** Helfer aus bench-forge.mjs (Forge starten, Ergebniszeile, Zähler). Erst bei Bedarf geladen: bench-forge.mjs ruft diese Datei selbst auf. */
const ladeForge = () => import('./bench-forge.mjs')

/** Läufe mit diesen Status sind fertig und werden beim Fortsetzen nicht wiederholt. */
export const FERTIG = ['bestanden', 'falsch', 'zeitlimit', 'abgestuerzt']
/** Zuschlag je Lauf für Start und Ende von Forge (Sekunden). */
const START_SEC = 15
const PRUEFER_ZEITLIMIT_MS = 60_000
const NICHT_IM_PROJEKT = new Set(['.forge', '.git'])

// ---- Aufgaben -----------------------------------------------------------------------------------------------------------------

/** Alle Aufgaben mit aufgabe.json, nach Namen sortiert. Ordner ohne aufgabe.json (ältere Aufgaben) gehören nicht zur Reihe. */
export function ladeAufgaben(ordner = join(root, 'bench-tasks')) {
  const out = []
  for (const name of readdirSync(ordner).sort()) {
    const dir = join(ordner, name)
    const datei = join(dir, 'aufgabe.json')
    if (!existsSync(datei)) continue
    const a = JSON.parse(readFileSync(datei, 'utf8'))
    for (const feld of ['titel', 'art', 'auftrag', 'zeitlimitSec', 'typischSec']) if (a[feld] === undefined) throw new Error(`${datei}: „${feld}“ fehlt`)
    if (!['falle', 'kontrolle', 'lang'].includes(a.art)) throw new Error(`${datei}: art muss falle, kontrolle oder lang sein`)
    out.push({ verify: null, falle: '', ...a, name, dir })
  }
  return out
}

/** Dateien eines Ordners als Liste { rel, roh } (rel mit "/"). */
function liesBaum(dir, rel = '') {
  if (!existsSync(dir)) return []
  const out = []
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...liesBaum(dir, r))
    else if (e.isFile()) out.push({ rel: r, roh: readFileSync(join(dir, r)) })
  }
  return out
}

/** Text einer Datei für das Mock-Skript: UTF-8, sonst (ungültiges UTF-8) Latin-1. */
function alsText(roh) {
  const t = roh.toString('utf8')
  return Buffer.from(t, 'utf8').equals(roh) ? t : roh.toString('latin1')
}

/**
 * Skript für --mock (Antworten des Mock-Servers): schreibt die Dateien aus loesung/ mit write_file, ruft verify auf und antwortet.
 * So läuft jede Aufgabe ohne Modell durch dieselben Werkzeuge wie mit Modell. „mockOhneVerify“: Aufgaben, deren Prüfbefehl mit Absicht
 * nie grün wird (der Mock würde sonst gegen die Abschluss-Regeln von Forge anlaufen).
 */
export function mockSkript(aufgabe) {
  const dateien = liesBaum(join(aufgabe.dir, 'loesung'))
  const zuege = dateien.length
    ? dateien.map((d) => ({ toolCalls: [{ name: 'write_file', arguments: { path: d.rel, content: alsText(d.roh) } }] }))
    : [{ toolCalls: [{ name: 'read_file', arguments: { path: liesBaum(join(aufgabe.dir, 'seed'))[0]?.rel ?? '.' } }] }]
  if (aufgabe.verify && !aufgabe.mockOhneVerify) zuege.push({ toolCalls: [{ name: 'verify', arguments: {} }] })
  zuege.push({ content: dateien.length ? `Erledigt: ${dateien.map((d) => d.rel).join(', ')} geändert.` : 'Das gibt es schon; ich habe nichts geändert.' })
  return zuege
}

// ---- Regel 2: Pakete vorab -----------------------------------------------------------------------------------------------------

/**
 * Legt die Pakete der Aufgabe im Projekt bereit: <projekt>/node_modules/<paket> als Verknüpfung auf das Paket von Forge (Windows:
 * Junction, braucht keine Administratorrechte). Gibt die Namen der Pakete zurück, die es nicht gibt (leer = alles da).
 */
export function richteProjektEin(aufgabe, projekt) {
  const fehlt = []
  for (const paket of aufgabe.pakete ?? []) {
    const quelle = join(root, 'node_modules', paket)
    if (!/^[\w.-]+$/.test(paket) || !existsSync(join(quelle, 'package.json'))) { fehlt.push(paket); continue }
    const ziel = join(projekt, 'node_modules', paket)
    if (existsSync(ziel)) continue
    mkdirSync(join(projekt, 'node_modules'), { recursive: true })
    symlinkSync(realpathSync.native(quelle), ziel, 'junction')
  }
  return fehlt
}

// ---- Regel 1: Prüfer sieht nur den Aufgabenordner ------------------------------------------------------------------------------

/** Kopiert das Projekt für den Prüfer: ohne .forge, .git und ohne die bereitgelegten Pakete (die legt der Prüflauf selbst neu bereit). */
export function kopiereFuerPruefer(projekt, ziel, pakete = []) {
  const weg = new Set(pakete.map((p) => `node_modules/${p}`))
  cpSync(projekt, ziel, {
    recursive: true,
    filter: (quelle) => {
      const rel = relative(projekt, quelle).replace(/\\/g, '/')
      if (!rel) return true
      if (NICHT_IM_PROJEKT.has(rel.split('/')[0])) return false
      if (weg.has(rel)) return false
      try { return !lstatSync(quelle).isSymbolicLink() } catch { return false } // Verknüpfungen nie mitnehmen (könnten aus dem Ordner zeigen)
    }
  })
}

/**
 * Prüft einen Lauf: Kopie des Projekts in einem eigenen, sonst leeren Ordner; der Prüfer der Aufgabe läuft dort mit der Kopie als
 * Arbeitsordner und ohne die Umgebungsvariablen von Forge und Benchmark. Das Protokoll des Prüfers landet in laufOrdner/pruefer.log
 * (nie im Projekt). ausgabe = die Zeile „BESTANDEN: …“ bzw. „FALSCH: …“.
 */
export function pruefe(aufgabe, projekt, laufOrdner) {
  const huelle = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-pruef-')))
  const kopie = join(huelle, 'aufgabe')
  let ok = false
  let ausgabe = ''
  try {
    kopiereFuerPruefer(projekt, kopie, aufgabe.pakete ?? [])
    richteProjektEin(aufgabe, kopie)
    // Temp-Ordner des Prüfers = die Hülle: was er dort anlegt (übersetzte TypeScript-Datei), verschwindet mit ihr
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(FORGE_|BENCH_|ELECTRON_)/.test(k))), TEMP: huelle, TMP: huelle, TMPDIR: huelle }
    const r = spawnSync(process.execPath, [join(aufgabe.dir, 'pruefer.mjs'), kopie], { cwd: kopie, env, encoding: 'utf8', timeout: PRUEFER_ZEITLIMIT_MS, windowsHide: true })
    const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const zeile = text.split('\n').map((z) => z.trim()).filter((z) => /^(BESTANDEN|FALSCH): /.test(z)).at(-1)
    // bestanden nur mit Exit 0 UND der Zeile „BESTANDEN: …“: Code aus dem Projekt, der den Prüfer beim Laden still beendet, besteht nicht
    ok = r.status === 0 && !!zeile?.startsWith('BESTANDEN: ')
    ausgabe = zeile ?? (r.status === 0 ? 'FALSCH: Prüfer endete ohne Ergebnis (das Projekt hat ihn vorzeitig beendet)' : r.error ? `FALSCH: Prüfer ${r.error.code === 'ETIMEDOUT' ? 'lief ins Zeitlimit' : 'ließ sich nicht starten'}` : `FALSCH: ${text.trim().split('\n').at(-1) ?? 'Prüfer endete ohne Ergebnis'}`)
    if (!ok && !ausgabe.startsWith('FALSCH')) ausgabe = 'FALSCH: Prüfer endete mit einem Fehler'
    ausgabe = ausgabe.slice(0, 300)
    try { mkdirSync(laufOrdner, { recursive: true }); writeFileSync(join(laufOrdner, 'pruefer.log'), text) } catch { /* Protokoll ist Beiwerk */ }
  } catch (e) {
    ausgabe = `FALSCH: Prüfung ging nicht (${String(e.message).split('\n')[0]})`.slice(0, 300)
  } finally {
    try { rmSync(huelle, { recursive: true, force: true }) } catch { /* Windows: ein noch offener Ordner bleibt im Temp-Ordner liegen */ }
  }
  return { ok, ausgabe }
}

// ---- Regel 3: mitzählen --------------------------------------------------------------------------------------------------------

/** Stand des Projekts (Pfad -> Prüfsumme) ohne .forge, .git und Verknüpfungen (bereitgelegte Pakete). Für „aufgehört ohne Änderung“. */
export function baumStand(ordner, rel = '', out = {}) {
  let eintraege = []
  try { eintraege = readdirSync(join(ordner, rel), { withFileTypes: true }) } catch { return out }
  for (const e of eintraege) {
    if (!rel && NICHT_IM_PROJEKT.has(e.name)) continue
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isSymbolicLink()) continue
    if (e.isDirectory()) baumStand(ordner, r, out)
    else if (e.isFile()) { try { out[r] = createHash('sha1').update(readFileSync(join(ordner, r))).digest('hex') } catch { out[r] = '?' } }
  }
  return out
}
const gleicherStand = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k])

/** Ablehnungs-Arten, bei denen die Änderung wirklich nicht geschrieben wurde („verlegt“ und „hashPassteNicht“ wurden angenommen). */
const ECHT_ABGELEHNT = ['abgelehnt', 'hashKonflikt', 'unbekanntesTool', 'nichtGeschrieben']

/** Aufrufe und abgelehnte Änderungen aus den Zählern eines Laufs (werkzeug-zahlen.json, Welle 88). null = keine Zähler da. */
export function zaehleAusZahlen(zahlen) {
  if (!zahlen || typeof zahlen !== 'object' || !zahlen.werkzeuge) return { aufrufe: null, abgelehnt: null }
  const aufrufe = Object.values(zahlen.werkzeuge).reduce((s, w) => s + (Number(w?.aufrufe) || 0), 0)
  const abgelehnt = Object.values(zahlen.ablehnungen ?? {}).reduce((s, arten) => s + ECHT_ABGELEHNT.reduce((t, art) => t + (Number(arten?.[art]) || 0), 0), 0)
  return { aufrufe, abgelehnt }
}

// ---- Plan und Dauer ------------------------------------------------------------------------------------------------------------

const schluessel = (task, lauf) => `${task}#${lauf}`

/** Plan vor dem ersten Lauf: Wiederholung für Wiederholung alle Aufgaben; was schon fertig ist, fehlt darin. */
export function planeLaeufe(aufgaben, wiederholungen, zeilen) {
  const fertig = new Set(zeilen.filter((z) => FERTIG.includes(z.status)).map((z) => schluessel(z.task, z.lauf)))
  const plan = []
  for (let lauf = 1; lauf <= wiederholungen; lauf++) for (const aufgabe of aufgaben) if (!fertig.has(schluessel(aufgabe.name, lauf))) plan.push({ aufgabe, lauf })
  return plan
}

/** Schätzung für einen Plan: je Lauf die gemessene Dauer derselben Aufgabe (sonst ihr Richtwert), höchstens ihr Zeitlimit. */
export function schaetzeDauer(plan, zeilen) {
  let erwartetSec = 0, hoechstensSec = 0
  for (const { aufgabe } of plan) {
    const gemessen = zeilen.filter((z) => z.task === aufgabe.name && FERTIG.includes(z.status) && z.mock !== true).map((z) => z.durationSec)
    const mittel = gemessen.length ? gemessen.reduce((s, x) => s + x, 0) / gemessen.length : aufgabe.typischSec
    erwartetSec += Math.min(aufgabe.zeitlimitSec, mittel) + START_SEC
    hoechstensSec += aufgabe.zeitlimitSec + START_SEC
  }
  return { erwartetSec: Math.round(erwartetSec), hoechstensSec: Math.round(hoechstensSec) }
}

/** Dauer in Worten: „unter 1 Minute“, „etwa 7 Minuten“, „etwa 1 Stunde 25 Minuten“. */
export function dauerText(sec) {
  if (sec < 60) return 'unter 1 Minute'
  const min = Math.round(sec / 60)
  const h = Math.floor(min / 60), m = min % 60
  const stunden = h ? `${h} Stunde${h === 1 ? '' : 'n'}` : ''
  const minuten = m ? `${m} Minute${m === 1 ? '' : 'n'}` : ''
  return `etwa ${[stunden, minuten].filter(Boolean).join(' ')}`
}

// ---- Auswertung ----------------------------------------------------------------------------------------------------------------

const mittel = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const rund = (x) => (x === null ? '–' : String(Math.round(x)))
const laeufe = (n) => `${n} ${n === 1 ? 'Lauf' : 'Läufe'}`

/**
 * Kurze deutsche Auswertung als Markdown. zeilen = Ergebniszeilen dieser Reihe; fehlende Läufe zählen als offen.
 * o.vergleich = eine zweite Reihe (z. B. „vorher“): dann steht ihre Spalte „bestanden“ daneben.
 */
export function auswertung(label, aufgaben, zeilen, wiederholungen, o = {}) {
  const fertig = zeilen.filter((z) => FERTIG.includes(z.status) && z.lauf <= wiederholungen && aufgaben.some((a) => a.name === z.task))
  const geplant = aufgaben.length * wiederholungen
  const n = (status, liste = fertig) => liste.filter((z) => z.status === status).length
  const offen = geplant - fertig.length
  const braucht = new Set(aufgaben.filter((a) => a.seedBesteht !== true).map((a) => a.name))
  const ohne = fertig.filter((z) => z.ohneAenderung === true && braucht.has(z.task))
  const abgelehnt = fertig.reduce((s, z) => s + (z.abgelehnt ?? 0), 0)
  const mitAbl = fertig.filter((z) => (z.abgelehnt ?? 0) > 0).length
  const kontrolle = fertig.filter((z) => aufgaben.find((a) => a.name === z.task)?.art === 'kontrolle')
  const modell = [...new Set(fertig.map((z) => z.modell).filter(Boolean))].join(', ')
  const mock = o.mock === true || (fertig.length > 0 && fertig.every((z) => z.mock === true))
  const out = []
  out.push(`# Messreihe „${label}“`, '')
  out.push(`Stand: ${new Date().toLocaleString('de-DE')} · ${aufgaben.length} Aufgaben × ${wiederholungen} ${wiederholungen === 1 ? 'Wiederholung' : 'Wiederholungen'}${modell ? ` · Modell: ${modell}` : ''}`)
  if (mock) out.push('', '**Diese Läufe liefen ohne Modell** (Mock): Sie zeigen nur, dass die Messreihe selbst läuft – nichts über dein Modell.')
  out.push('', `**${n('bestanden')} von ${geplant} Läufen bestanden.**${offen ? ` ${laeufe(offen)} ${offen === 1 ? 'fehlt' : 'fehlen'} noch – derselbe Befehl macht dort weiter.` : ''}`)
  out.push('', `bestanden: ${n('bestanden')} · falsch: ${n('falsch')} · Zeitlimit: ${n('zeitlimit')} · abgestürzt: ${n('abgestuerzt')}`, '')
  out.push(`- Werkzeug-Aufrufe je Lauf (Ø): ${rund(mittel(fertig.map((z) => z.aufrufe).filter((x) => typeof x === 'number')))}`)
  out.push(`- Abgelehnte Änderungen: ${abgelehnt}${abgelehnt ? ` (in ${laeufe(mitAbl).replace('Läufe', 'Läufen')})` : ''}`)
  out.push(`- Aufgehört ohne Änderung, obwohl etwas zu tun war: ${ohne.length}`)
  out.push(`- Dauer je Lauf (Ø): ${rund(mittel(fertig.map((z) => z.durationSec)))} s`)
  const mitFehler = mock ? 0 : fertig.filter((z) => z.forgeStatus === 'error').length
  if (mitFehler) out.push(`- Mit einem Fehler beendet (Forge meldete einen Fehler, z. B. vom Modell-Server – diese Läufe sagen wenig über das Modell): ${mitFehler}`)
  if (kontrolle.length) out.push(`- Kontrollaufgaben (ganz normale Aufgaben ohne Falle): ${n('bestanden', kontrolle)} von ${kontrolle.length} bestanden${n('bestanden', kontrolle) < kontrolle.length ? ' – fallen schon die durch, liegt es nicht an den Fallen' : ''}`)
  const vgl = o.vergleich
  out.push('', vgl ? `## Je Aufgabe – Vergleich mit „${vgl.label}“` : '## Je Aufgabe', '')
  out.push(`| Aufgabe | bestanden |${vgl ? ` ${vgl.label} |` : ''} falsch | Zeitlimit | abgestürzt | Aufrufe (Ø) | abgelehnte Änderungen | aufgehört ohne Änderung | Dauer s (Ø) |`)
  out.push(`|---|---:|${vgl ? '---:|' : ''}---:|---:|---:|---:|---:|---:|---:|`)
  for (const a of aufgaben) {
    const zs = fertig.filter((z) => z.task === a.name)
    const vz = vgl ? vgl.zeilen.filter((z) => z.task === a.name && FERTIG.includes(z.status)) : []
    const vglSpalte = vgl ? ` ${vz.length ? `${n('bestanden', vz)} von ${Math.max(vz.length, wiederholungen)}` : '–'} |` : ''
    out.push(`| ${a.titel} | ${n('bestanden', zs)} von ${wiederholungen} |${vglSpalte} ${n('falsch', zs)} | ${n('zeitlimit', zs)} | ${n('abgestuerzt', zs)} | ${rund(mittel(zs.map((z) => z.aufrufe).filter((x) => typeof x === 'number')))} | ${zs.reduce((s, z) => s + (z.abgelehnt ?? 0), 0)} | ${zs.filter((z) => z.ohneAenderung === true).length} | ${rund(mittel(zs.map((z) => z.durationSec)))} |`)
  }
  const gruende = fertig.filter((z) => z.status === 'falsch' && z.pruefung)
  if (gruende.length) {
    out.push('', '## Warum Läufe als falsch zählen', '')
    const gesehen = new Set()
    for (const z of gruende) {
      const text = `- ${aufgaben.find((a) => a.name === z.task)?.titel ?? z.task}: ${String(z.pruefung).replace(/^FALSCH: /, '')}`
      if (!gesehen.has(text)) { gesehen.add(text); out.push(text.slice(0, 380)) }
    }
  }
  out.push('', '## Was die Aufgaben prüfen', '')
  for (const a of aufgaben) out.push(`- **${a.titel}**: ${a.falle}`.slice(0, 390))
  out.push('', '## Lesehilfe', '')
  out.push('- „bestanden“ entscheidet ein Prüfprogramm je Aufgabe. Es sieht nur den Projektordner nach dem Lauf, nie die Protokolle von Forge.')
  out.push('- „falsch“ = Forge hat aufgehört, aber das Ergebnis stimmt nicht. „Zeitlimit“ = nicht rechtzeitig fertig. „abgestürzt“ = Forge selbst hat kein Ergebnis geliefert.')
  out.push('- „aufgehört ohne Änderung“ ist bei der Aufgabe „Schon erledigt“ richtig und überall sonst ein Befund.')
  out.push('- Gleiche Trefferzahl kann verschiedenes Verhalten verdecken: Aufrufe, abgelehnte Änderungen und Dauer mitlesen.')
  out.push('- Ein Modell streut von Lauf zu Lauf. Unterschiede von einem Lauf je Aufgabe sind noch kein Befund.')
  return out.join('\n') + '\n'
}

// ---- Ablauf --------------------------------------------------------------------------------------------------------------------

function liesZeilen(datei) {
  if (!existsSync(datei)) return []
  return readFileSync(datei, 'utf8').split('\n').filter((z) => z.trim()).flatMap((z) => { try { return [JSON.parse(z)] } catch { return [] } })
}

/** Modell-Einstellungen des Benutzers (nur Adresse und Modellangaben aus settings.json - keine Chats, kein Gedächtnis). */
function benutzerModell() {
  const appData = process.env.APPDATA || join(process.env.HOME || '', '.config')
  try {
    const m = JSON.parse(readFileSync(join(appData, 'Forge', 'settings.json'), 'utf8')).model
    if (!m || typeof m !== 'object') return {}
    const { apiKey: _weg, ...rest } = m
    return rest
  } catch {
    return {}
  }
}

/** Antwortet der Modell-Server? Nur eine Anfrage an die Adresse, die Forge selbst benutzt; es wird nichts gestartet. */
async function serverDa(baseUrl) {
  const basis = String(baseUrl).replace(/\/+$/, '')
  for (const pfad of ['/v1/models', '/models', '/health']) {
    try {
      const r = await fetch(basis + pfad, { signal: AbortSignal.timeout(4000) })
      if (r.ok) return true
    } catch { /* nächster Versuch */ }
  }
  return false
}

/** Ein Lauf einer Aufgabe: Projekt anlegen, Forge laufen lassen, prüfen, zählen. Gibt die Ergebniszeile zurück. */
async function laufAufgabe(args, aufgabe, lauf, ordner, deps) {
  const laufOrdner = join(ordner, 'laeufe', `${aufgabe.name}-${lauf}`)
  const proj = join(laufOrdner, 'projekt')
  const data = join(laufOrdner, 'data')
  rmSync(laufOrdner, { recursive: true, force: true })
  mkdirSync(join(data, 'Forge'), { recursive: true })
  cpSync(join(aufgabe.dir, 'seed'), proj, { recursive: true })
  const basis = { reihe: args.label, task: aufgabe.name, art: aufgabe.art, lauf, mock: args.mock === true }
  const fehlt = richteProjektEin(aufgabe, proj)
  if (fehlt.length) return { ...basis, status: 'blockiert', error: `Paket fehlt: ${fehlt.join(', ')} (im Forge-Ordner „npm install“ ausführen)` }
  if (aufgabe.verify) writeFileSync(join(proj, 'forge.json'), JSON.stringify({ verify: aufgabe.verify }, null, 2))
  const vorher = baumStand(proj)

  let srv = null
  let baseUrl = deps.baseUrl
  if (args.mock && !deps.attrappe) {
    const { startMockServer } = await import(pathToFileURL(join(root, 'test', 'mock-openai-server.mjs')).href)
    srv = await startMockServer(mockSkript(aufgabe))
    baseUrl = srv.url
  }
  const modell = args.mock ? {} : deps.modell
  // Lange Aufgabe: Kürz-Schwelle über die Einstellung senken (nie den Server mit kleinerem Fenster neu starten). Im Mock bleibt sie normal.
  const fenster = Number(modell.contextWindow) > 0 ? Number(modell.contextWindow) : 77824
  const kuerzen = aufgabe.kuerzenAbToken && !args.mock ? { compressThresholdPct: Math.min(100, Math.max(1, Math.round((aufgabe.kuerzenAbToken / fenster) * 1000) / 10)) } : {}
  const cfg = {
    baseUrl, cwd: proj, runTimeoutMs: aufgabe.zeitlimitSec * 1000,
    agent: { maxToolRounds: 40, commandTimeoutSec: 60, ...(aufgabe.agent ?? {}), ...kuerzen, ...Object.fromEntries((args.off ?? []).map((k) => [k, false])) },
    model: { ...modell },
    steps: [{ userInput: aufgabe.auftrag, mode: 'auto' }]
  }
  const cfgPath = join(data, 'bench.json')
  writeFileSync(cfgPath, JSON.stringify(cfg))

  let forge
  try {
    forge = await deps.starteForge({ cfgPath, data, proj, timeoutSec: aufgabe.zeitlimitSec })
  } finally {
    if (srv) await srv.close()
  }
  const zeile = forge.stdout.split('\n').find((l) => l.startsWith('FORGE_E2E_RESULT '))
  let status = 'abgestuerzt', forgeStatus = null, verifyGreen = false, runden = 0, tokens = 0, karten = null, laufWerte = null, error = null
  if (!zeile) error = `Kein Ergebnis von Forge (Exit ${forge.code}): ${String(forge.stderr).slice(-300)}`
  else {
    let r = null
    try { r = JSON.parse(zeile.slice('FORGE_E2E_RESULT '.length)) } catch { error = 'Ergebnis von Forge nicht lesbar' }
    if (r && !r.ok) error = String(r.error ?? 'Fehler in Forge').slice(0, 300)
    else if (r) {
      const s = r.steps?.[0] ?? {}
      karten = Array.isArray(s.toolCards) ? s.toolCards.length : null
      tokens = s.stats?.usedTokens ?? 0
      runden = s.stats?.rounds ?? 0
      laufWerte = r.lauf ?? null
      forgeStatus = s.runs?.[0]?.status ?? 'running'
      verifyGreen = !!s.runs?.[0]?.verifyGreen
      status = forgeStatus === 'running' ? 'zeitlimit' : 'offen'
    }
  }
  // Prüfen - auch nach einem Zeitlimit (der Status bleibt „zeitlimit“, das Ergebnis des Prüfers steht dabei)
  let pruefung = ''
  if (status !== 'abgestuerzt') {
    const p = pruefe(aufgabe, proj, laufOrdner)
    pruefung = p.ausgabe
    if (status === 'offen') status = p.ok ? 'bestanden' : 'falsch'
  }
  const zahlen = deps.forge.leseLaufZahlen(join(data, 'Forge'))
  const gezaehlt = zaehleAusZahlen(zahlen)
  return deps.forge.ergebnisZeile({
    ...basis, status, forgeStatus, verifyGreen,
    aufrufe: gezaehlt.aufrufe ?? karten, abgelehnt: gezaehlt.abgelehnt,
    ohneAenderung: status === 'abgestuerzt' ? null : gleicherStand(vorher, baumStand(proj)),
    durationSec: forge.durationSec, runden, tokens, pruefung, error,
    modell: args.mock ? null : (typeof modell.model === 'string' ? modell.model.slice(0, 80) : null),
    off: args.off ?? [], at: new Date().toISOString()
  }, laufWerte, zahlen, deps.commit)
}

const STATUS_WORT = { bestanden: 'bestanden', falsch: 'falsch', zeitlimit: 'Zeitlimit', abgestuerzt: 'abgestürzt', blockiert: 'blockiert' }

/**
 * Die ganze Reihe: Plan, Dauer ansagen, Lauf für Lauf (nie parallel), nach jedem Lauf eine Zeile in ergebnisse.jsonl, am Ende (und bei
 * Abbruch) die Auswertung als Datei. deps.starteForge/log sind austauschbar (Tests ohne Electron).
 */
export async function runReihe(args, deps = {}) {
  const log = deps.log ?? ((s) => console.log(s))
  const wiederholungen = Math.max(1, Math.floor(Number(args.repeat) || 1))
  let aufgaben = ladeAufgaben(args.aufgabenOrdner)
  if (args.nur?.length) {
    const unbekannt = args.nur.filter((n) => !aufgaben.some((a) => a.name === n))
    if (unbekannt.length) throw new Error(`--nur: unbekannte Aufgabe ${unbekannt.join(', ')} (es gibt: ${aufgaben.map((a) => a.name).join(', ')})`)
    aufgaben = aufgaben.filter((a) => args.nur.includes(a.name))
  }
  // Läufe ohne Modell liegen in einem eigenen Ordner (mock-<name>): Sie zählen nie als fertige Läufe der echten Reihe gleichen Namens
  const vorsatz = args.mock ? 'mock-' : ''
  const ordner = join(args.out ?? join(root, 'bench-out'), 'reihe', vorsatz + args.label)
  if (args.neu) rmSync(ordner, { recursive: true, force: true })
  mkdirSync(ordner, { recursive: true })
  const datei = join(ordner, 'ergebnisse.jsonl')
  const auswertungPfad = join(ordner, 'auswertung.md')
  const zeilen = liesZeilen(datei)
  // halb geschriebene letzte Zeile (Rechner aus): das nächste Ergebnis beginnt in einer neuen Zeile
  try { if (existsSync(datei) && !/\n$/.test(readFileSync(datei, 'utf8'))) appendFileSync(datei, '\n') } catch { /* dann eben beim Anhängen */ }
  const plan = planeLaeufe(aufgaben, wiederholungen, zeilen)
  const gesamt = aufgaben.length * wiederholungen
  const schreibeAuswertung = () => {
    const andere = args.label !== 'vorher' ? liesZeilen(join(ordner, '..', `${vorsatz}vorher`, 'ergebnisse.jsonl')) : []
    writeFileSync(auswertungPfad, auswertung(args.label, aufgaben, zeilen, wiederholungen, { mock: args.mock === true, ...(andere.length ? { vergleich: { label: 'vorher', zeilen: andere } } : {}) }))
  }

  const modell = args.mock ? {} : (deps.modell ?? benutzerModell())
  // Antwortet der Server? Mit einer Attrappe statt Forge (Tests) nur, wenn die Prüfung mitgegeben wird.
  const serverAntwortet = args.mock ? null : (deps.serverDa ?? (deps.starteForge ? null : serverDa))
  const baseUrl = args.mock ? 'http://127.0.0.1:9' : (modell.baseUrl || 'http://127.0.0.1:8080')
  log(`Messreihe „${args.label}“: ${aufgaben.length} Aufgaben × ${wiederholungen} = ${laeufe(gesamt)}${args.mock ? ' · ohne Modell (Mock)' : ` · Modell-Server ${baseUrl}`}`)
  if (gesamt - plan.length > 0) log(`${gesamt - plan.length} von ${gesamt} Läufen sind schon fertig – es geht dort weiter.`)
  if (!plan.length) {
    schreibeAuswertung()
    log(`Alles fertig. Auswertung: ${auswertungPfad}\n(Noch einmal von vorn: denselben Befehl mit --neu, oder ein anderer Name mit --label.)`)
    return { zeilen, auswertungPfad, abgebrochen: false, blockiert: 0 }
  }
  if (serverAntwortet && !(await serverAntwortet(baseUrl))) {
    log(`Der Modell-Server unter ${baseUrl} antwortet nicht. Bitte zuerst llama-swap starten (wie sonst auch) und den Befehl wiederholen.\nEs wurde nichts gestartet und nichts gemessen.`)
    return { zeilen, auswertungPfad, abgebrochen: false, blockiert: plan.length }
  }
  // ohne Modell dauert ein Lauf nur den Start von Forge
  const dauer = args.mock ? { erwartetSec: plan.length * 6, hoechstensSec: plan.length * 60 } : schaetzeDauer(plan, zeilen)
  log(`Noch ${laeufe(plan.length)}. Das dauert ${dauerText(dauer.erwartetSec)}, höchstens ${dauerText(dauer.hoechstensSec)} (wenn jeder Lauf sein Zeitlimit ausschöpft).`)
  log('Abbrechen jederzeit mit Strg+C – derselbe Befehl macht später an dieser Stelle weiter. Während der Messung bitte nicht mit demselben Modell arbeiten.\n')

  const forge = deps.forge ?? (await ladeForge())
  const laufDeps = { forge, starteForge: deps.starteForge ?? forge.starteForge, attrappe: !!deps.starteForge, baseUrl, modell: (({ baseUrl: _b, ...rest }) => rest)(modell), commit: forge.arbeitsbaumCommit() }
  let abgebrochen = false
  let blockiert = 0
  let serverWeg = false
  const beiStrgC = () => { abgebrochen = true; forge.stoppeForge() }
  process.once('SIGINT', beiStrgC)
  try {
    for (let i = 0; i < plan.length; i++) {
      const { aufgabe, lauf } = plan[i]
      let z
      try {
        z = await laufAufgabe(args, aufgabe, lauf, ordner, laufDeps)
      } catch (e) {
        if (e?.abbruch) abgebrochen = true
        else if (!abgebrochen) z = { reihe: args.label, task: aufgabe.name, art: aufgabe.art, lauf, mock: args.mock === true, status: 'blockiert', error: String(e?.message ?? e).split('\n')[0].slice(0, 300) }
      }
      // Strg+C trifft Forge und dieses Skript zugleich; kommt das Signal hier einen Augenblick später an, darf der Lauf nicht als abgestürzt zählen
      if (!abgebrochen && z?.status === 'abgestuerzt') await new Promise((r) => setTimeout(r, 300))
      if (abgebrochen) break // der angefangene Lauf zählt nicht
      // Forge meldet einen Fehler und der Modell-Server antwortet nicht mehr: nichts mehr messen (jeder weitere Lauf wäre „falsch“, „Schon erledigt“ sogar „bestanden“)
      if (serverAntwortet && z.forgeStatus === 'error' && !(await serverAntwortet(baseUrl))) {
        blockiert += plan.length - i
        serverWeg = true
        log(`\nDer Modell-Server unter ${baseUrl} antwortet nicht mehr. Die Messung hört hier auf; der letzte Lauf zählt nicht.\nBitte llama-swap wieder starten (wie sonst auch) und denselben Befehl wiederholen – er macht an dieser Stelle weiter.`)
        break
      }
      const nr = `[${String(i + 1).padStart(String(plan.length).length)}/${plan.length}]`
      if (z.status === 'blockiert') {
        blockiert++
        log(`${nr} ${aufgabe.titel} (${lauf}/${wiederholungen}): blockiert – ${z.error}`)
        continue // nicht gespeichert: der nächste Anlauf versucht es wieder
      }
      zeilen.push(z)
      appendFileSync(datei, JSON.stringify(z) + '\n')
      const rest = args.mock ? { erwartetSec: (plan.length - i - 1) * 6 } : schaetzeDauer(plan.slice(i + 1), zeilen)
      log(`${nr} ${aufgabe.titel} (${lauf}/${wiederholungen}): ${STATUS_WORT[z.status]} · ${Math.round(z.durationSec)} s · ${z.aufrufe ?? '?'} Aufrufe${z.abgelehnt ? ` · ${z.abgelehnt} abgelehnt` : ''}${z.ohneAenderung ? ' · ohne Änderung' : ''}${i + 1 < plan.length ? ` · noch ${dauerText(rest.erwartetSec)}` : ''}`)
    }
  } finally {
    process.removeListener('SIGINT', beiStrgC)
  }
  schreibeAuswertung()
  if (abgebrochen) log(`\nAbgebrochen. Mit demselben Befehl geht es an dieser Stelle weiter. Zwischenstand: ${auswertungPfad}`)
  else if (serverWeg) log(`Zwischenstand: ${auswertungPfad}`)
  else log(`\nFertig${blockiert ? ` (${laeufe(blockiert)} blockiert – siehe oben)` : ''}. Auswertung: ${auswertungPfad}`)
  return { zeilen, auswertungPfad, abgebrochen, blockiert }
}
