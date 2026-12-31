# Gedächtnis (Memory), Wissensquellen (RAG / search_docs), Skills, Hooks & Freigaben

> **Module:** `src/core/memory/*`, `src/core/knowledge/*`, `src/core/skills/*`, `src/core/hooks.ts`, `src/core/permissions.ts`, `src/core/keyword-rules.ts`, `src/core/tools/handbook.ts`, sowie `src/main/knowledge.ts`, `src/main/skills.ts`, `src/main/learn.ts`, `src/main/rules.ts`, `src/main/hooks.ts`, `src/main/keyword-rules.ts`.

---

## Gedächtnis / Memory-Store (`src/core/memory/`)

- **`memory/store.ts` (`MemoryStore`):**
  - Speichert jeden Wissenspunkt als `<dataDir>/memory/<id>.md` + schnellen Index `<dataDir>/memory/index.json` (atomar geschrieben).
  - Seit Welle 85 wählt Forge nichts mehr nach Wortgleichheit aus (`recall`, `selectForTask`, `formatForPrompt` sind gelöscht). `list()` und `read(ids)` liefern die Einträge; `read` zählt `uses` nur im Arbeitsspeicher.
  - `MemoryPoint.art`: `'benutzer'` (vom Benutzer eingetragen, steht im Überblick jedes neuen Chats; Schalter „In jedem Chat zeigen“ auf der Karte) oder `'stand'` (Arbeitsstand, Feld `stand`). Ältere Einträge ordnet `memory/einordnung.ts` (`klasse`) beim Lesen ein, nichts wird umgeschrieben.
- **Überblick und Nachlesen (`memory/uebersicht.ts`, rein, ohne Dateizugriff):**
  - `gedaechtnisBlock(punkte, lage)`: einmal je Chat hinter der ersten Nachricht – Einträge des Benutzers (zusammen höchstens `UEBERBLICK_BENUTZER_MAX` Zeichen; was nicht passt, zeigt die Seite Gedächtnis über `ohnePlatz` als „passt nicht mehr hinein“), in diesem Ordner Gebautes, Notizen zum Projekt, alles andere als Zahl. Eingabe ist nur die Liste der Einträge und der Ordner, nie die Nachricht – darum ist er für jede Nachricht byte-gleich.
  - `leseGedaechtnis(punkte, query)`: `search_docs source="gedächtnis"` – Kennung(en) → ganze Einträge, Wörter → Treffer, `*` → alle Zeilen. Nur wirklich Gelesenes erscheint im Chat als „Erinnert“.
  - `gedaechtnisAnhang(punkte, id)`: Knopf „Weiterbauen“ – derselbe Text als Anhang „Gedächtnis: <Titel>“ an der ersten Nachricht eines neuen Chats (Feld `gedaechtnisEintrag` in `RUN_START`; bei einem Eintrag ohne Ordner arbeitet der neue Chat im selben Ordner unter `workspace/`, `main/sessions.ts arbeitsordnerVon`, ohne ein Projekt anzulegen).
  - **Unantastbarkeits-Regel:** Löschen von Chats oder Projekten löscht niemals Wissenspunkte.
- **Arbeitsstand statt selbsttätigem Lernen (`memory/arbeitsstand.ts`, `main/arbeitsstand.ts`, `memory/standtext.ts`, `fingerprint.ts`):**
  - Nach jedem Auftrag mit Änderungen hält Forge fest, was entstand, wo es liegt und was offen ist (Einstellung `agent.arbeitsstand`, Standard an) – aus Tatsachen des Laufs, ohne Modellaufruf. Ein Eintrag je Chat und Ordner; Chats ohne Ordner mit `stand.ort`.
  - Entfallen sind `learnFromFix`, `learnFromRun`, `reflection-learn.ts`, `own-test-learn.ts` und das Nachtragen in FORGE.md.
  - `fingerprint.ts`: `findKnownFix` trifft nur noch den genauen Fingerabdruck in diesem Projekt (oder ohne Projekt) und nennt eine Tatsache: „[Harness] Diese Meldung gab es hier schon …“.
- **Lernen aus Dateien (`memory/learn-files.ts`, `main/learn.ts`, `tools/learn_from_file.ts`):**
  - Liest Textdateien (`.md`, `.txt`, `.json`, `.yaml`, … bis `LEARN_MAX_FILE_KB = 2048`), zerlegt sie in Chunks (`LEARN_CHUNK_CHARS = 3500`, max 24 Chunks/Datei) und extrahiert Regeln, Fakten mit Quelle und Referenz-URLs in den `MemoryStore`.
  - `main/learn.ts` führt einen Index `<dataDir>/learned-files.json` (SHA-Hash je Datei, nur Geändertes wird neu gelernt) über eine serielle Warteschlange (`createSerialQueue`) und meldet Fortschritt per `IPC.MEMORY_LEARN_PROGRESS`.

---

## Regel-Hierarchie (`FORGE.md`, `CLAUDE.md`, `AGENTS.md`)

