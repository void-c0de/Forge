// Welle 12a Baustein 1: Kritiker-Runde vor "Fertig".
// Nach gruenem verify bekommt das Modell (ohne Tools) die Aufgabe + den Diff dieses Laufs und einen festen Pruefauftrag.
// Alles hier ist rein (ohne Datei-/Netzzugriff), damit es ohne Modell testbar ist; agent.ts ruft das Modell.
import type { CriticVerdict } from '../types'
import { CRITIC_DIFF_MAX_CHARS, CRITIC_FAIL, CRITIC_OK, HARNESS_CRITIC_FINDING_PREFIX, HARNESS_CRITIC_PREFIX } from '../types'

/** Aenderung einer Datei in diesem Lauf: Inhalt vor der ersten Aenderung (null = neu angelegt) und jetzt (null = geloescht). */
export interface FileChange {
  path: string // relativ zum Projekt
  before: string | null
  after: string | null
}

const splitLines = (t: string): string[] => (t === '' ? [] : t.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'))

type Op = { t: ' ' | '-' | '+'; s: string }

/** Zeilen-Diff (gemeinsamer Anfang/Ende abgeschnitten, Mitte per LCS; sehr grosse Mitte: alles raus/rein). */
function diffOps(a: string[], b: string[]): Op[] {
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const mid: Op[] = []
  if (am.length * bm.length > 4_000_000) {
    for (const s of am) mid.push({ t: '-', s })
    for (const s of bm) mid.push({ t: '+', s })
  } else {
    const n = am.length
    const m = bm.length
    const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = am[i] === bm[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (am[i] === bm[j]) { mid.push({ t: ' ', s: am[i] }); i++; j++ }
      else if (dp[i + 1][j] >= dp[i][j + 1]) mid.push({ t: '-', s: am[i++] })
      else mid.push({ t: '+', s: bm[j++] })
    }
    while (i < n) mid.push({ t: '-', s: am[i++] })
    while (j < m) mid.push({ t: '+', s: bm[j++] })
  }
  return [...a.slice(0, pre).map((s): Op => ({ t: ' ', s })), ...mid, ...a.slice(a.length - suf).map((s): Op => ({ t: ' ', s }))]
}

/** Unified Diff einer Datei (Kopf ---/+++, Hunks mit `ctx` Kontextzeilen). Leer, wenn unveraendert. */
export function unifiedDiff(path: string, before: string | null, after: string | null, ctx = 3): string {
  if (before === after) return ''
  const ops = diffOps(splitLines(before ?? ''), splitLines(after ?? ''))
  const changed = ops.map((o, k) => (o.t !== ' ' ? k : -1)).filter((k) => k >= 0)
  if (!changed.length) return ''
  const head = `--- ${before === null ? '/dev/null' : 'a/' + path}\n+++ ${after === null ? '/dev/null' : 'b/' + path}`
  // Hunks: zusammenhaengende Bereiche um Aenderungen (Abstand <= 2*ctx verschmilzt)
  const ranges: [number, number][] = []
  for (const k of changed) {
    const lo = Math.max(0, k - ctx)
    const hi = Math.min(ops.length - 1, k + ctx)
    const last = ranges[ranges.length - 1]
    if (last && lo <= last[1] + 1) last[1] = hi
    else ranges.push([lo, hi])
  }
  const out: string[] = [head]
  for (const [lo, hi] of ranges) {
    let aStart = 1
    let bStart = 1
    for (let k = 0; k < lo; k++) {
      if (ops[k].t !== '+') aStart++
      if (ops[k].t !== '-') bStart++
    }
    const part = ops.slice(lo, hi + 1)
    const aLen = part.filter((o) => o.t !== '+').length
    const bLen = part.filter((o) => o.t !== '-').length
    out.push(`@@ -${aLen ? aStart : aStart - 1},${aLen} +${bLen ? bStart : bStart - 1},${bLen} @@`)
    for (const o of part) out.push(o.t + o.s)
  }
  return out.join('\n')
}

/** Diff aller Aenderungen des Laufs, auf `max` Zeichen begrenzt (mit Vermerk). */
export function buildChangeDiff(changes: FileChange[], max = CRITIC_DIFF_MAX_CHARS): string {
  const parts = changes.map((c) => unifiedDiff(c.path, c.before, c.after)).filter(Boolean)
  const all = parts.join('\n')
  if (all.length <= max) return all
  return `${all.slice(0, max)}\n… (Diff gekürzt: ${all.length - max} Zeichen ausgelassen – lies betroffene Dateien bei Bedarf)`
}

/** Hinzugefuegte Zeilen eines Unified Diff (ohne Kopf). */
function addedLines(diff: string): string[] {
  return diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++'))
}

/** Deterministische Auffaelligkeiten im Diff (gehen als Hinweis in die Kritiker-Nachricht). */
export function diffRedFlags(changes: FileChange[]): string[] {
  const flags: string[] = []
  for (const c of changes) {
    const d = unifiedDiff(c.path, c.before, c.after)
    if (!d) continue
    const add = addedLines(d)
    const todo = add.filter((l) => /\b(TODO|FIXME|XXX|HACK)\b|platzhalter|placeholder|not implemented|nicht implementiert|NotImplementedError|unimplemented!\(|todo!\(/i.test(l))
    if (todo.length) flags.push(`${c.path}: ${todo.length} neue Zeile(n) mit TODO/Platzhalter (${todo[0].slice(1).trim().slice(0, 80)})`)
    const removed = d.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length
    if (c.after === null) flags.push(`${c.path}: Datei gelöscht`)
    else if (removed >= 20 && removed > add.length * 2) flags.push(`${c.path}: ${removed} Zeilen entfernt, nur ${add.length} hinzugefügt – unbeabsichtigte Löschung?`)
  }
  return flags
}

/** Welle 72: Denk-Budget der Kritiker-Runde (Tokens) - wie eine Lese-Runde, sonst denkt das Modell ungebremst ueber fertigen Code nach. */
export const CRITIC_THINK_BUDGET = 4096

/**
 * Welle 72: welche Aenderungen stehen noch woertlich im Verlauf (write_file/edit_file/multi_edit mit diesem Pfad)? Fuer sie genuegt
 * dem Kritiker der Dateiname, nur der Rest braucht den Diff. Nach einer Zusammenfassung fehlen die alten Aufrufe -> wieder Diff.
 * samePath vergleicht den Pfad des Aufrufs mit dem der Aenderung (relativ, Schreibweise).
 */
export function splitKnownChanges(changes: FileChange[], calls: { name: string; path: string }[], samePath: (a: string, b: string) => boolean): { known: FileChange[]; unknown: FileChange[] } {
  const known: FileChange[] = []
  const unknown: FileChange[] = []
  for (const c of changes) (c.after !== null && calls.some((x) => samePath(x.path, c.path)) ? known : unknown).push(c)
  return { known, unknown }
}

/** Welle 72: Kurzzeile je Datei statt Diff ("src/a.ts (+12/−3)"). */
export function changeSummary(c: FileChange): string {
  const l = unifiedDiff(c.path, c.before, c.after, 0).split('\n')
  const add = l.filter((x) => x.startsWith('+') && !x.startsWith('+++')).length
  const del = l.filter((x) => x.startsWith('-') && !x.startsWith('---')).length
  return `${c.path}${c.before === null ? ' (neu' : ' ('}${c.before === null ? `, ${add} Zeilen)` : `+${add}/−${del})`}`
}

/** Harness-Nachricht der Kritiker-Runde: Aufgabe + Diff + fester Pruefauftrag + Antwortformat. Welle 72: known = Dateien, deren
 *  Aenderungen noch oben im Verlauf stehen (nur Name statt Diff). */
/** Welle 13c: openTodos = offene Punkte der Todo-Liste/des Notizblocks beim Abschlussversuch (der Kritiker laeuft dann auch ohne Diff). */
export function criticPrompt(task: string, diff: string, flags: string[] = [], round = 1, maxRounds = 2, openTodos: string[] = [], known: string[] = []): string {
  const t = task.trim().slice(0, 2000)
  // Pruefung Welle 13c: offene Punkte bestimmen den Kopf (dann ist verify nicht unbedingt gruen gelaufen)
  const head = !openTodos.length
    ? `${HARNESS_CRITIC_PREFIX} ${round}/${maxRounds} (keine Werkzeuge, nichts ändern): verify ist grün. Prüfe deine Änderungen jetzt streng wie ein Reviewer gegen die Aufgabe.`
    : `${HARNESS_CRITIC_PREFIX} ${round}/${maxRounds} (keine Werkzeuge, nichts ändern): Du willst abschließen, obwohl Punkte deiner Todo-Liste offen sind. Prüfe streng, ob die Aufgabe wirklich vollständig erledigt ist.`
  return [
    head,
    `Aufgabe:\n${t}`,
    known.length ? `Geänderte Dateien dieses Laufs (deine Änderungen stehen oben im Verlauf – sieh sie dort nach):\n${known.map((x) => `- ${x}`).join('\n')}` : '',
    known.length && !diff ? '' : `${known.length ? 'Weitere Änderungen' : 'Änderungen'} dieses Laufs (Diff):\n\`\`\`diff\n${diff || (openTodos.length ? '(kein Diff – keine Dateiänderungen oder nur über Befehle)' : '(kein Diff verfügbar – Änderungen nur über Befehle)')}\n\`\`\``,
    openTodos.length ? `Offene Punkte (Todo-Liste/Notizblock):\n${openTodos.map((x) => `- ${x}`).join('\n')}` : '',
    flags.length ? `Automatisch aufgefallen:\n${flags.map((f) => `- ${f}`).join('\n')}` : '',
    `Prüfe:\n1. ${known.length ? 'Erfüllen die Änderungen' : 'Erfüllt der Diff'} die Aufgabe VOLLSTÄNDIG (jeden genannten Punkt, alle betroffenen Stellen)?\n2. Randfälle: leere Eingabe, null/undefined, Grenzen, Fehlerpfade?\n3. Unbeabsichtigte Löschungen oder Änderungen außerhalb der Aufgabe?\n4. TODO, Platzhalter, Stub, auskommentierter Code?${openTodos.length ? '\n5. Sind die offenen Punkte wirklich erledigt oder überflüssig? Sonst ist das ein Mangel.' : ''}`,
    `Antworte NUR so: erste Zeile \`${CRITIC_OK}\`, wenn nichts fehlt. Sonst erste Zeile \`${CRITIC_FAIL}\` und danach je Mangel eine Zeile \`- <Datei>: <was fehlt oder falsch ist>\`. Keine Tool-Aufrufe, keine Kleinigkeiten (Stil, Namen).`
  ].filter(Boolean).join('\n\n')
}

/** Urteil aus der Antwort des Modells lesen. Kein erkennbares Urteil -> unclear (wie ok behandelt, keine Endlosschleife). */
export function parseCriticVerdict(content: string): CriticVerdict {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const first = (lines[0] ?? '').replace(/^[`*#>\s]+|[`*\s]+$/g, '')
  const failRe = /^KRITIK\s*:\s*M(?:Ä|AE|A)NGEL\b/i
  const okRe = /^KRITIK\s*:?\s*OK\b/i
  if (failRe.test(first) || (!okRe.test(first) && lines.some((l) => failRe.test(l.replace(/^[`*#>\s]+/, ''))))) {
    const idx = lines.findIndex((l) => failRe.test(l.replace(/^[`*#>\s]+/, '')))
    const findings = lines.slice(idx + 1).join('\n').trim()
    // "MÄNGEL" ohne Liste: die ganze Antwort ist der Befund
    return { ok: false, findings: findings || text }
  }
  if (okRe.test(first) || lines.some((l) => okRe.test(l.replace(/^[`*#>\s]+/, '')))) return { ok: true, findings: '' }
  return { ok: true, findings: '', unclear: true }
}

/** Harness-Nachricht nach einem Befund: neue Arbeitsrunde. */
export function criticFindingNote(findings: string): string {
  const f = findings.trim().slice(0, 3000)
  return `${HARNESS_CRITIC_FINDING_PREFIX}: Die Prüfung oben hat Mängel gefunden:\n${f}\nBehebe genau diese Punkte (write_file/edit_file), führe verify aus und schließe dann erneut mit der Abschlussmeldung ab. Ist ein Punkt kein echter Mangel, begründe das in einem Satz in der Abschlussmeldung.`
}
