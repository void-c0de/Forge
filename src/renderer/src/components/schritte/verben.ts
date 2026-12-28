// Welle 74: Verb, Ziel und Symbol je Schritt (docs/design/DESIGN.md, "Schritt-Zeilen: Verben"). Reine Logik ohne React.
// Ein neues Werkzeug bekommt hier einen Eintrag; test/w74-schritte.test.tsx geht alle Werkzeuge durch und faellt ohne Eintrag durch.
import type { ToolCall } from '../../../../preload/api'
import type { IconName } from '../ui/Icon'
import { oneLine } from '../../lib/codeview'

export interface Kopf {
  symbol: IconName
  /** Vergangenheit ("Gelesen") und Gegenwart ("Liest"). */
  war: string
  ist: string
  ziel: string
  /** Ziel ist Pfad, Befehl oder Muster: etwas kleiner (13 px), wie in der Vorlage. */
  klein?: boolean
  /** Datei, um die es geht (Rechtsklick-Menue). */
  datei?: string
}

type Werte = Record<string, unknown>
const text = (a: Werte, k: string): string => (a[k] === undefined || a[k] === null ? '' : typeof a[k] === 'object' ? '' : String(a[k]))
const adresse = (u: string): string => u.replace(/^https?:\/\//i, '').replace(/\/$/, '')
/** "src\a.ts" und "./src/a.ts" einheitlich zeigen. */
const pfad = (p: string): string => p.replace(/\\/g, '/').replace(/^\.\//, '')

const VERBEN: Record<string, (a: Werte) => Kopf> = {
  read_file: (a) => {
    if (a.git_diff) return { symbol: 'branch', war: 'Gelesen', ist: 'Liest', ziel: 'Änderungen seit dem letzten Commit' }
    const viele = Array.isArray(a.files) ? a.files.map((f) => text((f ?? {}) as Werte, 'path')).filter(Boolean) : []
    if (viele.length) return { symbol: 'file', war: 'Gelesen', ist: 'Liest', ziel: viele.map(pfad).join(', '), klein: true, datei: viele[0] }
    return { symbol: 'file', war: 'Gelesen', ist: 'Liest', ziel: pfad(text(a, 'path')) + (text(a, 'symbol') ? ` · ${text(a, 'symbol')}` : ''), klein: true, datei: text(a, 'path') }
  },
  outline: (a) => ({ symbol: 'file', war: 'Überflogen', ist: 'Überfliegt', ziel: pfad(text(a, 'path')), klein: true, datei: text(a, 'path') }),
  list_files: (a) => {
    const p = pfad(text(a, 'path'))
    const ganz = !p || p === '.'
    return { symbol: 'folder', war: 'Ordner angesehen', ist: 'Sieht Ordner an', ziel: ganz ? (text(a, 'glob') || 'Projektordner') : p + (text(a, 'glob') ? ` · ${text(a, 'glob')}` : ''), klein: !ganz || !!text(a, 'glob') }
  },
  grep: (a) => ({ symbol: 'search', war: 'Gesucht', ist: 'Sucht', ziel: text(a, 'pattern'), klein: true }),
  find_symbol: (a) => text(a, 'new_name')
    ? { symbol: 'pen', war: 'Umbenannt', ist: 'Benennt um', ziel: `${text(a, 'name')} → ${text(a, 'new_name')}`, klein: true }
    : { symbol: 'search', war: 'Gesucht', ist: 'Sucht', ziel: text(a, 'name'), klein: true },
  write_file: (a) => ({ symbol: 'pen', war: 'Geschrieben', ist: 'Schreibt', ziel: pfad(text(a, 'path')), klein: true, datei: text(a, 'path') }),
  edit_file: (a) => ({ symbol: 'pen', war: 'Geändert', ist: 'Ändert', ziel: pfad(text(a, 'path')), klein: true, datei: text(a, 'path') }),
  multi_edit: (a) => ({ symbol: 'pen', war: 'Geändert', ist: 'Ändert', ziel: pfad(text(a, 'path')), klein: true, datei: text(a, 'path') }),
  run_command: (a) => ({ symbol: 'term', war: 'Ausgeführt', ist: 'Führt aus', ziel: oneLine(text(a, 'command')), klein: true }),
  run_background: (a) => ({ symbol: 'bg', war: 'Im Hintergrund gestartet', ist: 'Startet im Hintergrund', ziel: oneLine(text(a, 'command')), klein: true }),
  read_output: (a) => ({ symbol: 'term', war: 'Ausgabe gelesen', ist: text(a, 'wait_for') ? 'Wartet auf Ausgabe' : 'Liest Ausgabe', ziel: text(a, 'wait_for') ? `${text(a, 'id')} · „${text(a, 'wait_for')}“` : text(a, 'id'), klein: true }),
  stop_process: (a) => ({ symbol: 'stop', war: 'Beendet', ist: 'Beendet', ziel: /^alle$/i.test(text(a, 'id')) ? 'alle Hintergrund-Befehle' : text(a, 'id'), klein: true }),
  verify: (a) => ({ symbol: 'check', war: 'Geprüft', ist: 'Prüft', ziel: oneLine(text(a, 'target')), klein: true }),
  critic: () => ({ symbol: 'check', war: 'Durchgesehen', ist: 'Sieht durch', ziel: 'eigene Änderungen' }),
  web_search: (a) => ({ symbol: 'globe', war: 'Im Web gesucht', ist: 'Sucht im Web', ziel: text(a, 'query') }),
  web_fetch: (a) => ({ symbol: 'globe', war: 'Webseite gelesen', ist: 'Liest Webseite', ziel: adresse(text(a, 'url')) }),
  save_page: (a) => ({ symbol: 'save', war: 'Webseite gespeichert', ist: 'Speichert Webseite', ziel: adresse(text(a, 'url')) }),
  crawl_site: (a) => ({ symbol: 'globe', war: 'Webseiten gesammelt', ist: 'Sammelt Webseiten', ziel: adresse(text(a, 'url')) }),
  github_search: (a) => ({ symbol: 'branch', war: 'Auf GitHub gesucht', ist: 'Sucht auf GitHub', ziel: text(a, 'query') }),
  github_read: (a) => ({ symbol: 'branch', war: 'Von GitHub gelesen', ist: 'Liest von GitHub', ziel: adresse(text(a, 'repo')) + (text(a, 'path') ? `/${text(a, 'path')}` : '') }),
  github_fetch_repo: (a) => ({ symbol: 'branch', war: 'Von GitHub geholt', ist: 'Holt von GitHub', ziel: adresse(text(a, 'repo')) }),
  http_request: (a) => ({ symbol: 'globe', war: 'Angefragt', ist: 'Fragt an', ziel: `${(text(a, 'method') || 'GET').toUpperCase()} ${adresse(text(a, 'url'))}`, klein: true }),
  remember: (a) => ({ symbol: 'mark', war: 'Gemerkt', ist: 'Merkt sich', ziel: text(a, 'title') }),
  search_docs: (a) => ({ symbol: 'book', war: 'Im Wissen gesucht', ist: 'Sucht im Wissen', ziel: text(a, 'query') || text(a, 'source') }),
  use_skill: (a) => ({ symbol: 'skill', war: 'Skill geladen', ist: 'Lädt Skill', ziel: text(a, 'name'), klein: true }),
  set_tasks: (a) => {
    const n = Array.isArray(a.tasks) ? a.tasks.length : 0
    if (a.todo) return { symbol: 'list', war: 'Aufgabenliste geführt', ist: 'Führt Aufgabenliste', ziel: n ? `${n} ${n === 1 ? 'Punkt' : 'Punkte'}` : '' }
    return { symbol: 'list', war: 'Etappen geplant', ist: 'Plant Etappen', ziel: n ? `${n} ${n === 1 ? 'Etappe' : 'Etappen'}` : '' }
  },
  learn_from_file: (a) => ({ symbol: 'mark', war: 'Aus Datei gelernt', ist: 'Lernt aus Datei', ziel: pfad(text(a, 'path')), klein: true, datei: text(a, 'path') }),
  keyword_rules: (a) => {
    const [war, ist] = ({ test: ['Stichwörter getestet', 'Testet Stichwörter'], add: ['Stichwort angelegt', 'Legt Stichwort an'], update: ['Stichwort geändert', 'Ändert Stichwort'], remove: ['Stichwort entfernt', 'Entfernt Stichwort'] } as Record<string, [string, string]>)[text(a, 'action')] ?? ['Stichwörter angesehen', 'Sieht Stichwörter an']
    return { symbol: 'tag', war, ist, ziel: text(a, 'name') || text(a, 'pattern') || text(a, 'sentence') || text(a, 'id') }
  },
  notes: (a) => text(a, 'action') === 'read'
    ? { symbol: 'note', war: 'Notizen gelesen', ist: 'Liest Notizen', ziel: '' }
    : { symbol: 'note', war: 'Notiert', ist: 'Notiert', ziel: oneLine(text(a, 'text')) },
  ask_user: (a) => ({ symbol: 'ask', war: 'Gefragt', ist: 'Fragt dich', ziel: frageText(a) }),
  propose_verify: (a) => ({ symbol: 'mark', war: 'Prüfbefehl genannt', ist: 'Merkt sich Prüfbefehl', ziel: oneLine(text(a, 'command')), klein: true }),
  mcp: (a) => {
    const act = text(a, 'action')
    if (act === 'call') return { symbol: 'plug', war: 'Werkzeug benutzt', ist: 'Benutzt Werkzeug', ziel: [text(a, 'server'), text(a, 'tool')].filter(Boolean).join(' · ') }
    if (act === 'read_resource') return { symbol: 'plug', war: 'Gelesen', ist: 'Liest', ziel: [text(a, 'server'), text(a, 'uri')].filter(Boolean).join(' · ') }
    return { symbol: 'plug', war: 'Werkzeuge angesehen', ist: 'Sieht Werkzeuge an', ziel: text(a, 'server') || 'alle Server' }
  },
  browser_check: (a) => {
    const ziel = text(a, 'url') ? adresse(text(a, 'url')) : pfad(text(a, 'path'))
    const datei = text(a, 'url') ? undefined : text(a, 'path') || undefined
    return a.screenshot === true
      ? { symbol: 'cam', war: 'Screenshot', ist: 'Macht Screenshot', ziel, klein: true, datei }
      : { symbol: 'screen', war: 'Seite angesehen', ist: 'Sieht Seite an', ziel, klein: true, datei }
  }
}

/** Werkzeuge mit eigenem Verb (fuer den Test ueber alle Werkzeuge). */
export function hatVerb(name: string): boolean { return name in VERBEN }

function frageText(a: Werte): string {
  let q: unknown = a.questions
  if (typeof q === 'string') { try { q = JSON.parse(q) } catch { return '' } }
  const f = (Array.isArray(q) ? q : q ? [q] : [a]) as Werte[]
  const t = text((f[0] ?? {}) as Werte, 'question') || text((f[0] ?? {}) as Werte, 'text')
  return t + (f.length > 1 ? ` (+${f.length - 1})` : '')
}

export function kopfVon(call: Pick<ToolCall, 'name' | 'arguments'>): Kopf {
  const f = VERBEN[call.name]
  const a = (call.arguments ?? {}) as Werte
  if (f) return f(a)
  return { symbol: 'plug', war: 'Werkzeug benutzt', ist: 'Benutzt Werkzeug', ziel: call.name.replace(/_/g, ' ') }
}
