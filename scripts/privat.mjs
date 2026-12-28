// Prueft, dass nichts Privates ins Repository geraet: echte Ordner mit Benutzernamen, E-Mail-Adressen, Links auf private Seiten, Schluessel.
//   node scripts/privat.mjs                          alle verfolgten Dateien (auch in jedem Test-Lauf: test/privat.test.ts)
//   node scripts/privat.mjs --push <Name> <Adresse>  alles, was ein "git push" hochladen wuerde (ruft .githooks/pre-push auf)
// Eigene Woerter (Name, Ort, Ordner ...) stehen NIE hier, sondern in einer Textdatei ausserhalb der Versionsverwaltung, ein Begriff je Zeile:
//   .git/privat-woerter.txt oder die Datei aus der Umgebungsvariablen FORGE_PRIVAT. Zeilen mit # zaehlen nicht.
//   Ab fuenf Buchstaben zaehlt ein Begriff auch als Teil eines Wortes ("Muster" trifft Musters, mustersche, forge-muster), kuerzere nur als
//   ganzes Wort. Mehrere Woerter in einer Zeile gelten zusammen, was auch immer dazwischen steht ("Ordner Unterordner" trifft Ordner\Unterordner).
//   node scripts/privat.mjs --ohne-liste             legt eine leere Liste an: "ich habe keine eigenen Woerter" (sonst lehnt der Push ab)
// Ohne Zutun zaehlen beim Push und bei "npm run privat" auch der Anmeldename, der Rechnername und der Name aus "git config --global" dieses PCs.
//   Ist so ein Wort harmlos (der PC heisst wie eine Pflanze), nimmt eine Zeile "!wort" in derselben Datei es aus.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Liegt diese Datei im Repository, ist es fuer die Oeffentlichkeit gedacht: Links auf Sitzungen sind auch in Commit-Texten
 *  verboten, und ohne eigene Wortliste geht kein Push hinaus. */
export const MARKE = 'build/oeffentlich.txt'

/** Erfundene und allgemeine Namen in Beispielpfaden (C:\Users\..., /home/...). */
const NAMEN = new Set(['jürgen müller', 'anna beispiel', ...('anna erfunden test testnutzer demo ich du jürgen name dein deinname forge anderer benutzer public default runner u x a o user ' +
  'max maxmustermann mustermann erika bob alice node ubuntu debian fedora runneradmin vscode codespace pi linuxbrew username benutzername').split(' ')])
// Zeichen eines Ordnernamens; ein Windows-Name darf Leerzeichen haben ("C:\Users\Anna Beispiel\..."), er reicht dann bis zum naechsten Strich
const N = String.raw`[^\\/"'\`<>|:*?\s,;)“”„…$%{}]+`, DAVOR = String.raw`(?:^|[^\w.-])`
const PFADE = [
  String.raw`(?:[A-Za-z]:|${DAVOR}/(?:(?:mnt|cygdrive)/)?[a-z]|/mnt/[a-z]+)(?<t>[\\/])+Users[\\/]+(?<name>${N}(?: ${N}){1,3}(?=\k<t>)|${N})`,
  String.raw`${DAVOR}/home/(?<name>${N})`,
  String.raw`(?:^|[^\w.:\\/-])/Users/(?<name>${N})`,
  String.raw`${DAVOR}/run/media/(?<name>${N})`,
  String.raw`${DAVOR}/media/(?<name>${N})(?=/)`
].map((re) => new RegExp(re, 'gi'))
/** Ordner unter /media, die keinen Benutzer nennen. */
const MEDIEN = new Set('usb usb0 cdrom cdrom0 dvd floppy disk external bilder images image img video videos audio icons alt'.split(' '))
const VOR_AT = /[\p{L}\p{N}._%+-]+$/u, NACH_AT = /^@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/u
/** Absender ohne Postfach: nur von Diensten, deren Werkzeuge hier Commits schreiben - noreply@ einer eigenen Domain nennt deren Besitzer. */
const DIENST = /^no-?reply@(?:anthropic|github|openai|google|cursor)\.com$/i
/** Erlaubte Adressen: erfundene, Dienste. GSAP: Lizenzvermerk; izs: Hinweis eines npm-Pakets in package-lock.json. */
const MAIL_OK = /@(?:(?:[\w-]+\.)*(?:users\.noreply\.github\.com|example\.(?:com|org|net)|beispiel\.de|host\.de)|[\w.-]+\.(?:example|invalid|test|localhost))$|^git@[\w.-]+$|^support@github\.com$|^jack@greensock\.com$|^x@y\.z$|^i@izs\.me$/i
/** Sieht nur aus wie eine Adresse: paket@1.2.3, logo@2x.png */
const KEINE_MAIL = /@\d+\.\d+\.\d+|@\d+(?:\.\d+)?x\.[a-z]+$/i
const SITZUNG = /claude\.ai\/code\/session_/i
const VERBOTEN = [
  ['Link auf eine private Seite', /claude\.ai\/(?:code|chat|share|project|artifact|public)\/[\w-]{6,}|chatgpt\.com\/(?:c|share|g)\/[\w-]{6,}|gemini\.google\.com\/(?:app|share)\/\w{6,}/i],
  ['Kennung einer Sitzung oder eines Kontos', /\b(?:session|org|user|env|proj)_[A-Za-z0-9]{20,}\b/],
  ['Schluessel oder Token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{80,}\b|\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/],
  // Hugging Face, Google, GitLab, npm, Groq, Slack, Anmelde-Token (JWT), WireGuard
  ['Schluessel oder Token', /\bhf_[A-Za-z0-9]{30,}\b|\bAIza[0-9A-Za-z_-]{35}|\bglpat-[\w-]{20,}|\bnpm_[A-Za-z0-9]{36}\b|\bgsk_[A-Za-z0-9]{40,}\b|\bxox[abeprs]-[\w-]{20,}|\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}|\b(?:Private|Preshared)Key *= *[A-Za-z0-9+/]{43}=/],
  ['echter Rechnername', /\b(?:DESKTOP|LAPTOP)-(?=[A-Z0-9]*\d)[A-Z0-9]{7}\b/],
  ['eigene Router-Adresse', /\b[a-z0-9]{12,}\.myfritz\.net\b/i]
]
/** Diese Dateien gehoeren nie ins Repository. */
const NIE = [/^FORGE\.md$/i, /(?:^|\/)__pycache__\//, /\.pyc$/, /\.(?:keystore|jks|p12|pfx)$/i, /(?:^|\/)keystore\.properties$/, /(?:^|\/)\.env$/, /(?:^|\/)settings\.local\.json$/, /(?:^|\/)privat-woerter\.txt$/]
/** Bilder, Schriften, Pakete: meist Zufallszeichen. Ob es wirklich keine Textdatei ist, entscheidet der Inhalt (istBinaer). */
const BINAER = /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|jar|pdf|zip|gz)$/i

