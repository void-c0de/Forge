// Welle 14 Teil 3: Hooks pro Projekt (forge.json "hooks"): nach Edit (z. B. Formatieren), vor Befehl (sperren), beim Abschluss.
// Der Kern fuehrt nur Hooks aus, die Main ihm als FREIGEGEBEN uebergibt (RunOptions.hooks, Pruefsumme hooksHash). Nichts davon
// steht im Prompt - Ergebnisse werden nur an Tool-Ausgaben angehaengt (KV-Cache bleibt stabil).
import { createHash } from 'node:crypto'
import {
  ForgeHooksSchema, HOOK_DEFAULT_TIMEOUT_SEC, HOOK_EVENTS, HARNESS_HOOK_BLOCKED, HARNESS_HOOK_PREFIX,
  type ForgeHooks, type HookEntry, type HookEvent
} from './types'
import { runShell, type CommandResult } from './tools/run_command'
import { trimOutput } from './tools/output'
import { isWindows } from './platform'
import { restorePrueferTests, snapshotPrueferTests } from './verify/pruefer-guard'

/** Ausgabe eines Hooks hoechstens so viele Zeilen/Zeichen (Tool-Ausgabe und Anzeige). */
export const HOOK_OUTPUT_LINES = 40
export const HOOK_OUTPUT_CHARS = 4000

/** JSON mit sortierten Schluesseln (Pruefsumme unabhaengig von Reihenfolge der Felder und Formatierung der Datei). */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v ?? null)
}

/** Nur Ereignisse mit mindestens einem Hook; match als Liste. */
export function normalizeHooks(h: ForgeHooks | null | undefined): ForgeHooks {
  const out: ForgeHooks = {}
  for (const ev of HOOK_EVENTS) {
    const list = (h?.[ev] ?? []).filter((e) => e && e.command.trim())
    if (list.length) out[ev] = list.map((e) => ({ command: e.command.trim(), ...(matchList(e.match).length ? { match: matchList(e.match) } : {}), ...(e.timeoutSec ? { timeoutSec: e.timeoutSec } : {}) }))
  }
  return out
}

export function hasHooks(h: ForgeHooks | null | undefined): boolean {
  return HOOK_EVENTS.some((ev) => (h?.[ev]?.length ?? 0) > 0)
}

/** Pruefsumme genau dieser Hooks (sha256, 32 Hex-Zeichen). Jede Aenderung an Befehl/Muster/Zeitlimit ergibt eine neue. */
export function hooksHash(h: ForgeHooks | null | undefined): string {
  return createHash('sha256').update(stableStringify(normalizeHooks(h))).digest('hex').slice(0, 32)
}

/** forge.json "hooks" pruefen. Fehlt = keine Hooks; fehlerhaft = error (deutsch) und keine Hooks. */
export function parseHooks(raw: unknown): { hooks: ForgeHooks | null; error?: string } {
  if (raw === undefined || raw === null) return { hooks: null }
  const r = ForgeHooksSchema.safeParse(raw)
  if (!r.success) {
    const issue = r.error.issues[0]
    const where = issue?.path?.length ? issue.path.join('.') : 'hooks'
    return { hooks: null, error: `forge.json „hooks“ ist fehlerhaft (${where}: ${issue?.message ?? 'ungültig'}). Erlaubt: afterEdit, beforeCommand, onFinish – je eine Liste aus Befehlen oder { "command": "…", "match": "…", "timeoutSec": 60 }.` }
  }
  const h = normalizeHooks(r.data as ForgeHooks)
  return { hooks: hasHooks(h) ? h : null }
}

function matchList(m: string | string[] | undefined): string[] {
  return (Array.isArray(m) ? m : m === undefined ? [] : [m]).map((x) => x.trim()).filter(Boolean)
}

