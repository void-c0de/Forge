// Welle 18b: Schleifen-Bremse. Das Modell lief in task8 in eine Schleife: es drehte dieselbe Test-Erwartung hin und her
// (sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp, cat > /tmp/t_core.cpp <<EOF …) und schrieb dieselbe Gedankenzeile, ueber zehnmal rot.
// Der Schleifen-Waechter aus Welle 8 erkennt nur wiederholtes Lesen. Diese Bremse zaehlt fehlgeschlagene, fast gleiche
// Werkzeugaufrufe (gleicher Befehlsanfang + gleiche Zieldatei ODER mehr als 80 % gleicher Text, ohne Zahlen, Hex-Werte und
// Heredoc-Koerper) bzw. denselben Gedankensatz, solange dazwischen kein echter Fortschritt liegt:
//   - ab LOOP_HINT_AT (3) haengt der Harness LOOP_BRAKE_TEXT an die Tool-Ausgabe (nie ans Praefix -> KV-Cache bleibt),
//   - ab LOOP_STOP_AT (6) haelt er den Lauf an (Ende incomplete, Grund 'loop') und fragt den Benutzer: Weiter / Anders versuchen / Stopp.
// Fortschritt setzt die Serie zurueck: eine andere Datei geaendert, Test/verify gruen (auch: der vorher rote Befehl laeuft jetzt),
// ein neuer Fehler. Welle 20: gezaehlt wird ein aehnlicher Schritt nur, wenn auch der Fehler-Fingerabdruck der Ausgabe gleich ist
// (Pendeln zwischen zwei Fehlern zaehlt je Fehler getrennt). Rein, ohne Datei-/Prozesszugriff und ohne Node-Importe. Die Anzeige
// "N× derselbe Befehl (rot)" fasst nur wirklich identische Befehle zusammen (exactCallKey, Leerraum normalisiert).
// Welle 23: zusaetzlich zaehlt die Bremse WIEDERHOLUNGEN MIT GLEICHEM ERGEBNIS, egal ob gruen oder rot (task9: rund 30-mal
// abwechselnd readelf … | grep und xxd … mit immer derselben Ausgabe). Schluessel = Befehl (bzw. Tool + Argumente, Leerraum
// vereinheitlicht) + Hash der Ausgabe ohne Zeitangaben/Laufzeiten. Kommt derselbe Schluessel 3-mal in den letzten 10 Schritten vor,
// zaehlt er als Wiederholung (auch A-B-A-B); Stufen wie oben (3 Hinweis, 6 Anhalten). Fortschritt: eine Datei geaendert, eine neue
// Ausgabe (Schluessel im Fenster noch nicht gesehen), eine Nachricht des Benutzers. Lesende Tools (read_file, grep …) behandelt der
// Lese-Waechter - der Agent nimmt sie hier aus (repeatIgnore).
// Welle 86: Gezaehlt werden RUNDEN, nicht Aufrufe. Mehrere aehnliche Aufrufe in EINER Antwort des Modells (z. B. sechs Testdateien,
// alle scheitern am selben fehlenden Programm) sind ein Versuch: Zaehler = 1 + Zahl der verschiedenen frueheren Runden mit passendem
// Eintrag; "gleicher Schritt, gleiches Ergebnis" zaehlt denselben Schluessel je Runde einmal. Schwellen und Texte unveraendert. Auch die
// Fenster zaehlen Runden: eine Schleife ueber sechs Runden wird angehalten, gleich wie viele Aufrufe jede Antwort hat.
// Kopie des Anzeige-Teils fuer die Android-App: mobile/src/lib/loop.ts.

/** Ab so vielen fast gleichen fehlgeschlagenen Schritten (bzw. gleichem Gedankensatz) ohne Fortschritt: Hinweis an der Tool-Ausgabe. */
export const LOOP_HINT_AT = 3
/** Ab so vielen: Lauf anhalten und den Benutzer fragen (Ende incomplete, Grund 'loop'). */
export const LOOP_STOP_AT = 6
/** Fenster: Schritte, Fehler und geaenderte Dateien der letzten so vielen Modellrunden zaehlen. */
export const LOOP_WINDOW_ROUNDS = 12
/** Hoechstens so viele Runden mit fehlgeschlagenen Schritten im Fenster (Welle 86: Runden statt Schritte). */
export const LOOP_WINDOW_STEPS = 12
/** "Fast gleich": Trigramm-Aehnlichkeit (Dice) ueber dieser Schwelle. */
export const LOOP_SIMILARITY = 0.8
/** Anzeige: ab so vielen aufeinanderfolgenden gleichen roten Schritten "N× derselbe Befehl (rot)". */
export const LOOP_GROUP_MIN = 2