const umgebung = { ...process.env, LC_ALL: 'C' }
const git = (dir, a, input) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 30, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], input, env: umgebung })
const versuch = (f, sonst) => { try { return f() } catch { return sonst } }

// ---- Eigene Woerter ----

/** Suchmuster zu einem Begriff aus der eigenen Liste; ganz = nie als Teil eines Wortes. */
export function muster(begriff, ganz = false) {
  const teile = begriff.normalize('NFC').match(/[\p{L}\p{N}]+/gu)
  if (!teile) return null
  const laut = { ä: '(?:ä|ae)', ö: '(?:ö|oe)', ü: '(?:ü|ue)', ß: '(?:ß|ss)' }
  const kern = teile.map((t) => t.toLowerCase().replace(/[äöüß]/g, (c) => laut[c])).join('[^\\p{L}\\p{N}]{0,3}')
  const re = new RegExp(teile.join('').length >= 5 && !ganz ? kern : `(?<![\\p{L}\\p{N}])${kern}(?:e?s|sch(?:e[mnrs]?)?)?(?![\\p{L}\\p{N}])`, 'giu')
  return Object.assign(re, { winzig: teile.join('').length < 4 })
}

/** Text einer selbst angelegten Datei, wie Windows sie auch speichert: UTF-16 (PowerShell, Editor), alte Zeichentabelle, sonst UTF-8. */
function gespeichert(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le')
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le')
  return b.toString(b.toString('utf8').includes('\ufffd') ? 'latin1' : 'utf8')
}

/** Die eigene Liste: { datei, da, liste, erlaubt } - da = es gibt die Datei, liste = null, wenn nichts darin steht. Nennt FORGE_PRIVAT eine Datei, die fehlt, ist das ein Fehler. */
export function eigeneWoerter(dir) {
  const genannt = process.env.FORGE_PRIVAT
  const ablage = versuch(() => resolve(dir, git(dir, ['rev-parse', '--git-common-dir']).trim()), null)
  const datei = genannt || (ablage && join(ablage, 'privat-woerter.txt'))
  if (!datei || !existsSync(datei)) {
    if (genannt) throw new Error('Die Datei aus der Umgebungsvariablen FORGE_PRIVAT gibt es nicht.')
    return { datei, da: false, liste: null, erlaubt: [] }
  }
  const zeilen = gespeichert(readFileSync(datei)).split(/\r?\n/).map((z) => z.trim()).filter((z) => z && !z.startsWith('#'))
  const liste = zeilen.filter((z) => z[0] !== '!').map((z) => muster(z)).filter(Boolean)
  return { datei, da: true, liste: liste.length ? liste : null, erlaubt: zeilen.filter((z) => z[0] === '!').map((z) => z.slice(1)) }
}

