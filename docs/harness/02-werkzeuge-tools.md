# Werkzeuge (Tools), Registry, Edit-Schutz, LSP, MCP & Browser

> **Zentrale Datei:** `src/core/tools/registry.ts` — definiert `ALL_TOOLS` (32 Tools), `planRefusal`, `callKind`, `getTool`, `toOpenAiTools`, `dispatchTool`.

---

## Tool-Registry & Dispatch (`src/core/tools/registry.ts`)

- **KV-Cache-Regel:** Die Reihenfolge in `ALL_TOOLS` ist Teil des OpenAI-Tool-Schemas im Prompt und **muss byte-stabil bleiben**. Neue Tools IMMER nur am Ende von `ALL_TOOLS` anhängen!
- **Eine Liste für alle Modi (Welle 72):** gesendet wird immer `ALL_TOOLS`, je Chat eingefroren (`Session.promptStart`). `planRefusal(def, args, kind)` lehnt in `plan` / „nur lesen“ alles ab, was schreibt oder ausführt; ausgeschaltete Tools antworten mit einem Satz aus `tools/tool-off.ts`.
- **`callKind(def, args)`:** Dynamische Einstufung einzelner Aufrufe:
  - `find_symbol` mit `new_name` → `'write'` (LSP-Rename!).
  - `browser_check` mit `eval` → `'exec'`.
  - Tools mit `readActions` (z. B. `keyword_rules` mit `action: 'list'|'test'`) → `'read'`.
- **`dispatchTool(name, args, ctx)`:**
  1. Prüft `prueferGuard` (`core/verify/pruefer-guard.ts`) — sperrt Schreib-/Exec-Zugriffe auf `.forge/pruefer/`.
  2. Erstellt bei `exec`-Tools einen Snapshot von `.forge/pruefer/` und stellt manipulierte Prüftests danach automatisch wieder her (`snapshotPrueferTests` / `restorePrueferTests`).
  3. Führt `tool.run(args, ctx)` aus, fängt `ToolError` sauber als `{ ok: false, output }` ab, kürzt Ausgabe mit `trimOutput` (`tools/output.ts`).

---

## Alle 32 Werkzeuge (`ALL_TOOLS` in fester Reihenfolge)

