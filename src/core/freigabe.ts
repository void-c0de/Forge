// Frage um Erlaubnis: aus einem Werkzeug-Aufruf ein Satz in Alltagssprache. Fuer die Karte im Fenster und die Windows-Meldung. Rein, ohne React.
// Ein neues Werkzeug bekommt hier einen Eintrag; test/w79-freigabe.test.ts geht alle Werkzeuge durch und faellt ohne Eintrag durch.
import { FELD, feldName, lesbar } from './angaben'
import type { ToolCall } from './types'

export interface FreigabeFrage {
  frage: string
  /** worum es geht, in Festbreite: Befehl, Pfad, Adresse - darunter die uebrigen Angaben */
  was: string
  /** Pfad der Datei (Rechtsklick-Menue), falls es um eine geht */
  datei?: string
}
type Werte = Record<string, unknown>
const s = (v: unknown): string => (typeof v === 'string' ? v : '')
const basename = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const kurz = (t: string): string => (t.length > 600 ? `${t.slice(0, 600)} …` : t)
/** Angaben, die noch nicht oben stehen, eine je Zeile. */
const uebrige = (a: Werte, ohne: readonly string[] = []): string[] =>
  Object.entries(a).filter(([k, v]) => !ohne.includes(k) && v !== '' && v !== undefined && v !== null && FELD[k] !== '').map(([k, v]) => `${feldName(k)}: ${lesbar(v, 1)}`)
/** haupt = steht allein in der ersten Zeile; genannt = Angaben, die darin schon vorkommen. */
const mit = (frage: string, haupt: string, a: Werte, genannt: readonly string[]): FreigabeFrage => ({ frage, was: kurz([haupt, ...uebrige(a, genannt)].filter(Boolean).join('\n')) })

const STICHWORT: Readonly<Record<string, string>> = { list: 'Darf Forge deine Stichwörter ansehen?', test: 'Darf Forge deine Stichwörter ausprobieren?', remove: 'Darf Forge dieses Stichwort löschen?' }

export function freigabeFrage(c: ToolCall): FreigabeFrage {
  const a = c.arguments ?? {}
  const pfad = s(a.path) || s(a.file) || (Array.isArray(a.files) ? a.files.map(s).filter(Boolean).join(', ') : '')
  switch (c.name) {
    case 'run_command': return { frage: 'Darf Forge diesen Befehl ausführen?', was: s(a.command) }
    case 'run_background': return { frage: 'Darf Forge diesen Befehl im Hintergrund starten?', was: s(a.command) }
    case 'verify': return { frage: 'Darf Forge diese Prüfung ausführen?', was: s(a.target) || 'Prüfbefehl des Projekts' }
    case 'write_file': return { frage: `Darf Forge ${basename(pfad) || 'die Datei'} schreiben?`, was: pfad, datei: pfad }
    case 'edit_file':
    case 'multi_edit': return { frage: `Darf Forge ${basename(pfad) || 'die Dateien'} ändern?`, was: pfad, ...(pfad && !pfad.includes(', ') ? { datei: pfad } : {}) }
    case 'web_search': return { frage: 'Darf Forge im Internet suchen?', was: s(a.query) }
    case 'web_fetch': return { frage: 'Darf Forge diese Seite laden?', was: s(a.url) }
    case 'save_page': return mit('Darf Forge diese Webseite speichern?', s(a.url), a, ['url'])
    case 'crawl_site': return mit('Darf Forge Seiten von dieser Website speichern?', s(a.url), a, ['url'])
    case 'http_request': return mit('Darf Forge diese Anfrage senden?', `${(s(a.method) || 'GET').toUpperCase()} ${s(a.url)}`.trim(), a, ['method', 'url'])
    case 'github_search': return mit('Darf Forge auf GitHub suchen?', s(a.query), a, ['query'])
    case 'github_read': return mit('Darf Forge auf GitHub lesen?', [s(a.repo), s(a.path)].filter(Boolean).join('/'), a, ['repo', 'path'])
    case 'github_fetch_repo': return mit('Darf Forge dieses Projekt von GitHub holen?', s(a.repo), a, ['repo'])
    case 'keyword_rules': return mit(STICHWORT[s(a.action)] ?? 'Darf Forge deine Stichwörter ändern?', s(a.pattern), a, ['pattern', 'action'])
    case 'find_symbol': return s(a.new_name)
      ? mit('Darf Forge das im ganzen Projekt umbenennen?', `${s(a.name)} → ${s(a.new_name)}`, a, ['name', 'new_name'])
      : mit('Darf Forge im Code suchen?', s(a.name), a, ['name'])
    case 'browser_check': return mit('Darf Forge diese Seite öffnen und ansehen?', s(a.url) || pfad, a, s(a.url) ? ['url'] : ['path'])
    case 'learn_from_file': return mit('Darf Forge aus dieser Datei lernen?', pfad, a, ['path'])
    case 'remember': return mit('Darf Forge sich das merken?', s(a.title), a, ['title'])
    case 'propose_verify': return mit('Darf Forge sich diesen Prüfbefehl merken?', s(a.command), a, ['command'])
    case 'stop_process': return { frage: 'Darf Forge diesen Hintergrund-Befehl beenden?', was: s(a.id) }
    case 'read_output': return mit('Darf Forge die Ausgabe dieses Hintergrund-Befehls lesen?', s(a.id), a, ['id'])
    case 'read_file': return mit(pfad.includes(', ') || a.files ? 'Darf Forge diese Dateien lesen?' : 'Darf Forge diese Datei lesen?', pfad, a, pfad ? ['path', 'file', ...(Array.isArray(a.files) && a.files.every((x) => typeof x === 'string') ? ['files'] : [])] : [])
    case 'outline': return mit('Darf Forge diese Datei überfliegen?', pfad, a, ['path'])
    case 'list_files': return mit('Darf Forge diesen Ordner ansehen?', pfad || 'Projektordner', a, ['path'])
    case 'grep': return mit('Darf Forge in den Dateien suchen?', s(a.pattern), a, ['pattern'])
    case 'search_docs': return mit('Darf Forge im Wissen suchen?', s(a.query), a, ['query'])
    case 'use_skill': return { frage: 'Darf Forge diesen Skill laden?', was: s(a.name) }
    case 'set_tasks': return mit('Darf Forge die Arbeit in Etappen aufteilen?', '', a, [])
    case 'notes': return mit('Darf Forge seine Notizen benutzen?', s(a.text), a, ['text', 'action'])
    case 'ask_user': return mit('Darf Forge dich etwas fragen?', '', a, [])
    case 'mcp': {
      const server = s(a.server) || 'MCP-Server'
      if (s(a.action) === 'read_resource') return mit(`Darf Forge bei „${server}“ nachlesen?`, s(a.uri), a, ['uri', 'server', 'action'])
      if (!s(a.tool)) return mit(s(a.server) ? `Darf Forge die Werkzeuge von „${server}“ ansehen?` : 'Darf Forge die Werkzeuge deiner MCP-Server ansehen?', '', a, ['server', 'action'])
      return { frage: `Darf Forge „${s(a.tool)}“ von „${server}“ benutzen?`, was: kurz(uebrige(a.arguments && typeof a.arguments === 'object' && !Array.isArray(a.arguments) ? (a.arguments as Werte) : { arguments: a.arguments }).join('\n')) }
    }
    // Unbekannt (z. B. aus einem alten Chat): Es geht um Daten an etwas Fremdes - Name und alle Angaben nennen
    default: return { frage: `Darf Forge das Werkzeug „${c.name}“ benutzen?`, was: kurz(uebrige(a).join('\n')) }
  }
}