/** Woerter, die keinen Menschen und keinen PC verraten. */
const ALLGEMEIN = new Set([...NAMEN, ...('root admin administrator gast guest desktop laptop notebook computer rechner pc server host localhost local home ' +
  'system windows win linux mac macbook android dev developer build gaming office arbeit privat work vm container docker github').split(' ')])
/**
 * Begriffe, die dieser PC selbst kennt: Anmeldename, Rechnername, Name und Mail-Adresse aus den Git-Einstellungen. Sie werden nirgends
 * aufgeschrieben. Nicht dabei: Allgemeines, Werkzeuge, weniger als vier Buchstaben und was ohnehin oeffentlich ist (GitHub-Name, offen).
 */
export function namenDiesesPCs({ anmeldung = '', rechner = '', name = '', mail = '', offen = [] }) {
  const teile = (s) => s.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const konto = KONTO.exec(mail)?.[1]
  const frei = new Set([...offen, konto ?? ''].map((s) => teile(s).join('')))
  const taugt = (s) => (s.match(/\p{L}/gu) ?? []).length >= 4 && !frei.has(teile(s).join('')) && !WERKZEUGE.test(s) && !teile(s).every((t) => ALLGEMEIN.has(t) || /^\d+$/.test(t))
  const ganze = [anmeldung, rechner.split('.')[0], name, konto || DIENST.test(mail) ? '' : mail.split('@')[0]].map((s) => s.trim()).filter(taugt)
  const einzeln = ganze.includes(name.trim()) && teile(name).length > 1 ? name.split(/[^\p{L}\p{N}]+/u).filter(taugt) : [] // Vor- und Nachname auch allein, aber nur als ganzes Wort
  return [...new Set(ganze)].map((s) => muster(s)).concat(einzeln.map((s) => muster(s, true))).map((re) => Object.assign(re, { art: 'Name dieses PCs oder aus deinen Git-Einstellungen' }))
}
function eigeneNamen(dir, adresse = '', erlaubt = []) {
  const g = (k) => versuch(() => git(dir, ['config', '--global', '--get', k]).trim(), '')
  const besitzer = [adresse, versuch(() => git(dir, ['remote', '-v']), '')].join('\n').matchAll(/github\.com[/:]([\w-]+)\//gi)
  return namenDiesesPCs({ anmeldung: versuch(() => userInfo().username, ''), rechner: hostname(), name: g('user.name'), mail: g('user.email'), offen: [...erlaubt, ...[...besitzer].map((m) => m[1])] })
}

// ---- Text und Dateien ----

/** Eingebettete Bilder, Schriften und Pruefsummen: Zufallszeichen, keine Woerter. */
const ohneDaten = (t) => t.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+/g, ' ').replace(/\bsha(?:1|256|384|512)-[A-Za-z0-9+/=]+/g, ' ')
const kurz = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 60)
/** Ein Dateiname fuer die Ausgabe: Steuerzeichen koennten sie veraendern. */
const zeig = (d) => d.replace(/[\x00-\x1f\x7f]/g, '?')
/** Benutzername eines gefundenen Pfads, '' = erlaubt oder gar kein Name (etwa ein Stueck eines Suchmusters). */
const fremderName = (m) => {
  const n = m.groups.name.replace(/[.\\]+$/, '').toLowerCase()
  return !/^[\p{L}\p{N}_]/u.test(n) || NAMEN.has(n) || n.split(' ').every((t) => NAMEN.has(t)) || (/\/media\//i.test(m[0]) && MEDIEN.has(n)) ? '' : n
}
/** Mail-Adressen: { index, mail }. Vom @ aus gesucht, das ist auch bei grossen Dateien schnell. */
function* adressen(text) {
  for (let i = text.indexOf('@'); i >= 0; i = text.indexOf('@', i + 1)) {
    const vor = VOR_AT.exec(text.slice(Math.max(0, i - 80), i)), nach = vor && NACH_AT.exec(text.slice(i, i + 260))
    if (nach) yield { index: i - vor[0].length, mail: vor[0] + nach[0] }
  }
}
const pfade = (text) => PFADE.flatMap((re) => [...text.matchAll(re)]).filter(fremderName)

const EIGEN = 'Wort aus deiner eigenen Liste'
/** Funde in einem Text: { zeile, art }. art nennt nie das eigene Wort, nur dass eines dasteht. */
export function funde(roh, liste = null) {
  const text = ohneDaten(roh).normalize('NFC'), aus = []
  const dazu = (i, art) => aus.push({ zeile: text.slice(0, i).split('\n').length, art })
  for (const m of pfade(text)) dazu(m.index + m[0].length, `Ordner eines Benutzers: ${kurz(m[0])}`)
  for (const { index, mail } of adressen(text)) if (!MAIL_OK.test(mail) && !DIENST.test(mail) && !KEINE_MAIL.test(mail)) dazu(index, `E-Mail-Adresse: ${mail}`)
  for (const [art, re] of VERBOTEN) { const m = re.exec(text); if (m) dazu(m.index, art) }
  for (const re of liste ?? []) for (const m of text.matchAll(re)) dazu(m.index, re.art ?? EIGEN)
  return aus
}

const utf16 = (b) => [b.toString('utf16le'), b.subarray(1).toString('utf16le')] // ab dem zweiten Byte: ungerader Anfang und die andere Byte-Reihenfolge
/**
 * Inhalt einer Datei als Text, in jeder Lesart, die in Frage kommt - entschieden am Inhalt, nicht an dem, was git fuer binaer haelt.
 * Nullbytes oder die Kennung am Anfang: auch UTF-16 (so schreibt ">" in Windows PowerShell 5.1, ">>" sogar mitten in eine andere Datei).
 */
function texte(b) {
  const kennung = b.length > 1 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)), utf8 = b.toString('utf8')
  if (kennung || b.includes(0)) return [...utf16(b), utf8, b.toString('latin1')]
  return utf8.includes('\ufffd') ? [utf8, b.toString('latin1')] : [utf8]
}
/** Bild, Schrift, Paket. Traegt eine gewoehnliche Textdatei so eine Endung, gilt sie als Text. */
const istBinaer = (d, b) => BINAER.test(d) && (b.includes(0) || b.toString('utf8').includes('\ufffd'))
/** Lesbare Stellen zwischen Zufallszeichen: Dort steht, was ein Programm hineingeschrieben hat (Titel, Autor, Dateinamen). */
const LESBAR = /[\x20-\x7e\0\t\r\näöüÄÖÜß]{12,}/g