export const HARNESS_LOOP_BRAKE_PREFIX = '[Harness] Schleifen-Bremse'
/** Hinweis an der Tool-Ausgabe. */
export const LOOP_BRAKE_TEXT = 'Du drehst dich im Kreis. Hör auf, diesen Test zu reparieren. Prüfe, ob dein Test selbst falsch ist, lies die Spezifikation erneut und mach mit dem nächsten Schritt weiter.'
/** Welle 23: Hinweis an der Tool-Ausgabe bei Wiederholungen mit gleichem Ergebnis (gruen oder rot). */
export const LOOP_REPEAT_TEXT = 'Du führst dieselben Befehle mit demselben Ergebnis wiederholt aus – die Antwort ändert sich nicht. Nutze das Ergebnis und mach mit dem nächsten Schritt weiter.'
/** Welle 23: Fenster (Schritte) fuer "derselbe Schluessel mehrfach". */
export const LOOP_REPEAT_WINDOW = 10
/** Welle 23: so oft im Fenster = Wiederholung (Muster A-B-A-B eingeschlossen). */
export const LOOP_REPEAT_MIN = 3
/** Welle 23: hoechstens so viele Schritte merken (Serie und bekannte Schluessel). */
export const LOOP_REPEAT_KEEP = 40
/** Tool-Ergebnis fuer Aufrufe derselben Runde, die nach dem Anhalten nicht mehr ausgefuehrt werden. */
export const LOOP_SKIPPED = `${HARNESS_LOOP_BRAKE_PREFIX}: nicht ausgeführt – Schleife erkannt, Forge hat den Auftrag angehalten.`
/** Nutzer-Text des Knopfs "Anders versuchen" (Karte "Schleife erkannt", PC und App). */
export const LOOP_RETRY_TEXT = 'Weiter – anders versuchen'
export const HARNESS_LOOP_RETRY_PREFIX = '[Harness] Anders versuchen'
/** Unsichtbarer Harness-Block an der Nutzer-Nachricht "Weiter – anders versuchen". */
export const LOOP_RETRY_NOTE = `${HARNESS_LOOP_RETRY_PREFIX}: Der Benutzer hat die Schleife gesehen (fast derselbe fehlgeschlagene Schritt immer wieder) und will einen ANDEREN Ansatz. Wiederhole den zuletzt fehlgeschlagenen Befehl nicht und drehe keine Test-Erwartung hin und her. Prüfe, ob dein Test selbst falsch ist, lies die Spezifikation erneut, entscheide die Erwartung einmal anhand von Spezifikation oder Code und prüfe sie dann mit einem anderen Ansatz. Mach danach mit dem nächsten Schritt weiter (Tool-Call im selben Schritt).`
/** Schluss der Assistant-Nachricht "## Nicht abgeschlossen" bei Grund 'loop'. */
export const LOOP_END_TAIL = 'Weiter: so fortsetzen · Anders versuchen: mit dem Hinweis auf einen anderen Ansatz fortsetzen · Stopp: angehalten lassen.'

/** Hinweis an der Tool-Ausgabe ab LOOP_HINT_AT. */
export function loopBrakeNote(count: number): string {
  return `${HARNESS_LOOP_BRAKE_PREFIX} (${count}× fast derselbe fehlgeschlagene Schritt ohne Fortschritt): ${LOOP_BRAKE_TEXT}`
}
/** Hinweis an der Tool-Ausgabe beim Anhalten (ab LOOP_STOP_AT) - steht im Verlauf, wenn der Benutzer "Weiter" waehlt. */
export function loopStopNote(count: number): string {
  return `${loopBrakeNote(count)} Forge hält den Auftrag jetzt an und fragt den Benutzer, wie es weitergeht.`
}
/** Welle 23: Hinweis an der Tool-Ausgabe bei gleichen Befehlen mit gleichem Ergebnis (ab LOOP_HINT_AT). */
export function loopRepeatNote(count: number): string {
  return `${HARNESS_LOOP_BRAKE_PREFIX} (${count}× derselbe Schritt mit demselben Ergebnis): ${LOOP_REPEAT_TEXT}`
}
/** Welle 23: dasselbe beim Anhalten (ab LOOP_STOP_AT). */
export function loopRepeatStopNote(count: number): string {
  return `${loopRepeatNote(count)} Forge hält den Auftrag jetzt an und fragt den Benutzer, wie es weitergeht.`
}

// ---------------------------------------------------------------------------------------------------------------------------
// Normalisieren und vergleichen
// ---------------------------------------------------------------------------------------------------------------------------

