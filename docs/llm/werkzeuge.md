# Werkzeuge – Überblick

Welche Werkzeuge im Lauf verfügbar sind, steht in der Tool-Liste; im Plan-Modus nur lesende und Internet-Werkzeuge.
`notes` nur mit eingeschaltetem Notizblock, `find_symbol` nur mit eingeschalteter Repo-Karte.

## Weitere Ordner des Projekts
Ein Projekt kann mehrere Ordner haben. Der erste ist der Hauptordner: relative Pfade zählen dort, dort laufen Befehle und verify. Dateien in
einem weiteren Ordner schreibst du als `name/pfad` (zum Beispiel `design-system/farben.css`). Jeder weitere Ordner ist „nur lesen“ oder
„darf geändert werden“; das Recht ändert nur der Benutzer. Ohne `path` suchen grep und list_files nur im Hauptordner. Liegt ein Pfad in
keinem der Ordner, fragt Forge den Benutzer von selbst – rufe das Werkzeug einfach mit dem Pfad auf und frage nicht vorher mit ask_user.

## Lesen und Suchen
- `read_file` – Zeilen einer Datei (Standard 120, max. 300 je Aufruf) mit `hash(a-b)` für edit_file, gezielt ein ganzes Symbol per `symbol="name"` oder den Arbeitsbaum-Diff per `git_diff=true`. Große Dateien ohne Bereich/Symbol: nur Umriss.
- `outline` – Umriss einer Datei (Zeilennummern + Signaturen). Billig, vor read_file nutzen.
- `grep` – RegEx-Suche (`pfad:zeile: text`), optional `context`; nutzt `ripgrep` (`rg`, beachtet `.gitignore`), falls installiert.
- `list_files` – Dateibaum (ohne node_modules, .git, out, dist, target, …).
- `find_symbol` – Definition und Verwendungen eines Symbols; mit `new_name` projektweit per Sprachserver umbenennen.
- `search_docs` – Wissensquellen durchsuchen; `source="forge"` = dieses Forge-Handbuch (forge.json, verify, Werkzeuge).

## Ändern
- `write_file` – ganze Datei schreiben (neue Dateien, kleine Dateien).
- `edit_file` – Datei bearbeiten per eindeutigem `old_text` → `new_content` (Einrückung passt sich an) oder `start_line..end_line` (mit ±5-Zeilen-Hash-Korrektur und Selbstheilung bei ungelesener Datei).
- `multi_edit` – mehrere Änderungen in EINER Datei atomar (je Eintrag per `old_text` oder `start_line..end_line`, Stand vor dem Aufruf).

## Ausführen und Prüfen
- `run_command` – Shell-Befehl im Projekt (Windows: cmd, Linux: bash; `.venv`/`venv` und `node_modules/.bin` liegen automatisch vorne im `PATH`).
- `run_background` / `read_output` / `stop_process` – Hintergrund-Prozesse (Dev-Server, Watcher); am Auftragsende beenden.
- `verify` – Prüfbefehl ausführen; `target="<befehl>"` = gezielter Nachweis. Details: Handbuch „verify“.
- `propose_verify` – kein Prüfbefehl festgelegt: Forge den richtigen nennen (`command`, `reason`), nachdem er einmal durchlief; dann gilt er beim nächsten verify
- `browser_check` – Webseite (`url`) oder lokale HTML-Datei (`path`) im Headless-Browser prüfen: Konsolen-/Runtime-Fehler, kaputte Requests, Layout-/Canvas-Maße, sichtbarer Text, optional `eval` und `screenshot`.
- `mcp` – Angebundene MCP-Server (stdio und Streamable HTTP) nutzen: `action="list"`, `action="call"` oder `action="read_resource"`.

## Planen und Rückfragen
- `set_tasks` – Größeres in Etappen teilen oder mit `todo=true` eine Liste zum Abhaken.
- `notes` – Notizblock für diesen Auftrag.
- `ask_user` – Rückfrage mit Antwort-Auswahl.

## Gedächtnis und Regeln
- `remember` – festhalten, was in einem späteren Chat hilft (`immer=true`: gilt ab jetzt in jedem Chat). Frühere Einträge liest du mit `search_docs source="gedächtnis"`.
- `learn_from_file` – Regeln/Fakten aus einer Datei lernen (nur auf Wunsch des Benutzers).
- `keyword_rules` – eigene Stichwörter verwalten (add nur auf Bitte des Benutzers).
- `use_skill` – Schritt-Anleitung eines Skills laden.

## Internet und GitHub
- `web_search` / `web_fetch` – Internetsuche (lokales SearXNG, optional `fetch_top=1..2` liest die Top-Treffer sofort mit) und Webseite als Text.
- `http_request` – HTTP-Anfrage für APIs.
- `save_page` / `crawl_site` – Webseiten als Markdown speichern (optional als Wissensquelle).
- `github_search` / `github_read` / `github_fetch_repo` – GitHub suchen, online lesen, Repo als Wissensquelle laden.