/** Bilder und Pakete: Ordner, Schluessel und eigene Woerter - Adressen waeren dort Zufall, Woerter mit weniger als vier Zeichen ausserhalb lesbarer Stellen auch. */
function binaerFunde(b, liste) {
  const aus = new Set()
  for (const t of [b.toString('latin1'), b.toString('utf8').normalize('NFC'), ...utf16(b)]) {
    if (pfade(t).length) aus.add('Ordner eines Benutzers in einer Binaerdatei')
    for (const [art, re] of VERBOTEN) if (re.test(t)) aus.add(`${art} in einer Binaerdatei`)
    let lesbar = null
    for (const re of liste ?? []) if ((re.winzig ? (lesbar ??= (t.match(LESBAR) ?? []).join('\ufffd')) : t).search(re) >= 0) aus.add(`${re.art ?? EIGEN} in einer Binaerdatei`)
  }
  return [...aus]
}
/** Funde im Inhalt einer Datei, jede Stelle einmal. alte = vorige Fassungen: Zeilen, die schon darin stehen, zaehlen nicht. */
function inhaltFunde(d, b, liste, alte = []) {
  if (istBinaer(d, b)) return binaerFunde(b, liste).map((art) => ({ zeile: 0, art }))
  const bekannt = new Set(alte.flatMap(texte).flatMap((t) => t.split(/\r?\n/))), aus = new Map()
  for (const t of texte(b)) {
    const neu = bekannt.size ? t.split(/\r?\n/).map((z) => (z && bekannt.has(z) ? '\0\0\0\0' : z)).join('\n') : t // die Luecke haelt Zeilen auseinander, die nicht zusammengehoeren
    for (const f of funde(neu, liste)) aus.set(`${f.zeile} ${f.art}`, f)
  }
  return [...aus.values()]
}
const nameFunde = (d, liste) => [...(NIE.some((re) => re.test(d)) ? ['gehoert nicht ins Repository'] : []), ...funde(d, liste).map((f) => `Dateiname: ${f.art}`)]

export const verfolgt = (dir) => git(dir, ['ls-files', '-z']).split('\0').filter(Boolean)

/** Alle verfolgten Dateien eines Ordners pruefen (Inhalt und Dateiname). Ergebnis: "Datei:Zeile Art". */
export function pruefe(dir, dateien = verfolgt(dir), liste = eigeneWoerter(dir).liste) {
  const aus = []
  for (const d of dateien) {
    for (const art of nameFunde(d, liste)) aus.push(`${zeig(d)}: ${art}`)
    // geloescht, aber noch nicht vorgemerkt: nichts zu pruefen; eine Verknuepfung nennt nur ihr Ziel
    const b = versuch(() => (lstatSync(join(dir, d)).isSymbolicLink() ? Buffer.from(readlinkSync(join(dir, d))) : readFileSync(join(dir, d))), null)
    if (b) for (const f of inhaltFunde(d, b, liste)) aus.push(`${zeig(d)}${f.zeile ? `:${f.zeile}` : ':'} ${f.art}`)
  }
  return aus
}