/** Text ohne Zahlen, Hex-Werte (0x0807, Hashes/Adressen) und Leerraum-Unterschiede, klein, gekuerzt. */
export function normLoopText(t: string, max = 2000): string {
  return t
    .toLowerCase()
    .replace(/\b0x[0-9a-f]+\b/g, '#')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/g, '#')
    .replace(/\d+(?:[.,]\d+)*/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** Heredoc-Koerper entfernen: "cat > f <<'EOF'\n…\nEOF\ng++ …" -> "cat > f <<EOF\ng++ …" (auch leer bzw. ohne Abschlusszeile). */
export function stripHeredocs(cmd: string): string {
  return cmd.replace(/(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_][\w]*)\1([^\n]*)(?:\n(?:[\s\S]*?\n)?[ \t]*\2[ \t]*(?=\n|$)|\n[\s\S]*$)/g, (_m, _q, tag: string, rest: string) => `<<${tag}${rest}`)
}

/** Pfad vereinheitlichen (Anfuehrungszeichen, Backslashes, "./" vorne, Schraegstrich am Ende). */
export function normLoopPath(p: string): string {
  return p.trim().replace(/^['"]+|['"]+$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1')
}

function grams(s: string): Set<string> {
  const p = ` ${s} `
  const g = new Set<string>()
  for (let i = 0; i + 3 <= p.length; i++) g.add(p.slice(i, i + 3))
  return g
}
function dice(A: Set<string>, B: Set<string>): number {
  if (!A.size || !B.size) return 0
  let n = 0
  for (const x of A) if (B.has(x)) n++
  return (2 * n) / (A.size + B.size)
}
/** Trigramm-Aehnlichkeit (Dice) zweier normalisierter Texte, 0..1. */
export function textSimilarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  return dice(grams(a), grams(b))
}

// ---- Shell-Befehle grob zerlegen (nur fuer den Vergleich, keine Ausfuehrung) ----

/** Segmente eines Befehls (getrennt an &&, ||, ;, |, Zeilenumbruch - ausserhalb von Anfuehrungszeichen). */
export function shellSegments(cmd: string): string[] {
  const segs: string[] = []
  let cur = ''
  let q: string | null = null
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]
    if (q) { cur += ch; if (ch === q) q = null; continue }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue }
    if (ch === '\n' || ch === ';' || ch === '|' || (ch === '&' && cmd[i + 1] === '&')) {
      segs.push(cur)
      cur = ''
      if ((ch === '&' || ch === '|') && cmd[i + 1] === ch) i++
      continue
    }
    cur += ch
  }
  segs.push(cur)
  return segs.map((s) => s.trim()).filter(Boolean)
}

/** Woerter eines Segments (Anfuehrungszeichen entfernt, Inhalt bleibt zusammen). */
export function shellTokens(seg: string): string[] {
  const out: string[] = []
  let cur = ''
  let q: string | null = null
  let quoted = false
  for (const ch of seg) {
    if (q) { if (ch === q) q = null; else cur += ch; continue }
    if (ch === "'" || ch === '"') { q = ch; quoted = true; continue }
    if (/\s/.test(ch)) { if (cur || quoted) out.push(cur); cur = ''; quoted = false; continue }
    cur += ch
  }
  if (cur || quoted) out.push(cur)
  return out
}

const WRAPPERS = new Set(['sudo', 'env', 'time', 'nice', 'nohup', 'timeout', 'command', 'exec', 'stdbuf'])
const SUBCOMMANDS = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'cargo', 'go', 'dotnet', 'docker', 'kubectl', 'pip', 'pip3', 'make', 'cmake', 'ctest', 'poetry', 'uv'])
const IN_PLACE = new Set(['sed', 'perl', 'ruby'])
const SKIP_PROGS = new Set(['cd', 'pushd', 'popd', 'set', 'export', 'unset', 'source', '.', 'true', ':'])
/** Wort sieht aus wie eine Datei mit Endung (keine URL, keine Option). */
const FILE_RE = /^(?![a-z][\w+.-]*:\/\/)[^\s=]*[\w)\]]\.[A-Za-z][A-Za-z0-9]{0,7}$/

function baseName(t: string): string {
  const s = t.replace(/\\/g, '/')
  return s.slice(s.lastIndexOf('/') + 1).toLowerCase()
}

/** Index des Programm-Worts (ohne Variablen-Zuweisungen und Wrapper wie sudo/env/timeout); -1 = keins. */
function progIndex(toks: string[]): number {
  let i = 0
  while (i < toks.length) {
    if (/^[A-Za-z_]\w*=/.test(toks[i])) { i++; continue }
    if (WRAPPERS.has(baseName(toks[i]))) {
      i++
      while (i < toks.length && (toks[i].startsWith('-') || /^\d+[smhd]?$/.test(toks[i]))) i++
      continue
    }
    return i
  }
  return -1
}