function escapeRe(x: string): string {
  return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Dateimuster -> RegExp: ** = beliebige Ordner, * = beliebig ohne /, ? = ein Zeichen ohne /. */
export function globToRegExp(pattern: string, ignoreCase = false): RegExp {
  let re = ''
  const p = pattern.replace(/\\/g, '/').replace(/^\.\//, '')
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*' && p[i + 1] === '*') {
      if (p[i + 2] === '/') { re += '(?:.*/)?'; i += 2 } else { re += '.*'; i++ }
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += escapeRe(c)
  }
  return new RegExp(`^${re}$`, ignoreCase ? 'i' : '')
}

/**
 * Passt die Datei (relativ zum Projekt) auf das Muster? Ohne / im Muster zaehlt nur der Dateiname ("*.ts" trifft auch src/a.ts),
 * sonst der ganze relative Pfad. Kein Muster = jede Datei. Windows: Gross/Klein egal.
 */
export function fileMatchesHook(match: HookEntry['match'], relPath: string, win = isWindows()): boolean {
  const list = matchList(match)
  if (!list.length) return true
  const rel = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
  const base = rel.split('/').pop() ?? rel
  return list.some((m) => globToRegExp(m, win).test(m.replace(/\\/g, '/').includes('/') ? rel : base))
}

/** Befehl in Teilbefehle (&&, ||, ;, |, Zeilenumbruch) - ein Sperr-Hook fuer "git push*" greift auch in "cd x && git push". */
export function commandSegments(command: string): string[] {
  const c = command.replace(/\r\n?/g, '\n').trim()
  const parts = c.split(/&&|\|\||[;|\n&]/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  return [c.replace(/\s+/g, ' '), ...parts]
}

/** Passt der Befehl auf das Muster? * = beliebiger Text (auch Leerzeichen). Geprueft werden der ganze Befehl und jeder Teilbefehl.
 *  Windows (cmd.exe): Gross/Klein egal. */
export function commandMatchesHook(match: HookEntry['match'], command: string, win = isWindows()): boolean {
  const list = matchList(match)
  if (!list.length) return true
  const segs = commandSegments(command)
  return list.some((m) => {
    const re = new RegExp(`^${m.replace(/\s+/g, ' ').split('*').map(escapeRe).join('.*')}$`, win ? 'i' : '')
    return segs.some((s) => re.test(s))
  })
}

/** Zeichen, die ein Dateiname im Platzhalter {file} haben darf (sonst wird der Hook uebersprungen - FORGE_FILE nutzen). */
const SAFE_PATH_RE = /^[\p{L}\p{N}_\-./\\ +@,=:~()[\]#]+$/u

/** Platzhalter {file} durch den Pfad in Anfuehrungszeichen ersetzen; null = Pfad mit Sonderzeichen (Hook nicht ausfuehren). */
export function expandHookCommand(command: string, file?: string, win = isWindows()): string | null {
  if (!command.includes('{file}')) return command
  if (!file || !SAFE_PATH_RE.test(file)) return null
  const q = win ? `"${file}"` : `'${file}'`
  return command.split('{file}').join(q)
}

/** Ergebnis eines Hooks (wird als RunEvent 'hook' gemeldet). */
export interface HookResult {
  event: HookEvent
  command: string
  ok: boolean
  output: string
  durationMs: number
  target?: string
  blocked?: boolean
  skipped?: boolean
  timedOut?: boolean
  code?: number | null
}

export type HookShell = (command: string, cwd: string, timeoutSec: number, signal?: AbortSignal, env?: Record<string, string>) => Promise<CommandResult>

export interface HookRunner {
  has(event: HookEvent): boolean
  afterEdit(relPath: string, absPath: string, signal?: AbortSignal): Promise<HookResult[]>
  /** Laeuft die passenden Hooks der Reihe nach; der erste mit Exit ≠ 0 (oder Zeitlimit/Startfehler) sperrt den Befehl. */
  beforeCommand(command: string, signal?: AbortSignal): Promise<{ blocked: HookResult | null; results: HookResult[] }>
  onFinish(changedFiles: string[], signal?: AbortSignal): Promise<HookResult[]>
}

function clip(out: string): string {
  const t = trimOutput(out, HOOK_OUTPUT_LINES).trim()
  return t.length > HOOK_OUTPUT_CHARS ? `${t.slice(0, HOOK_OUTPUT_CHARS)}\n… (gekürzt)` : t
}

/** Hook-Ausfuehrung fuer einen Lauf. shell = runShell (Tests: Ersatz). */
export function createHookRunner(hooks: ForgeHooks, cwd: string, o: { shell?: HookShell; win?: boolean } = {}): HookRunner {
  const h = normalizeHooks(hooks)
  const shell = o.shell ?? runShell
  const win = o.win ?? isWindows()
  const exec = async (event: HookEvent, entry: HookEntry, command: string, env: Record<string, string>, target: string | undefined, signal?: AbortSignal): Promise<HookResult> => {
    const timeout = entry.timeoutSec ?? HOOK_DEFAULT_TIMEOUT_SEC
    // Welle 33: ein Formatierer-Hook ueber das ganze Projekt darf die Prueftests nicht umschreiben (sonst "manipuliert")
    const snap = snapshotPrueferTests(cwd)
    const r = await shell(command, cwd, timeout, signal, { FORGE_HOOK_EVENT: event, FORGE_PROJECT: cwd, ...env })
    restorePrueferTests(snap, `Hook ${event} „${command.slice(0, 120)}“ (forge.json)`)
    const ok = r.code === 0 && !r.timedOut
    const head = r.timedOut ? `Zeitlimit nach ${timeout} s` : `exit ${r.code}`
    return { event, command, ok, output: clip(`${head}\n${r.output}`), durationMs: r.durationMs, ...(target ? { target } : {}), ...(r.timedOut ? { timedOut: true } : {}), code: r.code }
  }
  const skipped = (event: HookEvent, command: string, target: string): HookResult => ({
    event, command, ok: false, skipped: true, durationMs: 0, target,
    output: `übersprungen: der Pfad „${target}“ enthält Sonderzeichen, die im Platzhalter {file} nicht sicher sind – im Hook die Umgebungsvariable FORGE_FILE nutzen.`
  })
  return {
    has: (event) => (h[event]?.length ?? 0) > 0,
    async afterEdit(relPath, absPath, signal) {
      const out: HookResult[] = []
      for (const e of h.afterEdit ?? []) {
        if (signal?.aborted) break
        if (!fileMatchesHook(e.match, relPath, win)) continue
        const cmd = expandHookCommand(e.command, relPath, win)
        if (cmd === null) { out.push(skipped('afterEdit', e.command, relPath)); continue }
        out.push(await exec('afterEdit', e, cmd, { FORGE_FILE: absPath, FORGE_FILE_REL: relPath }, relPath, signal))
      }
      return out
    },
    async beforeCommand(command, signal) {
      const results: HookResult[] = []
      for (const e of h.beforeCommand ?? []) {
        if (signal?.aborted) break
        if (!commandMatchesHook(e.match, command, win)) continue
        const r = await exec('beforeCommand', e, e.command, { FORGE_COMMAND: command }, command, signal)
        // Sicher ist sicher: Exit ≠ 0, Zeitlimit und Startfehler sperren den Befehl (fail-closed)
        if (!r.ok) {
          const b = { ...r, blocked: true }
          results.push(b)
          return { blocked: b, results }
        }
        results.push(r)
      }
      return { blocked: null, results }
    },
    async onFinish(changedFiles, signal) {
      const out: HookResult[] = []
      for (const e of h.onFinish ?? []) {
        if (signal?.aborted) break
        out.push(await exec('onFinish', e, e.command, { FORGE_CHANGED_FILES: changedFiles.join('\n') }, undefined, signal))
      }
      return out
    }
  }
}

/** Shell-Befehl eines Aufrufs fuer beforeCommand (run_command/run_background: command, verify: target - auch mehrzeilig). */
export function hookCommandOf(name: string, args: Record<string, unknown> | undefined): string | null {
  const a = args ?? {}
  const raw = name === 'run_command' || name === 'run_background' ? a.command : name === 'verify' ? a.target : undefined
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

/** Tool-Ausgabe fuer einen gesperrten Befehl. */
export function hookBlockedOutput(r: HookResult): string {
  return `${HARNESS_HOOK_BLOCKED} (forge.json beforeCommand „${r.command}“, ${r.timedOut ? 'Zeitlimit' : `exit ${r.code ?? '?'}`}). Der Befehl wurde NICHT ausgeführt.${r.output ? `\nAusgabe des Hooks:\n${r.output}` : ''}\nNimm einen anderen Weg oder frage den Benutzer, statt den Befehl abgewandelt zu wiederholen.`
}

/** Anhang an die Ausgabe von write_file/edit_file nach den afterEdit-Hooks. changed = ein Hook hat die Datei veraendert. */
export function afterEditNote(results: HookResult[], changed: boolean): string {
  if (!results.length) return ''
  const lines = results.map((r) => r.skipped
    ? `${HARNESS_HOOK_PREFIX} „${r.command}“: ${r.output}`
    : r.ok
      ? `${HARNESS_HOOK_PREFIX} „${r.command}“: ok`
      : `${HARNESS_HOOK_PREFIX} „${r.command}“ meldet einen Fehler (${r.timedOut ? 'Zeitlimit' : `exit ${r.code ?? '?'}`}):\n${r.output}\nBehebe das, wenn es deine Änderung betrifft.`)
  if (changed) lines.push(`${HARNESS_HOOK_PREFIX}: die Datei wurde vom Hook verändert (z. B. formatiert) – lies sie mit read_file neu, bevor du sie weiter änderst.`)
  return `\n${lines.join('\n')}`
}
