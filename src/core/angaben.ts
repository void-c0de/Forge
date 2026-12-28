// Angaben eines Werkzeug-Aufrufs in lesbaren Worten: „Höchstens Seiten: 50“ statt „max_pages: 50“. Fuer die Schritt-Zeilen im Fenster und die
// Frage um Erlaubnis (Karte und Windows-Meldung). Rein, ohne Node und React.
export const FELD: Record<string, string> = {
  path: 'Datei', files: 'Dateien', command: 'Befehl', cwd: 'Ordner', timeout_sec: 'Höchstens (Sek.)', query: 'Suche', pattern: 'Muster', glob: 'Dateiart', url: 'Adresse', uri: 'Adresse', id: 'Kennung',
  name: 'Name', title: 'Titel', body: 'Text', text: 'Text', content: 'Inhalt', new_content: 'Neuer Inhalt', old_text: 'Alter Text', symbol: 'Stelle', new_name: 'Neuer Name', start_line: 'Ab Zeile', end_line: 'Bis Zeile',
  server: 'Server', tool: 'Werkzeug', action: 'Aktion', arguments: 'Angaben', method: 'Art', headers: 'Kopfzeilen', json: 'Daten', max_results: 'Höchstens', max: 'Höchstens', depth: 'Tiefe', dir: 'Zielordner', repo: 'Repository',
  ref: 'Stand', wait_for: 'Wartet auf', wait_sec: 'Wartet höchstens (Sek.)', wait_ms: 'Wartezeit (ms)', selector: 'Element', eval: 'Skript', screenshot: 'Screenshot', source: 'Quelle', tags: 'Schlagwörter', target: 'Befehl', reason: 'Warum',
  sentence: 'Satz', note: 'Hinweis', effect: 'Wirkung', regex: 'Regulärer Ausdruck', enabled: 'Eingeschaltet', mode: 'Art', type: 'Art', edits: 'Änderungen', tasks: 'Etappen', todo: 'Aufgabenliste', register: 'Als Wissensquelle', subdir: 'Unterordner', context: 'Zeilen drumherum',
  line: 'Zeile', usages: 'Verwendungen', fetch_top: 'Treffer mitlesen', reader: 'Lesedienst', overwrite: 'Überschreiben', include: 'Nur mit', exclude: 'Ohne', max_pages: 'Höchstens Seiten', same_path_only: 'Nur unter der Startadresse', follow_urls: 'Verlinkte Seiten', max_points: 'Höchstens', max_chars: 'Höchstens Zeichen', git_diff: 'Änderungen seit dem letzten Commit', expected_hash: '', questions: 'Fragen', question: 'Frage', options: 'Möglichkeiten'
}
export const gross = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)
export const feldName = (k: string): string => FELD[k] ?? gross(k.replace(/_/g, ' '))

/** Ein Wert als lesbarer Text - verschachtelte Angaben werden zu "name: wert", nie zu JSON. */
export function lesbar(v: unknown, tiefe = 0): string {
  if (v === null || v === undefined) return '–'
  if (v === true) return 'ja'
  if (v === false) return 'nein'
  if (typeof v === 'number') return String(v)
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.length === 0 ? '–' : v.map((x) => lesbar(x, tiefe + 1)).join(v.some((x) => typeof x === 'object' && x) ? '\n' : ', ')
  const e = Object.entries(v as Record<string, unknown>)
  return e.length === 0 ? '–' : e.map(([k, x]) => `${feldName(k) || k}: ${lesbar(x, tiefe + 1)}`).join(tiefe ? ', ' : '\n')
}