/** Argumente in Umleitungsziele ("> datei", ">> datei", ohne 2>&1 und /dev/…) und uebrige Woerter (ohne Optionen) teilen. */
function splitArgs(args: string[]): { redirects: string[]; plain: string[] } {
  const redirects: string[] = []
  const plain: string[] = []
  for (let k = 0; k < args.length; k++) {
    const t = args[k]
    const m = /^(\d?)(>>|>\||>|<<<|<<|<)(.*)$/.exec(t)
    if (m) {
      const op = m[2]
      const target = m[3] || (op.startsWith('<<') ? '' : (args[++k] ?? ''))
      if (op.startsWith('>') && (!m[1] || m[1] === '1') && target && !target.startsWith('&') && !target.startsWith('/dev/')) redirects.push(target)
      continue
    }
    if (!t.startsWith('-') && !t.startsWith('&')) plain.push(t)
  }
  return { redirects, plain }
}

/** Programm-Segmente eines Befehls (Heredoc-Koerper entfernt; cd/export/… uebersprungen). */
function programSegments(cmd: string): { prog: string; args: string[] }[] {
  const out: { prog: string; args: string[] }[] = []
  for (const seg of shellSegments(stripHeredocs(cmd))) {
    const toks = shellTokens(seg)
    const i = progIndex(toks)
    if (i < 0) continue
    const prog = baseName(toks[i])
    if (SKIP_PROGS.has(prog)) continue
    out.push({ prog, args: toks.slice(i + 1) })
  }
  return out
}

/** Befehlsanfang: Programm (+ Unterbefehl bei git/npm/cargo …, "-i" bei sed/perl), z. B. "sed -i", "npm test", "g++". */
export function commandHead(cmd: string): string {
  const first = programSegments(cmd)[0]
  if (!first) return ''
  const next = first.args[0] ?? ''
  if (SUBCOMMANDS.has(first.prog) && /^[a-z][\w:-]*$/.test(next)) return `${first.prog} ${next}`
  if (IN_PLACE.has(first.prog) && /^-\w*i/.test(next)) return `${first.prog} -i`
  return first.prog
}

/** Zieldatei eines Befehls: Umleitung des ersten Programm-Segments ("cat > /tmp/t_core.cpp"), sonst die erste Datei mit Endung. */
export function commandTarget(cmd: string): string {
  const first = programSegments(cmd)[0]
  if (!first) return ''
  const { redirects, plain } = splitArgs(first.args)
  return redirects[0] ?? plain.find((t) => FILE_RE.test(t)) ?? ''
}

/** Dateien, die ein Befehl schreibt (Umleitungen, tee, sed/perl -i, cp/mv/install-Ziel, touch). Grob - nur fuer "andere Datei geaendert". */
export function commandWrites(cmd: string): string[] {
  const out: string[] = []
  for (const s of programSegments(cmd)) {
    const { redirects, plain } = splitArgs(s.args)
    out.push(...redirects)
    if (s.prog === 'tee' || s.prog === 'touch') out.push(...plain)
    else if (IN_PLACE.has(s.prog) && s.args.some((a) => /^-\w*i/.test(a))) out.push(...plain.filter((t) => FILE_RE.test(t)))
    else if ((s.prog === 'cp' || s.prog === 'mv' || s.prog === 'install') && plain.length >= 2) out.push(plain[plain.length - 1])
  }
  return [...new Set(out.filter(Boolean))]
}

// ---- Aufruf-Signatur ----

/** Vergleichs-Signatur eines Werkzeugaufrufs. head = Befehlsanfang (bzw. Tool-Name), target = Zieldatei, text = normalisierter Aufruf. */
export interface CallSig { name: string; head: string; target: string; text: string }

const EXEC_TOOLS = new Set(['run_command', 'run_background'])

/** Shell-Befehl eines Aufrufs (run_command/run_background: command, verify: target); '' = keiner. */
export function loopCommandOf(name: string, args: Record<string, unknown> = {}): string {
  const raw = EXEC_TOOLS.has(name) ? args.command : name === 'verify' ? args.target : undefined
  return typeof raw === 'string' ? raw.trim() : ''
}

function argsText(args: Record<string, unknown>): string {
  return Object.keys(args).sort().map((k) => {
    const v = args[k]
    const s = typeof v === 'string' ? v : (JSON.stringify(v) ?? '')
    return `${k}=${s.length > 400 ? s.slice(0, 400) : s}`
  }).join(' ')
}