| # | Name | Datei | Kind | Funktion |
|---|---|---|---|---|
| 1 | `read_file` | `tools/read_file.ts` | `read` | Liest Dateien mit Zeilennummern + 8-Zeichen-SHA256-Hash (`hash.ts`), Lese-Diät (`READ_DIET_LINES = 200`), Deduplizierung über `ReadLedger`, Symbol-Bereich (`symbol-range.ts`). |
| 2 | `list_files` | `tools/list_files.ts` | `read` | Listet Dateien im `cwd` (ignoriert `DEFAULT_IGNORE` wie `node_modules`, `.git`, `dist`, `out`). |
| 3 | `grep` | `tools/grep.ts` | `read` | Sucht per `ripgrep` (`rg`) mit JS-Fallback (12 s / 15.000 Dateien Limit, `--no-ignore-vcs` für explizite Unterpfade). |
| 4 | `write_file` | `tools/write_file.ts` | `write` | Schreibt/erstellt Datei innerhalb `cwd` (`resolveInCwd`). |
| 5 | `edit_file` | `tools/edit_file.ts` | `write` | Bearbeitet Zeilenbereiche (Hash-gesichert + Fuzzy-Hash-Fenster `FUZZY_HASH_WINDOW` + `old_text`-Modus + Selbstheilung `selfHealExcerpt`). |
| 6 | `run_command` | `tools/run_command.ts` | `exec` | Führt Shell-Befehl in `cwd` aus (`runShell`, UTF-8-Env, Projekt-Toolchain-PATH, Prozessbaum-Abbruch `killTree`). |
| 7 | `run_background` | `tools/background.ts` | `exec` | Startet langlebigen Prozess (Dev-Server/Watcher, max `BACKGROUND_MAX_PROCS = 4`). |
| 8 | `read_output` | `tools/background.ts` | `read` | Liest gepufferte Ausgabe eines Hintergrundprozesses (optional `wait_seconds`, max 120 s). |
| 9 | `stop_process` | `tools/background.ts` | `exec` | Beendet Hintergrundprozess (inkl. Kindprozesse). |
| 10 | `verify` | `tools/verify.ts` | `exec` | Führt Projekt-Prüfbefehl (oder `target`) aus; ohne Prüfbefehl Syntaxprüfung geänderter Dateien (`VERIFY NEUTRAL`). |
| 11 | `web_search` | `tools/web_search.ts` | `web` | Sucht über lokales SearXNG (Port 8888); automatische Sprachwahl (`searchLanguageFor`), optional `fetch_top` (1–2 Seiten direkt mitlesen). |
| 12 | `web_fetch` | `tools/web_fetch.ts` | `web` | Lädt HTTP(S)-Seite, wandelt HTML in Text (`htmlToText`), erkennt JS-Shells (`looksLikeJsShell`). |
| 13 | `remember` | `tools/remember.ts` | `read` | Speichert Wissenspunkt im Gedächtnis (`MemoryStore`, max Body-Grenzen, keine Projektdatei-Änderung). Welle 85: Parameter `immer` (Eintrag steht im Überblick jedes neuen Chats). |
| 14 | `search_docs` | `tools/search_docs.ts` | `read` | Durchsucht lokale Wissensquellen (BM25), das eingebaute Forge-Handbuch (`source="forge"`, `handbook.ts`) oder liest im Gedächtnis nach (`source="gedächtnis"`, Welle 85: Kennung, Wörter oder `*`; `memory/uebersicht.ts`). |
| 15 | `use_skill` | `tools/use_skill.ts` | `read` | Lädt eine `SKILL.md`-Anleitung aus globalen oder Projekt-Skills. |
| 16 | `outline` | `tools/outline.ts` | `read` | Liefert Deklarations-Umriss einer Datei (`core/context/outline.ts`). |
| 17 | `set_tasks` | `tools/set_tasks.ts` | `read` | Legt Etappenliste (max 12) oder leichte Todo-Liste (`todo: true`) an/aktualisiert Status. |
| 18 | `save_page` | `tools/save_page.ts` | `write` | Lädt Webseite und speichert sie als Markdown (`web_save.ts`, blockiert Systemordner). |
| 19 | `crawl_site` | `tools/crawl_site.ts` | `write` | Crawlt Domain per Breitensuche (`robots.txt`-konform, max `CRAWL_HARD_MAX_PAGES = 500`), erzeugt `index.md`. |
| 20 | `github_search` | `tools/github.ts` | `web` | Sucht Repos/Code/Issues über `api.github.com`. |
| 21 | `github_read` | `tools/github.ts` | `web` | Liest README, Dateibaum oder Einzeldatei via `raw.githubusercontent.com`. |
| 22 | `github_fetch_repo` | `tools/github.ts` | `write` | Klont/lädt ein GitHub-Repo ins Projekt. |
| 23 | `http_request` | `tools/http_request.ts` | `web` | HTTP GET/POST/PUT/PATCH/DELETE mit Headern/Body, formatiert JSON. |
| 24 | `learn_from_file` | `tools/learn_from_file.ts` | `read` | Extrahiert Regeln, Fakten & Links aus Textdateien/Ordnern ins Gedächtnis (`memory/learn-files.ts`). |
| 25 | `keyword_rules` | `tools/keyword_rules.ts` | `write`* | Verwaltet eigene Stichwörter (`list`/`test` = `readActions`, `add`/`update`/`remove` = `write`). |
| 26 | `notes` | `tools/notes.ts` | `read` | Arbeits-Notizblock des Laufs (`append`/`set`/`read`, max 4000 Zeichen, überlebt Kompression & Etappen). |
| 27 | `find_symbol` | `tools/find_symbol.ts` | `read`* | Sucht Definition + Verwendungen (LSP oder Repo-Karte); mit `new_name` = LSP-Rename (`write`). |
| 28 | `ask_user` | `tools/ask_user.ts` | `read` | Rückfrage an den Benutzer mit 1–4 Auswahlfragen (`core/ask.ts`, `askUserBridge`). |
| 29 | `multi_edit` | `tools/multi_edit.ts` | `write` | Mehrere nicht-überlappende Änderungen in einer Datei in einem Aufruf (max `MULTI_EDIT_MAX`). |
| 30 | `propose_verify` | `tools/propose_verify.ts` | `read` | Schlägt dem Benutzer einen Prüfbefehl vor (zeigt `VerifyPromptCard`). |
| 31 | `mcp` | `tools/mcp.ts` | `exec`* | Einheitliche Bridge zu konfigurierten MCP-Servern (`list`/`call`/`read_resource`, vermeidet Prompt-Aufblähung). |
| 32 | `browser_check` | `tools/browser_check.ts` | `read`* | Öffnet lokale URL/HTML-Datei im isolierten Headless-Electron-Fenster (`main/browser-check.ts`); mit `eval` = `exec`. |