// ---- Hochladen ----

/** Namen, die Werkzeuge in Commits tragen. Bei einer noreply-Adresse von GitHub zaehlt stattdessen der Name aus der Adresse. */
const WERKZEUGE = /^(?:claude(?: (?:code|opus|sonnet|haiku|fable|\d[\d.]*))*|gemini(?: cli)?|codex|copilot|cursor|forge|github|github-actions\[bot\])$/i
/** noreply-Adresse von GitHub: der GitHub-Name darin. */
const KONTO = /^(?:\d+\+)?([^@\s]+)@users\.noreply\.github\.com$/i
const NAME = 'Name ist nicht der GitHub-Name'
/** Was an Name oder Adresse eines Autors nicht stimmt; null = in Ordnung. */
export function autorFehler(name, mail) {
  const konto = KONTO.exec(mail)
  if (!konto && !DIENST.test(mail)) return 'echte E-Mail-Adresse'
  if (konto ? name.toLowerCase() === konto[1].toLowerCase() || WERKZEUGE.test(name) : WERKZEUGE.test(name)) return null
  return NAME
}

/** Objekte aus git auf einmal lesen: Kennung -> Inhalt. Was fehlt, fehlt in der Antwort. */
function lies(dir, shas) {
  const roh = execFileSync('git', ['cat-file', '--batch'], { cwd: dir, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'ignore'], input: [...new Set(shas)].join('\n') + '\n', env: umgebung })
  const aus = new Map()
  for (let i = 0; i < roh.length;) {
    const ende = roh.indexOf(10, i), [sha, , laenge] = roh.toString('latin1', i, ende).split(' ')
    if (laenge === undefined) { i = ende + 1; continue }
    aus.set(sha, roh.subarray(ende + 1, ende + 1 + Number(laenge)))
    i = ende + 2 + Number(laenge)
  }
  return aus
}

/**
 * Dateien, die ein Commit neu hat oder aendert: { sha, pfad, neu, alte }. Aus der Liste von git mit Nullbytes, nicht aus dem Text eines Vergleichs:
 * so stimmt jeder Name (Backslash, Anfuehrungszeichen, Zeilenumbruch), und keine Einstellung (.gitattributes) versteckt einen Inhalt.
 * Bei Zusammenfuehrungen nur Dateien, die in keinem der Staende so standen.
 */
function geaenderte(dir, shas) {
  const t = git(dir, ['diff-tree', '--stdin', '-r', '-z', '--root', '--no-renames', '--no-abbrev', '-c'], shas.join('\n') + '\n').split('\0'), aus = []
  for (let i = 0, sha = ''; i < t.length; i++) {
    if (t[i][0] !== ':') { sha = t[i]; continue }
    // ":Rechte ... Kennung ... Art", bei n Vorgaengern n Doppelpunkte und je n+1 Rechte und Kennungen (die letzte ist die neue)
    const n = /^:+/.exec(t[i])[0].length, f = t[i].slice(n).split(' '), pfad = t[++i], neu = f[2 * n + 1]
    if (!NULL.test(neu)) aus.push({ sha, pfad, neu: f[n] === '160000' ? null : neu, alte: f.slice(n + 1, 2 * n + 1).filter((s, k) => !NULL.test(s) && f[k] !== '160000') })
  }
  return aus
}
/** Wie oben mit den Inhalten (inhalt, vorher), in Stuecken von etwa 64 MB. */
function* mitInhalt(dir, dateien) {
  const alle = [...new Set(dateien.flatMap((d) => [d.neu, ...d.alte]).filter(Boolean))]
  const gross = new Map((alle.length ? git(dir, ['cat-file', '--batch-check=%(objectname) %(objectsize)'], alle.join('\n') + '\n') : '').split('\n').map((z) => z.split(' ')).map(([s, g]) => [s, Number(g) || 0]))
  for (let i = 0; i < dateien.length;) {
    const teil = []
    for (let summe = 0; i < dateien.length && (!teil.length || summe < 1 << 26); i++) { teil.push(dateien[i]); for (const s of [dateien[i].neu, ...dateien[i].alte]) summe += gross.get(s) ?? 0 }
    const b = lies(dir, teil.flatMap((d) => [d.neu, ...d.alte]).filter(Boolean))
    for (const d of teil) yield { ...d, inhalt: d.neu && b.get(d.neu), vorher: d.alte.map((s) => b.get(s)).filter(Boolean) }
  }
}