/** Signatur eines Aufrufs. pathKey vereinheitlicht Pfade (Standard: normLoopPath; der Agent rechnet relativ zum Projekt). */
export function callSignature(name: string, args: Record<string, unknown> = {}, pathKey: (p: string) => string = normLoopPath): CallSig {
  const cmd = loopCommandOf(name, args)
  if (cmd) {
    const c = stripHeredocs(cmd)
    const t = commandTarget(c)
    return { name, head: commandHead(c), target: t ? pathKey(t) : '', text: normLoopText(`${name} ${c}`) }
  }
  const p = args.path ?? args.file ?? args.url ?? args.id
  return { name, head: name, target: typeof p === 'string' && p.trim() ? pathKey(p) : '', text: normLoopText(`${name} ${argsText(args)}`) }
}

/** Fast gleicher Aufruf: gleiches Tool und (gleicher Befehlsanfang + gleiche Zieldatei) oder mehr als 80 % gleicher Text. */
export function similarCall(a: CallSig, b: CallSig): boolean {
  if (a.name !== b.name) return false
  if (a.head && a.head === b.head && a.target && a.target === b.target) return true
  return textSimilarity(a.text, b.text) > LOOP_SIMILARITY
}

/** Kurzer Text eines Schritts fuer Hinweiszeile/Endgrund ("sed -i 's/0x0807/0x0708/' /tmp/t_core.cpp ⏎ g++ …"). */
export function loopStepLabel(name: string, args: Record<string, unknown> = {}): string {
  const cmd = loopCommandOf(name, args)
  const s = cmd
    ? stripHeredocs(cmd).split('\n').map((l) => l.trim()).filter(Boolean).join(' ⏎ ')
    : `${name}${typeof args.path === 'string' && args.path ? ` ${args.path}` : ''}`
  return s.length > 140 ? `${s.slice(0, 139)}…` : s
}

// ---- Anzeige: aufeinanderfolgende gleiche rote Schritte zusammenfassen ----

/** Welle 20: Schluessel fuer "wirklich derselbe Aufruf" - gleiches Tool und gleicher Text, nur Leerraum vereinheitlicht (Zahlen,
 *  Hex-Werte, Heredoc-Koerper und Pfade zaehlen mit). Unterschiedliche sed-/g++-Schritte mit echtem Fortschritt bleiben getrennt. */
export function exactCallKey(name: string, args: Record<string, unknown> = {}): string {
  const ws = (t: string): string => t.replace(/\s+/g, ' ').trim()
  const cmd = loopCommandOf(name, args)
  if (cmd) return `${name}\u0000${ws(cmd)}`
  return `${name}\u0000${Object.keys(args).sort().map((k) => {
    const v = args[k]
    return `${k}=${ws(typeof v === 'string' ? v : (JSON.stringify(v) ?? ''))}`
  }).join('\u0001')}`
}

export interface CallRun<T> { calls: T[]; repeated: boolean }

/**
 * Aufeinanderfolgende rote, WIRKLICH IDENTISCHE Aufrufe (exactCallKey, Leerraum normalisiert) zu einem Eintrag zusammenfassen, ab
 * min Aufrufen ("N× derselbe Befehl (rot)", aufklappbar). Welle 20: nicht mehr "fast gleich" - im task8-Lauf fasste die Anzeige
 * verschiedene sed-Korrekturen mit echtem Fortschritt als "8× derselbe Befehl" zusammen. Alles andere bleibt einzeln.
 */
export function groupRepeatedCalls<T extends { name: string; arguments?: Record<string, unknown> }>(calls: readonly T[], isRed: (c: T) => boolean, min = LOOP_GROUP_MIN): CallRun<T>[] {
  const out: CallRun<T>[] = []
  let cur: { calls: T[]; key: string } | null = null
  const flush = (): void => {
    if (!cur) return
    if (cur.calls.length >= min) out.push({ calls: cur.calls, repeated: true })
    else for (const c of cur.calls) out.push({ calls: [c], repeated: false })
    cur = null
  }
  for (const c of calls) {
    if (!isRed(c)) { flush(); out.push({ calls: [c], repeated: false }); continue }
    const key = exactCallKey(c.name, c.arguments ?? {})
    if (cur && cur.key === key) { cur.calls.push(c); continue }
    flush()
    cur = { calls: [c], key }
  }
  flush()
  return out
}

/** Kopfzeile eines zusammengefassten Eintrags, z. B. "6× derselbe Befehl (rot)". */
export function repeatLabel(n: number, name: string): string {
  return `${n}× derselbe ${EXEC_TOOLS.has(name) || name === 'verify' ? 'Befehl' : 'Schritt'} (rot)`
}

