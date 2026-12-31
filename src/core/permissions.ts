// Welle 14: dauerhafte Freigaben pro Befehlsmuster und Projekt ("Immer erlauben: npm test"). Rein, ohne Node-Importe
// (Oberflaeche, Main und Agent nutzen dieselbe Logik). Regeln liegen in settings.agent.commandRules.
import type { CommandRule, ToolCall } from './types'
import { COMMAND_RULES_MAX, COMMAND_RULE_MAX_CHARS } from './types'

/**
 * Befehl vergleichbar machen: Leerraum zusammenfassen, aussen kuerzen. Pruefung Welle 14: Zeilenumbrueche bleiben erhalten (sie
 * trennen in der Shell Befehle wie ";") - sonst wurde "npm run build<Umbruch>rm -rf x" zu "npm run build rm -rf x" und ein
 * Muster "npm run *" gab den zweiten Befehl ohne Rueckfrage frei.
 */
export function normalizeCommand(command: string): string {
  return command.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
}

/** Shell-Verkettungen/Umleitungen/Ersetzungen: ein * im Muster darf sie nie abdecken ("npm run *" erlaubt nicht "npm run x && rm …"). */
const CHAIN_RE = /[;&|<>`\r\n]|\$\(/

/** Platzhalter * als Regex: beliebiger Text ohne Verkettungszeichen. */
const WILDCARD = '[^;&|<>`\\r\\n]*'
function escapeRegExp(x: string): string {
  return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Hat der Befehl Verkettungen, Umleitungen oder Befehlsersetzungen? Dann gilt nur ein genau passendes Muster. */
export function hasShellChain(command: string): boolean {
  return CHAIN_RE.test(command)
}

/**
 * Passt der Befehl auf das Muster? Genau gleich (nach normalizeCommand, Gross/Klein zaehlt) oder mit * als Platzhalter fuer
 * beliebigen Text OHNE Verkettung. Enthaelt der Befehl eine Verkettung, muss das Muster ihn genau (ohne *) treffen.
 */
export function commandMatches(pattern: string, command: string): boolean {
  const p = normalizeCommand(pattern)
  const c = normalizeCommand(command)
  if (!p || !c) return false
  if (p === c) return true
  // Pruefung Welle 14: ein Muster beginnt mit einem festen Befehl ("npm run *") - "*" oder "* test" gaebe jedes Programm frei
  if (!p.includes('*') || p.startsWith('*') || hasShellChain(c)) return false
  const parts = p.split('*').map(escapeRegExp)
  const re = new RegExp('^' + parts.join(WILDCARD) + '$')
  return re.test(c)
}

/** Pfadvergleich ohne Node: Trenner vereinheitlichen, Schraegstrich am Ende weg; Windows-Pfade ohne Gross/Klein. */
export function sameProject(a: string, b: string): boolean {
  const n = (p: string): string => {
    const x = p.trim().replace(/\\/g, '/').replace(/\/+$/, '')
    return /^[a-z]:/i.test(x) ? x.toLowerCase() : x
  }
  return !!a.trim() && n(a) === n(b)
}

/** Regeln dieses Projekts (leere Muster ausgelassen). */
export function rulesFor(rules: readonly CommandRule[] | undefined, cwd: string): CommandRule[] {
  return (rules ?? []).filter((r) => r.pattern.trim() && sameProject(r.cwd, cwd))
}

/** Erlaubt eine Regel dieses Projekts den Befehl? */
export function commandAllowedByRules(rules: readonly CommandRule[] | undefined, cwd: string, command: string): boolean {
  return rulesFor(rules, cwd).some((r) => commandMatches(r.pattern, command))
}

/** Tools, deren Aufruf einen Shell-Befehl ausfuehrt (Freigabe-Regeln gelten nur fuer sie). */
export const COMMAND_TOOLS = ['run_command', 'run_background', 'verify'] as const

/**
 * Shell-Befehl eines Aufrufs (run_command/run_background: command, verify: target); null = kein Befehl. Pruefung Welle 14: mehrzeilige
 * Befehle (mehrere Befehle in einem Aufruf) bekommen keine dauerhafte Freigabe - sie fragen immer nach.
 */
export function commandOfCall(call: Pick<ToolCall, 'name' | 'arguments'>): string | null {
  const a = call.arguments ?? {}
  const raw = call.name === 'run_command' || call.name === 'run_background' ? a.command : call.name === 'verify' ? a.target : undefined
  if (typeof raw !== 'string') return null
  const c = normalizeCommand(raw)
  return c && !/[\r\n]/.test(c) ? c : null
}

/** Pruefung Welle 14: Fehlertext fuer ein unzulaessiges Muster (leer, mehrzeilig, zu lang, beginnt mit *); null = in Ordnung. */
export function patternError(pattern: string): string | null {
  const p = normalizeCommand(pattern)
  if (!p) return 'Leeres Befehlsmuster.'
  if (/[\r\n]/.test(p)) return 'Ein Befehlsmuster ist eine Zeile.'
  if (p.length > COMMAND_RULE_MAX_CHARS) return `Befehl zu lang für eine dauerhafte Freigabe (höchstens ${COMMAND_RULE_MAX_CHARS} Zeichen).`
  if (p.startsWith('*')) return 'Ein Muster beginnt mit einem festen Befehl (z. B. „npm run *“), nicht mit *.'
  return null
}

/** Neue Regel anlegen (Dublette = vorhandene Liste unveraendert). Wirft bei leerem Muster/fehlendem Projekt (deutscher Text). */
export function addCommandRule(rules: readonly CommandRule[] | undefined, cwd: string, pattern: string, now = Date.now(), id?: string): CommandRule[] {
  const p = normalizeCommand(pattern)
  const bad = patternError(p)
  if (bad) throw new Error(bad)
  if (!cwd.trim()) throw new Error('Kein Projektordner für die Freigabe.')
  const list = [...(rules ?? [])]
  if (list.some((r) => sameProject(r.cwd, cwd) && normalizeCommand(r.pattern) === p)) return list
  if (list.length >= COMMAND_RULES_MAX) throw new Error(`Höchstens ${COMMAND_RULES_MAX} Freigaben – bitte alte in den Einstellungen löschen.`)
  list.push({ id: id ?? `r${now.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, cwd, pattern: p, createdAt: now })
  return list
}

/** Pruefung Welle 14: Befehl, den die Erlaubnis-Karte als "Immer erlauben: …" anbieten darf (Befehl und als Muster zulaessig). */
export function ruleCommandOf(call: Pick<ToolCall, 'name' | 'arguments'>): string | null {
  const c = commandOfCall(call)
  return c && !patternError(c) ? c : null
}

// run_command kann Dateien aendern (echo >, npm install, git checkout ...). Nur klar lesende Befehle
// gelten nicht als Aenderung; alles andere erzwingt danach ein gruenes verify vor dem Abschluss.
const READ_ONLY_CMD_RE =
  /^(dir|ls|tree|type|cat|head|tail|more|findstr|grep|rg|where|which|echo\s[^>|]*|git\s+(status|log|diff|show|branch|blame|ls-files|rev-parse)|node\s+(-v|--version)|npm\s+(-v|--version|ls|list|view|outdated|audit)|python3?\s+(-V|--version)|tsc\s+--noEmit|cargo\s+(--version|metadata)|pip3?\s+(show|list|--version))(\s|$)/i
export function isReadOnlyCommand(command: string): boolean {
  const c = command.trim()
  // Gegenpruefung F7: jede Verkettung/Umleitung/Ersetzung (; & | < > ` $( Zeilenumbruch) - auch ein einzelnes & (cmd) oder
  // `ls ; rm -rf src` - ist nie "nur lesend". Gleiche Erkennung wie bei den Freigabe-Regeln (permissions.ts).
  if (hasShellChain(c)) return false
  return READ_ONLY_CMD_RE.test(c) && !SCHREIBT_DOCH_RE.test(c) && zweigNurAnzeigen(c)
}
/** Welle 74: Unterbefehle und Schalter, mit denen ein sonst nur lesender Befehl doch schreibt oder etwas startet. */
const SCHREIBT_DOCH_RE = /^npm\s+audit\s+(.*\s)?fix\b|^git\s.*\s--(output|ext-diff)\b|^rg\s.*--(pre|hostname-bin)\b|^tree\s(.*\s)?-o\b/i
/** „git branch“ zeigt nur ohne Namen oder mit reinen Anzeige-Schaltern; „git branch neu“, -D, -m … aendern etwas. */
function zweigNurAnzeigen(c: string): boolean {
  const m = /^git\s+branch\b(.*)$/i.exec(c)
  if (!m) return true
  const w = m[1]!.trim().split(/\s+/).filter(Boolean)
  const suche = w.some((x) => /^(-l|--list|--(no-)?contains|--(no-)?merged|--points-at)(=|$)/.test(x))
  return w.every((x) => /^(-[arvlqi]+|--(all|remotes|verbose|list|show-current|ignore-case|(no-)?color|(no-)?column|(no-)?abbrev|sort|format|(no-)?contains|(no-)?merged|points-at)(=.*)?)$/.test(x) || (suche && !x.startsWith('-')))
}

/** Welle 88: nur anzeigend, aber mit Netzabruf (npm view/outdated/audit, cargo metadata, pip list --outdated) oder mit eigenem Lauf im Projekt (tsc). */
const FRAGT_DOCH_RE = /^(npm\s+(view|outdated|audit)|tsc|cargo\s+metadata)(\s|$)|^pip3?\s+list\s(.*\s)?(-[a-z]*[ou][a-z]*|--outdated|--uptodate)(\s|=|$)/i
/** Programme der Eingabeaufforderung, deren Schalter mit / beginnen (dir /s /b). */
const CMD_SCHALTER_RE = /^(dir|findstr|tree|where)$/i
/**
 * Welle 88: Befehl, der in keinem Modus eine Frage braucht und auch im Modus plan laufen darf: Er zeigt nur an (isReadOnlyCommand), geht
 * nicht ins Netz und bleibt im Projekt. Jedes Argument, das hinausfuehren koennte, macht ihn wieder zu einem gewoehnlichen Befehl:
 * absoluter Pfad, Laufwerk, ~, „..“ als Pfadteil, Variablen ($x, %x%), Maskierung (\ ausserhalb von Windows, ^), geschweifte Klammern
 * und Muster, die auf „..“ passen koennen (.*). win = der Befehl laeuft unter Windows.
 */
export function fragtNieBefehl(command: string, win: boolean): boolean {
  const c = normalizeCommand(command)
  if (!isReadOnlyCommand(c) || FRAGT_DOCH_RE.test(c)) return false
  if (/[$^{}]|%[^%\s]+%/.test(c) || (!win && c.includes('\\'))) return false
  const [programm, ...worte] = c.split(' ')
  const schalter = win && CMD_SCHALTER_RE.test(programm!)
  for (const roh of worte) {
    const w = roh.replace(/["']/g, '')
    if (/(^|[^\w.])\.\.|\.\.($|[^\w.])/.test(w) || /(^|[\\/=:,;])\.[*?[]/.test(w) || /(^|[=,;:])[A-Za-z]:/.test(w)) return false
    for (const teil of w.split(/[=:,;]/)) {
      if (/^[\\~]/.test(teil)) return false
      if (teil.startsWith('/') && !(schalter && /^\/[a-z?][a-z-]?$/i.test(teil))) return false
    }
  }
  return true
}