const OHNE_LISTE = ['PUSH ABGELEHNT: Hier fehlt deine Liste privater Woerter. Ohne sie faellt ein Spitzname oder ein eigener Ordner niemandem auf, und auf GitHub',
  'waere er fuer immer zu sehen. So geht es weiter, danach noch einmal pushen:', ' Lege die Textdatei privat-woerter.txt im Ordner .git an, ein Begriff je Zeile (Spitzname, Teile der Mail-Adresse, eigene Ordner).',
  ' Sie wird nie hochgeladen. Hast du sie schon in einem anderen Ordner, kopiere sie von dort.',
  ' Es gibt keine solchen Woerter, oder du arbeitest in einer Cloud-Sitzung und kennst sie nicht? Dann bestaetige das mit:', '  node scripts/privat.mjs --ohne-liste'].join('\n')
const NULL = /^0*$/
/**
 * Prueft einen Push. zeilen = Eingabe des Hooks ("<Zweig> <sha> <Zweig am Server> <sha am Server>"). Ergebnis: Text der Ablehnung oder null.
 * ohneListe = es gibt keine eigene Wortliste: Traegt der Stand die MARKE, wird dann abgelehnt.
 * Neu ist, was der Server SELBST nicht hat - gefragt wird er direkt, nicht die gemerkten Zweige im Ordner (sie koennen von einem anderen Server stammen).
 */