// ---------------------------------------------------------------------------------------------------------------------------
// Gedankensaetze und Fehler-Fingerabdruck
// ---------------------------------------------------------------------------------------------------------------------------

const MIN_THOUGHT_CHARS = 20
const MAX_THOUGHTS = 24

/** Normalisierte Gedanken- bzw. Zwischentext-Saetze einer Runde (Antworttext + Denktext, ohne Code-Bloecke, Zahlen, Hex-Werte). */
export function loopThoughts(content: string, reasoning = ''): string[] {
  const text = `${content}\n${reasoning.slice(0, 4000)}`.replace(/```[\s\S]*?(?:```|$)/g, ' ')
  const out: string[] = []
  for (const raw of text.split(/\r?\n|(?<=[.!?])\s+/)) {
    const s = normLoopText(raw.replace(/[`*_>#~"'„“”»«]/g, ' '), 300).replace(/^[-–•\s]+|[\s.!?:;,]+$/g, '')
    if (s.length < MIN_THOUGHT_CHARS || s.split(' ').length < 3 || out.includes(s)) continue
    out.push(s)
    if (out.length >= MAX_THOUGHTS) break
  }
  return out
}

interface Thought { text: string; grams: Set<string> }

function sharedThought(a: Thought[], b: Thought[]): boolean {
  for (const x of a) {
    for (const y of b) {
      if (x.text === y.text) return true
      const nx = x.grams.size
      const ny = y.grams.size
      if ((2 * Math.min(nx, ny)) / (nx + ny) <= LOOP_SIMILARITY) continue // kann die Schwelle nicht erreichen
      if (dice(x.grams, y.grams) > LOOP_SIMILARITY) return true
    }
  }
  return false
}

function fnv(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${h.toString(16)}:${s.length}`
}

/** Fingerabdruck einer fehlgeschlagenen Ausgabe: ohne Kopfzeile "exit N in Nms", Harness-Anhaenge, Zeiten, Pfade, Zahlen, Hex-Werte. */
export function loopErrorKey(output: string): string {
  let t = output.replace(/^(?:exit -?\d+ in \d+ms|TIMEOUT nach \d+s)[^\n]*\n?/, '')
  const h = t.indexOf('\n[Harness]')
  if (h >= 0) t = t.slice(0, h)
  t = t
    .slice(0, 4000)
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ms|s|sec|sekunden|seconds|min)\b/gi, ' ')
    .replace(/[A-Za-z]:[\\/][^\s:'"()]+/g, 'P')
    .replace(/(?:\.{0,2}\/)?[\w.~-]+(?:\/[\w.~-]+)+/g, 'P')
  return fnv(normLoopText(t, 4000))
}

// ---------------------------------------------------------------------------------------------------------------------------
// Die Bremse (je Rundenschleife eine Instanz)
// ---------------------------------------------------------------------------------------------------------------------------

/** Ein ausgefuehrter Werkzeugaufruf, wie ihn der Agent nach dem Ergebnis meldet. */
export interface LoopObservation {
  round: number
  name: string
  args: Record<string, unknown>
  ok: boolean
  output: string
  /** loopThoughts(...) der Runde, in der der Aufruf stand. */
  thoughts?: string[]
  /** Geaenderte Dateien (Ziel von write_file/edit_file, Schreibziele eines Befehls). */
  writes?: string[]
  /** verify gruen (kein NEUTRAL, kein Zeitlimit). */
  green?: boolean
  /** Nicht zaehlen (vom Benutzer abgelehnt, nur lesender Befehl, Zeitlimit, zurueckgehaltene Aenderung …). */
  ignore?: boolean
  /** Pfad -> Vergleichsschluessel (z. B. absolut im Projekt); Standard normLoopPath. */
  pathKey?: (p: string) => string
  /** Welle 23: fuer "gleicher Schritt, gleiches Ergebnis" nicht zaehlen (Standard: wie ignore). Der Agent zaehlt hier auch lesende
   *  Befehle (readelf, xxd …), nimmt aber Lese-Tools (Lese-Waechter), Ablehnungen und Zeitlimits aus. */
  repeatIgnore?: boolean
}

/** Grund, warum die Serie zurueckgesetzt wurde: gruen, der rote Befehl laeuft jetzt, andere Datei geaendert, neuer Fehler. */
export type LoopReset = 'green' | 'passed' | 'file' | 'error'

export interface LoopVerdict {
  /** Wiederholungen in der Serie einschliesslich dieses Schritts (0 = nicht gezaehlt). */
  count: number
  action: 'none' | 'hint' | 'stop'
  /** Fuer die Hinweiszeile, z. B. "3× fast derselbe fehlgeschlagene Schritt: sed -i …" ('' bei action none). */
  detail: string
  /** Kurzer Text des Schritts (loopStepLabel), fuer den Endgrund. */
  label: string
  reset?: LoopReset
  /** Welle 23: 'fail' = fast derselbe fehlgeschlagene Schritt, 'repeat' = derselbe Schritt mit demselben Ergebnis. */
  kind?: 'fail' | 'repeat'
}

/** Welle 23: Hash einer Ausgabe ohne Zeitangaben und Laufzeiten ("exit 0 in 429ms", "0.12s", Uhrzeiten, Datumsangaben) und ohne
 *  Harness-Anhaenge. Sonst bleibt alles (auch Zahlen und Hex-Werte): eine andere Ausgabe ist eine neue Ausgabe. */
export function loopOutputKey(output: string): string {
  let t = output.replace(/^(exit -?\d+) in \d+(?:[.,]\d+)?\s*m?s\b/, '$1').replace(/^TIMEOUT nach \d+s/, 'TIMEOUT')
  const h = t.indexOf('\n[Harness]')
  if (h >= 0) t = t.slice(0, h)
  t = t
    .slice(0, 20000)
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, 'D')
    .replace(/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, 'T')
    .replace(/\b(?:in|nach|took|after|elapsed:?)\s+\d+(?:[.,]\d+)?\s*(?:ms|s|sec|sek|sekunden|seconds|min)\b/gi, 'Z')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:ms|µs|us|ns)\b/g, 'Z')
    .replace(/\b(real|user|sys)\s+\d+m\d+(?:[.,]\d+)?s\b/g, '$1 Z')
    .replace(/\s+/g, ' ')
    .trim()
  return fnv(t)
}

