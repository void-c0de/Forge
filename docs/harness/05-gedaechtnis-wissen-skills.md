# Gedächtnis (Memory), Wissensquellen (RAG / search_docs), Skills, Hooks & Freigaben

> **Module:** `src/core/memory/*`, `src/core/knowledge/*`, `src/core/skills/*`, `src/core/hooks.ts`, `src/core/permissions.ts`, `src/core/keyword-rules.ts`, `src/core/tools/handbook.ts`, sowie `src/main/knowledge.ts`, `src/main/skills.ts`, `src/main/learn.ts`, `src/main/rules.ts`, `src/main/hooks.ts`, `src/main/keyword-rules.ts`.

---

## Gedächtnis / Memory-Store (`src/core/memory/`)

- **`memory/store.ts` (`MemoryStore`):**
  - Speichert jeden Wissenspunkt als `<dataDir>/memory/<id>.md` + schnellen Index `<dataDir>/memory/index.json` (atomar geschrieben).
  - `selectForTask(query, project, points)`: wählt relevante Punkte per Wort-/Tag-/Projekt-Scoring (`scorePoint`, max `MAX_MEMORY_PER_TASK` Punkte + `MAX_RULES_PER_TASK` Regeln; Tags in `ALWAYS_ON_TAGS` werden immer bevorzugt) und formatiert sie für den `runContext` (`formatForPrompt`).
  - **Unantastbarkeits-Regel:** Löschen von Chats oder Projekten löscht niemals Wissenspunkte.
- **Automatisches Lernen nach Fix (`memory/learn.ts`, `reflection-learn.ts`, `own-test-learn.ts`, `fingerprint.ts`):**
  - `learn.ts`: Bei `verify rot → Änderung → verify grün` destilliert `learnFromFix` eine wiederverwendbare Regel mit Tag `fehler:<errorKey>`. **Qualitäts-Gate (Welle 57):** `isFormulatedRule` lässt nur sauber deutsch formulierte Regel-Sätze durch (filtert englische Thinking-Marker wie `the/but/actually/wait`, Laufzeitzeilen `exit in …` und Trennlinien heraus).
  - `fingerprint.ts`: `findKnownFix` findet bei erneutem rotem Verify gespeicherte Lösungen per `errorFingerprints` / `coreSimilarity` (`KNOWN_FIX_MIN_SIMILARITY`) und hängt `[Harness] Bekannte Lösung` an.
  - `reflection-learn.ts`: Speichert den „Gewinner-Gedanken“ (die Reflexion, die zu Grün geführt hat) mit Titel = Fehlermeldung.
  - `own-test-learn.ts`: `OwnTestTracker` erkennt, wenn das Modell seinen eigenen Test per `run_command` mindestens `OWN_TEST_MIN_REDS`-mal rot und dann grün laufen ließ, und lernt den deutschen Lösungsgedanken.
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
- **Auto-Vorabsuche (`knowledge/index.ts`):** Wenn `settings.knowledge.autoSearch` aktiv ist, sucht Forge vor Runde 1 automatisch bis zu 3 relevante Abschnitte (`isRelevantAutoHit`, `AUTO_MIN_RELEVANCE`, max `KNOWLEDGE_PROMPT_MAX_TOKENS`) und legt sie in den `runContext`.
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