export function pruefePush(dir, zeilen, remote, adresse, liste = eigeneWoerter(dir).liste, ohneListe = false) {
  const pushes = zeilen.map((z) => z.trim().split(/\s+/)).filter((p) => p.length === 4 && !NULL.test(p[1]))
  if (!pushes.length) return null
  const vorhanden = (shas) => shas.length ? git(dir, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], shas.map((s) => `${s}^{commit}`).join('\n') + '\n').split('\n').filter((z) => / commit$/.test(z)).map((z) => z.split(' ')[0]) : []
  let refs = []
  if (adresse) try { refs = git(dir, ['ls-remote', adresse]).split('\n').filter(Boolean).map((z) => z.split('\t')) } catch { throw new Error('Der Server antwortet nicht, es ist nicht zu sehen, was dort schon liegt.') }
  const kopf = refs.find(([, n]) => n === 'HEAD') ?? refs.find(([, n]) => n.startsWith('refs/heads/'))
  // Der Server ist weiter als dieser Ordner: seinen Hauptzweig dazuholen (nur die Daten, kein Zweig aendert sich), sonst gilt Altes als neu
  if (kopf && !vorhanden([kopf[0]]).length) versuch(() => git(dir, ['fetch', '-q', '--no-tags', '--no-write-fetch-head', adresse, kopf[1]]), '')
  const bekannt = [...new Set(vorhanden([...refs.map(([s]) => s), ...pushes.map((p) => p[3]).filter((s) => !NULL.test(s))]))]

  const hatMarke = (sha) => versuch(() => (git(dir, ['cat-file', '-e', `${sha}^{commit}:${MARKE}`]), true), false)
  const flach = versuch(() => git(dir, ['rev-parse', '--is-shallow-repository']).trim() === 'true', false)
  const wurzeln = (shas) => (shas.length ? git(dir, ['rev-list', '--max-parents=0', '--stdin'], shas.join('\n') + '\n').split('\n').filter(Boolean) : [])
  const commits = (sha) => git(dir, ['rev-parse', '-q', '--verify', `${sha}^{commit}`]).trim()
  const koepfe = pushes.map((p) => versuch(() => commits(p[1]), null)).filter(Boolean)
  const streng = [...koepfe, ...(kopf ? vorhanden([kopf[0]]) : [])].some(hatMarke)
  if (streng && ohneListe) return OHNE_LISTE
  if (kopf && !bekannt.length) throw new Error('Der Stand auf dem Server laesst sich nicht holen, es ist nicht zu sehen, was dort schon liegt. Erst  git fetch , dann noch einmal pushen.')
  // Liegt auf dem Server schon etwas, muss jeder Anfang der Historie dort bekannt sein. Der Anfang einer unvollstaendigen Kopie ist keiner.
  const da = new Set(wurzeln(bekannt))
  if ((bekannt.length || flach) && wurzeln(koepfe).some((w) => !da.has(w))) {
    return ['PUSH ABGELEHNT: Die Historie in diesem Ordner gehoert zu einem anderen Repository. Der Server kennt sie nicht, sie kaeme komplett mit.',
      'So geht es richtig: frisch klonen und nur deine Aenderung hineinkopieren:', `  git clone ${adresse || 'ADRESSE'} forge-frisch`,
      'Soll der Ordner mit seinem eigenen Repository verbunden bleiben, gib ihm dessen Adresse:', `  git remote set-url ${remote || 'origin'} ADRESSE-DES-ANDEREN-REPOSITORYS`].join('\n')
  }

  const neu = koepfe.length ? git(dir, ['rev-list', '--topo-order', '--stdin'], [...koepfe, ...bekannt.map((s) => `^${s}`)].join('\n') + '\n').split('\n').filter(Boolean) : []
  const aus = [] // { sha, art, text }
  const dazu = (sha, art, text) => aus.push({ sha, art, text })
  for (const p of pushes) {
    if (funde(p[2], liste).length) dazu('', 'name', `Zweig oder Etikett: der Name selbst (${funde(p[2], liste)[0].art})`)
    // Ein Etikett kann auf ein weiteres zeigen: jeden Text auf dem Weg pruefen, am Ende muss ein Commit stehen
    let s = p[1], art = ''
    while ((art = versuch(() => git(dir, ['cat-file', '-t', s]).trim(), '')) === 'tag') {
      const t = `${git(dir, ['cat-file', 'tag', s])}\n\n`, i = t.indexOf('\n\n')
      const wer = /^tagger (.*) <(.*)> /m.exec(t.slice(0, i)), f = wer && autorFehler(wer[1], wer[2])
      if (f) dazu(s, 'name', `Etikett: ${f}`)
      for (const x of funde(`${/^tag (.*)$/m.exec(t)?.[1] ?? ''}\n${t.slice(i)}`, liste)) dazu(s, 'name', `Etikett, Text: ${x.art}`)
      s = /^object (\w+)/m.exec(t)[1]
    }
    if (art !== 'commit') dazu('', 'name', `${zeig(p[2])}: zeigt nicht auf einen Commit, sondern unmittelbar auf Dateien - die gehen nur in einem Commit hinaus`)
  }
  if (neu.length) {
    const eingabe = neu.join('\n') + '\n'
    // Weitere Angaben im Kopf eines Commits: Beim Zusammenfuehren mit einem Etikett liegt dessen ganzer Text darin
    for (const [sha, b] of lies(dir, neu)) {
      const t = b.toString('utf8'), kopfteil = t.slice(0, t.indexOf('\n\n')).replace(/^gpgsig(?:-sha256)? .*(?:\n .*)*/gm, '').replace(/^(?:tree|parent|author|committer) .*$/gm, '')
      for (const x of funde(kopfteil, liste)) dazu(sha, 'text', `Text des Etiketts, mit dem zusammengefuehrt wurde: ${x.art} (stattdessen  git merge "ETIKETT^{commit}" )`)
    }
    for (const r of git(dir, ['log', '--no-walk=unsorted', '--stdin', '-z', '--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B'], eingabe).split('\0').filter(Boolean)) {
      const [sha, an, ae, cn, ce, text] = r.replace(/^\n/, '').split('\x1f')
      const f = autorFehler(an, ae) ?? autorFehler(cn, ce) ?? funde(`${an}\n${ae}\n${cn}\n${ce}`, liste)[0]?.art
      if (f) dazu(sha, 'autor', `Autor oder Committer: ${f}`)
      const lesbar = text.split('\n').map((z) => (SITZUNG.test(z) ? (streng ? '\x1e' : '') : z)).join('\n')
      if (lesbar.includes('\x1e')) dazu(sha, 'sitzung', 'Commit-Text: Link auf eine Claude-Sitzung')
      for (const m of text.matchAll(/^co-authored-by: *(.*?) *<([^>]*)>/gim)) if (autorFehler(m[1], m[2]) === NAME) dazu(sha, 'text', `Commit-Text, Mitautor: ${NAME}`)
      for (const x of funde(lesbar.replaceAll('\x1e', ''), liste)) dazu(sha, 'text', `Commit-Text, Zeile ${x.zeile}: ${x.art}`)
    }
    for (const d of mitInhalt(dir, geaenderte(dir, neu))) {
      const arten = [...nameFunde(d.pfad, liste), ...(d.inhalt ? inhaltFunde(d.pfad, d.inhalt, liste, d.vorher).map((f) => f.art) : d.neu ? ['Inhalt nicht lesbar'] : [])]
      for (const art of new Set(arten)) dazu(d.sha, 'datei', `${zeig(d.pfad)}: ${art}`)
    }
  }
  return aus.length ? ablehnung(dir, aus, neu) : null
}