interface BrakeStep { round: number; sig: CallSig; thoughts: Thought[]; err: string }

export class LoopBrake {
  private fails: BrakeStep[] = []
  private errors = new Map<string, number>() // Fehler-Fingerabdruck -> letzte Runde
  private files = new Map<string, number>() // geaenderte Datei -> letzte Runde

  /** Echter Fortschritt von aussen (gruenes Auto-Verify, neue Nachricht des Benutzers): alles zurueck. */
  reset(): void {
    this.fails = []
    this.errors.clear()
    this.files.clear()
    this.series = []
    this.seriesRounds = []
    this.known = []
  }

  private prune(round: number): void {
    const min = round - LOOP_WINDOW_ROUNDS
    this.fails = this.fails.filter((f) => f.round > min)
    for (const m of [this.errors, this.files]) for (const [k, r] of m) if (r <= min) m.delete(k)
  }

  private touch(writes: string[], round: number): void {
    for (const w of writes) this.files.set(w, round)
  }

  /** Welle 23: Schluessel (Befehl + Ausgabe-Hash) der Schritte seit dem letzten Fortschritt bzw. der letzten Schritte ueberhaupt. */
  private series: string[] = []
  /** Welle 86: Runde zu jedem Eintrag von series (gleiche Laenge, gleiche Reihenfolge). */
  private seriesRounds: number[] = []
  private known: string[] = []

  observe(o: LoopObservation): LoopVerdict {
    this.prune(o.round)
    const fail = this.observeFail(o)
    const rep = this.observeRepeat(o, fail.reset)
    // hoeherer Zaehler gewinnt; bei Gleichstand bleibt der bisherige Hinweis (fehlgeschlagener Schritt)
    if (rep <= fail.count) return fail.action === 'none' ? fail : { ...fail, kind: 'fail' }
    const action: LoopVerdict['action'] = rep >= LOOP_STOP_AT ? 'stop' : rep >= LOOP_HINT_AT ? 'hint' : 'none'
    const label = loopStepLabel(o.name, o.args)
    return { count: rep, action, detail: action === 'none' ? '' : `${rep}× derselbe Schritt mit demselben Ergebnis: ${label}`, label, kind: 'repeat', ...(fail.reset ? { reset: fail.reset } : {}) }
  }