| Ebene | Datei | Modul | Verhalten |
|---|---|---|---|
| 1. Global | `<dataDir>/FORGE.md` | `memory/rules.ts`, `main/rules.ts` | Gilt in jedem Projekt (`globalRulesBlock`, max `RULE_FILE_MAX_CHARS = 6000`). Bearbeitbar in Einstellungen → Agent. |
| 2. Projekt | `<cwd>/FORGE.md` | `memory/project.ts` | Projektgedächtnis (Architektur, Prüfbefehl, Umfang, `## Gelernt (Forge)`). `/init` erzeugt deterministischen Entwurf via `memory/init.ts` (`buildInitDraft`) ohne LLM. |
| 3. Repo-Regeln | `<cwd>/CLAUDE.md`, `AGENTS.md` | `memory/rules.ts` | `repoRuleFiles` / `repoRulesBlock` lädt vorhandene Agent-Regeln des Repos mit in den Lauf-Kontext. |
| 4. Unterordner | `<subdir>/FORGE.md` | `memory/rules.ts` | `subfolderRules` lädt beim ersten Edit in einem Unterordner dessen lokale `FORGE.md` nach (`HARNESS_SUBRULES_PREFIX`, max 4000 Zeichen). |

---

## Wissensquellen & `search_docs` (`src/core/knowledge/`, `src/main/knowledge.ts`)

- **Architektur (steckbare Provider):** `knowledge/provider.ts` registriert Provider; Standard ist `'local'` (`LocalKnowledgeProvider` in `knowledge/local.ts`).
- **Dateisammlung & Chunking (`knowledge/chunk.ts`):**
  - `collectFiles`: durchläuft Ordner rekursiv, ignoriert `IGNORE_DIRS` (`node_modules`, `.git`, `out`, `dist`, `build`, `target`, `__pycache__`, `.venv`), prüft `looksBinary` (NUL-Byte), Grenzen: `MAX_FILES_PER_SOURCE = 20_000`, `MAX_BYTES_PER_SOURCE = 100 MB`.
  - `chunkText`: teilt Text an Zeilengrenzen in Abschnitte von `chunkChars` Zeichen (1-basierte Zeilennummern `startLine..endLine`).
  - `tokenize`: indiziert sowohl volle Bezeichner als auch Teile von `camelCase`/`snake_case`/Ziffern (`vkCreateDevice` → `vkcreatedevice`, `vk`, `create`, `device`). `queryTerms` filtert deutsche & englische Stoppwörter (`QUERY_STOPWORDS`).
- **BM25-Suche (`knowledge/local.ts`):** Speichert Index atomar als `<dataDir>/knowledge/<sourceId>.json` (`LOCAL_INDEX_VERSION`). Kein Modell, kein Internet nötig.
- **Keine Vorabsuche mehr (Welle 85):** `knowledge/index.ts` liefert nur noch die Namensliste der Quellen für den Prompt; gesucht wird, wenn das Modell `search_docs` aufruft oder der Benutzer `#Name` schreibt. `settings.knowledge.autoSearch` wird nicht mehr gelesen.
- **Eingebautes Forge-Handbuch (`tools/handbook.ts`, `docs/llm/*.md`):**
  - `forge-json.md`, `verify.md`, `arbeitsweise.md`, `werkzeuge.md` werden per `?raw` in den Build gebündelt.
  - Abrufbar über `search_docs` mit `source="forge"` (oder als Rückfall bei fehlenden Wissensquellen/Treffern).
- **Harness-Code-Doku (`docs/harness/*.md`):** Kann vom Benutzer in *Gedächtnis → Quellen* als lokale Wissensquelle hinzugefügt werden, damit das LLM per `search_docs` gezielt jede Datei, Schnittstelle und Änderungsregel von Forge nachschlagen kann.

---

## Skills, Projekt-Hooks, Befehls-Freigaben & eigene Stichwörter

- **Skills (`core/skills/store.ts`, `main/skills.ts`, `tools/use_skill.ts`):**
  - Liegen in `<dataDir>/skills/<name>/SKILL.md` (global) und `<cwd>/.forge/skills/<name>/SKILL.md` (Projekt).
  - Frontmatter/Kopf: `name:` + `description:`. Im `runContext` steht nur die kompakte Liste (`skillsPromptBlock`, max `SKILLS_PROMPT_MAX`); Volltext lädt das Modell bei Bedarf per `use_skill` (max `SKILL_MAX_CHARS`).
- **Projekt-Hooks (`core/hooks.ts`, `main/hooks.ts`):**
  - Definiert in `<cwd>/forge.json` unter `"hooks"`: `afterEdit`, `beforeCommand`, `onFinish` (je max `HOOKS_MAX_PER_EVENT = 10`, mit `command`, optional `match`-Glob, `timeoutSec`).
  - **Sicherheit:** Werden NUR ausgeführt, nachdem der Benutzer den SHA-Hash (`hooksHash`) in `HooksPromptCard.tsx` freigegeben hat (gespeichert in `<dataDir>/hook-approvals.json`). `beforeCommand`-Hooks können Befehle sperren (`HARNESS_HOOK_BLOCKED`).
- **Dauerhafte Befehls-Freigaben (`core/permissions.ts`):**
  - „Immer erlauben“-Regeln je Projekt + Befehlsmuster (`settings.agent.commandRules`, max `COMMAND_RULES_MAX = 500`); blockiert Shell-Verkettungen (`hasShellChain`), wenn das Muster nur einen Einzelbefehl freigibt.
- **Eigene Stichwörter (`core/keyword-rules.ts`, `main/keyword-rules.ts`, `tools/keyword_rules.ts`):**
  - Gespeichert in `settings.agent.keywordRules` (max `KEYWORD_RULES_MAX`), Effekte: `none` | `readOnly` | `noVerify` | `noTools` | `thinkHard`. Änderungen im Main senden `IPC.SETTINGS_CHANGED` an die UI.