function ablehnung(dir, aus, neu) {
  const hash = (s) => git(dir, ['rev-parse', '--short', s]).trim()
  const betroffen = neu.filter((s) => aus.some((a) => a.sha === s))
  const text = [betroffen.length ? `PUSH ABGELEHNT: ${betroffen.length} Commit(s) enthalten Privates. Auf GitHub waere es fuer immer zu sehen:` : 'PUSH ABGELEHNT: Das enthaelt Privates. Auf GitHub waere es fuer immer zu sehen:']
  for (const a of aus.slice(0, 15)) text.push(`  ${a.sha ? hash(a.sha) + '  ' : ''}${a.text}`)
  if (aus.length > 15) text.push(`  ... und ${aus.length - 15} weitere Stellen`)
  if (betroffen.length > 20) return [...text, 'So viele auf einmal: Das ist vermutlich eine Historie, die hier nicht hingehoert. Nichts umschreiben, sondern das', 'Repository in einen leeren Ordner frisch klonen und nur die Aenderung uebertragen.'].join('\n')
  const hat = (art) => aus.some((a) => a.art === art)
  if (hat('name')) text.push('Zweig oder Etikett umbenennen:', '  git branch -m NEUER-NAME        (Etikett: git tag -d ALTER-NAME und ohne Privates neu anlegen)')
  if (!betroffen.length) return text.join('\n')
  // Vor dem aeltesten betroffenen Commit; ein Anfang fuer alle Schritte, sonst zeigte der zweite auf schon umgeschriebene Commits
  const s = betroffen.at(-1), vor = versuch(() => (git(dir, ['rev-parse', '-q', '--verify', `${s}~1`]), `${hash(s)}~1`), null)
  const nurLetzter = betroffen.length === 1 && versuch(() => git(dir, ['rev-parse', 'HEAD']).trim(), '') === s
  const AUTOR = ['  git config user.name "DEIN-GITHUB-NAME"', '  git config user.email "DEIN-GITHUB-NAME@users.noreply.github.com"', '  (die noreply-Adresse steht bei GitHub unter Settings, Emails; fuer Commits von Claude: Claude und noreply@anthropic.com)']
  text.push('So behebst du es - der Reihe nach eintippen, danach noch einmal pushen:')
  if (hat('datei') && !nurLetzter) { // alles ab dieser Stelle zu EINEM Commit: sonst bliebe die alte Fassung der Datei in der Historie
    text.push(' 1. Die Stelle in der Datei berichtigen (falls sie noch dasteht).')
    if (hat('autor')) text.push(' 2. Autor einstellen:', ...AUTOR)
    text.push(` ${hat('autor') ? 3 : 2}. Die Commits ab dort zu einem zusammenfassen:`, '  git add -u', vor ? `  git reset --soft ${vor}` : '  git update-ref -d HEAD', '  git commit -m "KURZ, WAS SICH GEAENDERT HAT"')
    return text.join('\n')
  }
  if (hat('datei')) text.push(' Die Stelle in der Datei berichtigen, dann:', '  git commit -a --amend --no-edit')
  if (hat('sitzung')) text.push(' Link auf die Claude-Sitzung aus den Commit-Texten nehmen:', `  git rebase -r ${vor ?? '--root'} --exec "git log -1 --format=%B | sed '/claude.ai.code.session_/d' | git commit --amend --allow-empty -F -"`)
  if (hat('text')) text.push(' Commit-Text aendern:', nurLetzter ? '  git commit --amend' : `  git rebase -r -i ${vor ?? '--root'}        (vor dem genannten Commit "pick" durch "reword" ersetzen)`)
  if (hat('autor')) text.push(' Autor aendern:', ...AUTOR, `  git rebase -r ${vor ?? '--root'} --exec "git commit --amend --no-edit --allow-empty --reset-author"`)
  return text.join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.cwd(), i = process.argv.indexOf('--push')
  try {
    const { datei, da, liste, erlaubt } = eigeneWoerter(dir)
    if (process.argv.includes('--ohne-liste')) {
      if (!da) writeFileSync(datei, '# Keine eigenen Woerter. Ein Begriff je Zeile, zum Beispiel dein Spitzname - siehe scripts/privat.mjs.\n')
      console.log(da ? 'Es gibt schon eine Liste, sie bleibt, wie sie ist.' : 'Leere Liste angelegt. Geprueft wird weiter alles Allgemeine und der Name dieses PCs.')
      process.exit(0)
    }
    const hinweis = () => { if (!da) console.log('Hinweis: ohne eigene Wortliste (.git/privat-woerter.txt) wird nur Allgemeines geprueft - siehe scripts/privat.mjs.') }
    const alle = [...(liste ?? []), ...eigeneNamen(dir, i > 0 ? process.argv[i + 2] : '', erlaubt)]
    if (i > 0) {
      const nein = pruefePush(dir, readFileSync(0, 'utf8').split('\n'), process.argv[i + 1], process.argv[i + 2], alle, !da)
      if (nein !== OHNE_LISTE) hinweis() // sonst steht dasselbe schon in der Ablehnung
      if (nein) { console.log(nein); process.exitCode = 1 }
    } else {
      hinweis()
      const f = pruefe(dir, undefined, alle)
      for (const z of f) console.log(z)
      console.log(f.length ? `${f.length} Fund(e). Privates neutral ersetzen. Ist es ein erfundenes Beispiel: bei Ordnern den Namen in NAMEN, bei Adressen das Muster in MAIL_OK ergaenzen (scripts/privat.mjs).` : 'Nichts Privates gefunden.')
      process.exitCode = f.length ? 1 : 0
    }
  } catch (e) {
    console.log(`Pruefung auf Privates nicht moeglich: ${e.message}`)
    process.exitCode = 1
  }
}