  /** Welle 23: Wiederholungen dieses Schluessels in der Serie (0 = keine Wiederholung: im Fenster seltener als LOOP_REPEAT_MIN). */
  private observeRepeat(o: LoopObservation, reset: LoopReset | undefined): number {
    if (o.repeatIgnore ?? o.ignore) return 0
    const key = `${exactCallKey(o.name, o.args)}\u0002${loopOutputKey(o.output)}`
    const wrote = o.ok && (o.writes ?? []).some(Boolean)
    // Fortschritt: Datei geaendert, neue Ausgabe (Schluessel noch nicht bekannt); gruen/der rote Befehl laeuft (reset() oben)
    if (wrote || reset === 'green' || reset === 'passed' || !this.known.includes(key)) {
      this.series = []
      this.seriesRounds = []
    }
    // Welle 86: derselbe Schluessel wird je Runde nur einmal aufgenommen - sonst fuellte eine einzige Antwort das Fenster, und eine
    // echte Schleife mit vielen gleichen Aufrufen je Runde fiele nie mehr auf
    if (!this.series.some((k, i) => k === key && this.seriesRounds[i] === o.round)) {
      this.series.push(key)
      this.seriesRounds.push(o.round)
      this.known.push(key)
    }
    if (this.series.length > LOOP_REPEAT_KEEP) {
      this.series.shift()
      this.seriesRounds.shift()
    }
    if (this.known.length > LOOP_REPEAT_KEEP) this.known.shift()
    // Welle 86: derselbe Schluessel zaehlt je Runde einmal (mehrfach in einer Antwort = ein Versuch)
    const rounds = (from: number): number => {
      const seen = new Set<number>()
      for (let i = Math.max(0, from); i < this.series.length; i++) if (this.series[i] === key) seen.add(this.seriesRounds[i])
      return seen.size
    }
    return rounds(this.series.length - LOOP_REPEAT_WINDOW) >= LOOP_REPEAT_MIN ? rounds(0) : 0
  }

  private observeFail(o: LoopObservation): LoopVerdict {
    const none = (reset?: LoopReset): LoopVerdict => ({ count: 0, action: 'none', detail: '', label: '', ...(reset ? { reset } : {}) })
    if (o.ignore) return none()
    const key = o.pathKey ?? normLoopPath
    const sig = callSignature(o.name, o.args, key)
    const writes = [...new Set((o.writes ?? []).filter(Boolean).map(key))]
    if (o.ok) {
      // Test/verify gruen bzw. der vorher rote Befehl laeuft jetzt durch -> Fortschritt
      const passed = EXEC_TOOLS.has(o.name) && this.fails.some((f) => f.sig.name === sig.name && textSimilarity(f.sig.text, sig.text) > LOOP_SIMILARITY)
      if (o.green || passed) {
        this.reset()
        this.touch(writes, o.round)
        return none(o.green ? 'green' : 'passed')
      }
      // andere Datei geaendert (nicht Ziel der roten Schritte, im Fenster noch nicht geaendert) -> Fortschritt
      const fresh = writes.some((w) => !this.files.has(w) && !this.fails.some((f) => f.sig.target === w))
      this.touch(writes, o.round)
      if (fresh && this.fails.length) {
        this.fails = []
        return none('file')
      }
      return none()
    }
    // fehlgeschlagen: neuer Fehler (im Fenster noch nicht gesehen) beginnt eine neue Serie
    const err = loopErrorKey(o.output)
    const newError = this.errors.size > 0 && !this.errors.has(err)
    this.errors.set(err, o.round)
    this.touch(writes, o.round)
    if (newError) this.fails = []
    const step: BrakeStep = { round: o.round, sig, thoughts: (o.thoughts ?? []).map((t) => ({ text: t, grams: grams(t) })), err }
    // Welle 20: ein aehnlicher Schritt zaehlt nur mit GLEICHEM Fehler-Fingerabdruck - ein anderer Fehler ist Fortschritt
    // Welle 86: gezaehlt werden die verschiedenen FRUEHEREN Runden - Aufrufe derselben Runde (eine Antwort) sind ein Versuch
    const count = 1 + new Set(this.fails.filter((f) => f.round !== step.round && f.err === err && (similarCall(f.sig, sig) || sharedThought(f.thoughts, step.thoughts))).map((f) => f.round)).size
    this.fails.push(step)
    // Welle 86: das Fenster fasst die letzten LOOP_WINDOW_STEPS RUNDEN mit Fehlschlag (bei einem Aufruf je Runde dasselbe wie vorher
    // Schritte). Nach Schritten gekappt reichte es bei drei und mehr Aufrufen je Runde nie fuer LOOP_STOP_AT Runden.
    const runden = [...new Set(this.fails.map((f) => f.round))]
    if (runden.length > LOOP_WINDOW_STEPS) this.fails = this.fails.filter((f) => f.round >= runden[runden.length - LOOP_WINDOW_STEPS]!)
    const action: LoopVerdict['action'] = count >= LOOP_STOP_AT ? 'stop' : count >= LOOP_HINT_AT ? 'hint' : 'none'
    const label = loopStepLabel(o.name, o.args)
    return { count, action, detail: action === 'none' ? '' : `${count}× fast derselbe fehlgeschlagene Schritt: ${label}`, label, ...(newError ? { reset: 'error' as const } : {}) }
  }
}