*\* dynamische Einstufung durch `callKind()`.*

---

## Edit-Schutz, Output-Kürzung & Syntaxprüfung

- **Pfad-Sicherheit (`tools/paths.ts`):** `resolveInCwd(cwd, relPath)` verhindert Path-Traversal außerhalb von `cwd` (wirft `ToolError`).
- **Datei-Edit-Erkennung (`tools/edit-tools.ts`):** `FILE_EDIT_TOOLS` = `['write_file', 'edit_file', 'multi_edit']` (`isFileEditTool`).
- **Diff-Vorschau & Hunk-Auswahl (`tools/preview.ts`, `core/diff/hunks.ts`):** `buildEditPreview` erzeugt Diff-Hunks für die Berechtigungskarte; Nutzer kann einzelne Hunks abwählen (`partialEditArgs`).
- **Output-Spill (`tools/output.ts`):** `trimOutput` kürzt große Ausgaben (`MAX_OUTPUT_CHARS`, `RUN_COMMAND_MAX_CHARS`, `GREP_MAX_CHARS`) und schreibt den Volltext in `.forge/tmp/out-*.log` (`spillOutputLog`), sodass das Modell gezielt mit `read_file` nachlesen kann.
- **Sofort-Syntaxprüfung (`tools/syntax.ts`, `tools/cxx-flags.ts`):** Nach jedem Edit prüft `syntaxCheck` in Sekunden die einzelne Datei (C/C++ via `detectCxxFlags` + Compiler, TS/JS, Python, Go, Rust, JSON). `findDependents` prüft abhängige Dateien. `runFinalBuild` prüft am Ende, falls `verify` keinen Build abdeckt (`verifyCoversBuild`).
- **Streuner-Binaries (`tools/stray-binaries.ts`, `main/stray-files.ts`):** Erkennt neue ausführbare Dateien (`a.out`, `.exe`, `.o`), die per `run_command` im Projektordner liegenblieben.

## Sprachserver (LSP) (`src/core/lsp/`)

- `lsp/client.ts`: JSON-RPC 2.0 über stdio (`Content-Length`-Framing) für `initialize`, `didOpen`/`didChange`, `publishDiagnostics`, `definition`, `references`, `rename`.
- `lsp/config.ts`: Konfiguriert `clangd`, `typescript-language-server` und `pyright-langserver` **ohne Dateien ins Projekt zu schreiben** (erzeugt ggf. temporäre `compile_commands.json` im Forge-Temp-Ordner, erkennt `.venv`).
- `lsp/manager.ts`: `LspManager` startet Server erst bei Bedarf (max `LSP_MAX_CLIENTS`, Idle-Timeout `LSP_IDLE_MS`), liefert Diagnosen (`formatLspDiagnostics`) nach Edits und Navigation/Rename für `find_symbol`.

## Model Context Protocol (MCP) (`src/core/mcp/`, `src/main/mcp-wire.ts`)

- `mcp/client.ts`: Eigener JSON-RPC 2.0 MCP-Client ohne Fremdpakete, unterstützt **stdio** und **Streamable HTTP**.
- `mcp/manager.ts`: `McpManager` (`sharedMcpManager`) startet konfigurierte Server lazy, hält Verbindungen über Runden und beendet sie nach `MCP_IDLE_MS`.
- Zugriff fürs Modell immer über das einzelne Tool `mcp` (`tools/mcp.ts`) statt hunderter Einzel-Tool-Schemas (schützt den KV-Cache!).
