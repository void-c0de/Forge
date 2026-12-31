# Agent-Kern (`src/core/agent.ts`), Prompts, Direktiven & Review-Gates

> **Kern-Dateien:** `src/core/agent.ts` (2734 Zeilen, Klasse `ForgeAgent`), `src/core/prompts/*`, `src/core/review/*`, `src/core/effort.ts`, `src/core/ask.ts`, `src/core/title.ts`, `src/core/title-tag.ts`, `src/core/stage-cards.ts`.

---

## Klasse `ForgeAgent` (`src/core/agent.ts`)

`ForgeAgent` implementiert `AgentCore` (`src/core/types.ts`). Wichtige Methoden:
- `run(opts: RunOptions, emit: (e: RunEvent) => void): Promise<ChatMessage[]>` — Haupt-Einstiegspunkt eines Laufs.
- `abort(runId)` — Bricht den laufenden `AbortController` komplett ab.
- `interrupt(runId)` — Unterbricht nur die aktuelle LLM-Antwort (für sofortiges `steerNow`), ohne den gesamten Lauf abzubrechen.
- `prewarm(opts, signal, { draft?, onlyIfCold? })` — Wärmt den KV-Cache vor (nur ohne aktiven Lauf).
- `compress(messages, model, method)` — Manuelle Kontext-Kompression (`drop_tool_outputs` oder `summarize`).
- `setViewStore(store)` — Verbindet persistente komprimierte Verläufe (`src/main/compressed-views.ts`).
- `listModels(model)` / `probeContextWindow(model)` — Server-Abfragen über `openai-client.ts`.

### Ablauf einer `run()`-Schleife (Phasen)

1. **Vorbereitung & Direktiven:**
   - `parseDirectives` (`prompts/directive-patterns.ts`) erkennt seit Welle 85 nur noch, was eine feste Schreibweise hat: „Prüfbefehl: <befehl>“ am Zeilenanfang, `#Quelle`, `github:owner/repo` und die eigenen Stichwörter des Benutzers. Was der Benutzer meint, entscheidet das Modell – Forge deutet keine Wörter (keine Absichten, keine Dateinamen aus dem Fließtext, keine Schätzung der Schwierigkeit). „Weitermachen“ und „Anders versuchen“ kommen als Feld `fortsetzen`, „Weiterbauen“ als Feld `gedaechtnisEintrag` (Anhang „Gedächtnis: <Titel>“).
   - `buildSystemPrompt` (`prompts/system.ts`) erzeugt beim ersten Auftrag den Systemprompt, danach je Chat eingefroren (`PromptStart`, `prompts/prompt-start.ts`; Änderungen nur als `[Harness] Neu: …`) (inkl. Plattform-Hinweis, `TITLE_RULE` falls `modelTitle`, direkter Stil).
   - Dynamischer Lauf-Kontext (`HARNESS_CONTEXT_PREFIX`) wird gesammelt: Arbeitsordner, Prüf-Info, globale & Projekt-`FORGE.md` / `CLAUDE.md` / `AGENTS.md`, Skills-Übersicht, Datei-Anhänge (`userInputWithAttachments`). Einmal je Chat hinter der ersten Nachricht (Schlüssel in `PromptStart.short`: `beginn`, `karte`, `mcp`, `immer`, `regeln`, `titel`): der Überblick über das Gedächtnis (`memory/uebersicht.ts`, rein aus der Liste der Einträge – nie aus den Worten der Nachricht) mit Git-Zeile, die Repo-Karte (`repomap.ts`), die MCP-Übersicht. Es gibt keine Auswahl nach Wortgleichheit, keine Wissens-Vorabsuche und keinen Scout mehr.
   - Falls `fromPlan`: `todosFromPlanNote` wandelt den vorherigen Plan in eine Todo-Liste um.
2. **Runden-Schleife (`round = 0 .. maxToolRounds`):**
   - Jeder Modellaufruf (Runde, Kritiker, Zusammenfassung, Lernen) läuft durch `opts.llmGate`, falls gesetzt (`bg-tasks.ts`: GPU-Slot, Vorrang des Hauptchats, Wiederholung nach Unterbrechung).
   - Prüft Kontextgröße (`tokensOf` / `ContextLimits`); bei Überschreiten der Schwelle automatische Kompression (`dropToolOutputs` → `compactHistory` → ggf. `summarize`, Ziel 45 % der Schwelle, speichert `CompressedView`).
   - Sendet Request über `streamChat` (`llm/openai-client.ts`) mit der eingefrorenen Tool-Liste (ohne Tools nur bei `noTools` eines eigenen Stichworts).
   - Streamt Tokens (`token`-Event), `reasoning_content`, `progress` (`progressEmitter`), Titel-Tag-Schnitt (`TitleTagStream` aus `title-tag.ts`).
   - Bleibt das Modell in einer Antwort bei demselben Text hängen, beendet `gebremst` (`llm/gebremst.ts`) nur diese Anfrage und kürzt auf ein Mal (`review/text-wiederholung.ts`, SPEC 3.17c); der Lauf geht mit einem Hinweis weiter, erst das 3. Mal ohne Fortschritt hält an.
   - Parst Tool-Calls (native OpenAI `tool_calls` oder Text-Fallback `parseToolCallsFromText`).
3. **Fall A – Modell liefert Tool-Calls:**
   - Prüft **Steuer-Nachrichten (`opts.steer`)**: wartende Nutzer-Nachrichten werden als `steerMessage` eingespeist.
   - Prüft **Schleifen-Bremse** (`review/loop-brake.ts`): erkennt wiederholte identische/ähnliche Aufrufe oder unveränderte Wieder-Lesevorgänge (`ReadLedger`).
   - Prüft **Berechtigungen** (`mode`: `auto` / `manual` / `accept_edits` / `plan`, `commandAllowedByRules` in `permissions.ts`, `opts.askPermission` mit `buildEditPreview` Diff-Vorschau).
   - Prüft **Hooks vor Befehl** (`beforeCommand` in `core/hooks.ts`).
   - Führt Tool über `dispatchTool` (`tools/registry.ts`) aus; erstellt vorher Backup (`opts.backup`).
   - Nach Datei-Änderungen (`isFileEditTool`):
     - `ReadLedger.recordEdit` aktualisiert bekannte Zeilenbereiche.
     - `markRepoFileDirty` invalidiert Repo-Karte.
     - `syntaxCheck` (`tools/syntax.ts`) + ggf. LSP-Diagnose (`lsp/manager.ts`) hängen sofort Fehler an.
     - `afterEdit`-Hooks laufen (`core/hooks.ts`).
     - `subfolderRules` (`memory/rules.ts`) lädt ggf. lokale `FORGE.md` im Unterordner.
   - Nach `verify`:
     - Bei Rot: `parseErrorSites` (`verify/errorsites.ts`), `findKnownFix` (`memory/fingerprint.ts`), ggf. `runErrorWebAssist` (`verify/web-assist.ts`), Reflexions-Anforderung (`review/reflection.ts`), Eskalation des Denkaufwands (`prompts/effort.ts`).
     - Bei Rot → Grün: Ereignis `behoben` (Fingerabdruck, Meldung, seitdem geänderte Dateien) – daraus schreibt der Hauptprozess den Arbeitsstand. Gelernt wird nichts mehr von selbst (kein Modellaufruf nach dem Laufende außer der Titel-Nachfrage).
   - Nach `set_tasks` (ohne `todo: true`): Startet **Etappen-Schleife** (`stageNote`, `stage-cards.ts`), führt jede Etappe nacheinander aus (max. 12 Etappen, bis zu 2 Versuche pro Etappe).
4. **Fall B – Modell antwortet ohne Tool-Calls (Abschluss-Prüfung / Quality-Gates):**
   - Eine Antwort ohne Tool-Call beendet den Zug. Angestoßen (`HARNESS_NUDGE`) wird nur bei kaputtem Tool-Call oder wenn die Antwort des Modells Arbeit bloß ankündigt (vorerst behalten, bis am echten Modell gemessen; liest nie die Worte des Benutzers).
   - **Offene Todos:** `openTaskTitles` → einmal als Tatsache genannt (`openTodoNote`); bleibt es dabei, endet der Auftrag als unvollständig mit „Offen: …“. Der Notizblock wird nicht mehr durchsucht.
   - **Kompilier-/Syntaxfehler (`compileRejectNote`):** Offene Syntax-/LSP-Fehler in geänderten Dateien → abgelehnt (bis `SYNTAX_MAX_REJECTIONS = 3`).
   - **Auto-Verify & Gestufte Prüfung (`verify/tiers.ts`):** Wenn Code geändert wurde und `verify` noch nicht grün lief, führt der Harness `verify` (bzw. Stufen) selbst aus. Bei Rot → zurück in die Schleife!
   - **Test-Wächter (`verify/testguard.ts`):** Prüft, ob Tests gelöscht/übersprungen/auskommentiert wurden → einmal als Tatsache genannt (`testGuardNote`); danach gilt die Entscheidung des Modells, die Zeile „Test-Wächter: …“ bleibt sichtbar.
   - **Streuner-Binaries (`tools/stray-binaries.ts`):** Meldet neu entstandene `a.out`/`.exe`/`.o` im Projektordner.
   - **Kritiker-Runde (`review/critic.ts`):** Nach grünem `verify` prüft ein frischer Tool-freier Aufruf den Diff (`CRITIC_OK` vs. `CRITIC_FAIL`, max. `CRITIC_MAX_ROUNDS = 2`).
   - **`onFinish`-Hooks (`core/hooks.ts`)**: Laufen am Ende.
   - Emit `done` mit `RunEndReason` (falls unvollständig: `runEndText` + `## Nicht abgeschlossen`).

---

## Prompts, Direktiven & Stichwörter (`src/core/prompts/`)

| Datei | Aufgabe |
|---|---|
| `prompts/system.ts` | `buildSystemPrompt(opts)`: fester, byte-stabiler Systemprompt (Rolle, Regeln, Plattform, optional `TITLE_RULE`, `directStyle`). **Nichts Lauf-Dynamisches hier einbauen!** |
| `prompts/directive-patterns.ts` | Node-frei (auch im Renderer für die blaue Hervorhebung und `KeywordHelp.tsx`): `RULES` (nur noch „Prüfbefehl“), `RULE_GROUPS`, `parseDirectives(text, custom)`, `directiveSpans`, eigene Stichwörter (`compileCustomRules`). Seit Welle 85 ohne Wortregeln. |
| `prompts/directives.ts` | `directivesNote` (Hinweise der eigenen Stichwörter ans Modell); reicht `parseDirectives`, `directiveSpans`, `RULES` weiter. Der Plauder-Merker `isSmallTalk` liegt in `core/title-plauderei.ts` und dient nur noch dem Titel. |
| `prompts/effort.ts` | `estimateDifficulty` (`leicht`/`mittel`/`schwer`), `effortNote`, `escalateNote` (nach `EFFORT_ESCALATE_RED_STREAK = 2` roten Verifies). |
| `prompts/harness-display.ts` | Node-frei. Filtert interne `[Harness]`-Nachrichten und Anhänge für die UI-Anzeige (`splitUserContent`, `visibleUserText`, `withoutHarness`), während das Modell alles unverändert sieht. |
| `prompts/plan.ts` | `parsePlanSteps`, `planTodos`, `planNote`, `todosFromPlanNote` — überführt Plan-Modus-Antwort in Todo-Liste („Plan umsetzen“). |

## Review-Module (`src/core/review/`) & Begleit-Module

- **`review/loop-brake.ts`:** Erkennt zwei Arten von Schleifen: (1) wiederholte gleiche/ähnliche Fehler oder Edits (`LOOP_HINT_AT`, `LOOP_STOP_AT`, Ähnlichkeit `LOOP_SIMILARITY`), (2) erfolgreiche Wiederholungen derselben Aktion (`LOOP_REPEAT_MIN`). Bremst erst mit Hinweis, stoppt dann mit Karte „Schleife erkannt“ (Weiter / Anders versuchen / Stopp).
- **`review/text-wiederholung.ts`:** Bremse gegen endlose Wiederholung INNERHALB einer Antwort oder eines Denktextes (`WiederholungsWache`, `kuerzeWiederholung`, `verlangtWiederholung`, `wiederholungsHinweis`). Im Zweifel laufen lassen; nach jeder Änderung `node scripts/bremse-gegenprobe.mjs 400` (erwartet 0 Treffer).
- **`review/critic.ts`:** Erzeugt Unified-Diff der Lauf-Änderungen (`buildChangeDiff`, max `CRITIC_DIFF_MAX_CHARS = 12000`), prüft `diffRedFlags` und wertet `KRITIK OK` / `KRITIK: MÄNGEL` aus.
- **`review/reflection.ts`:** Nach rotem `verify` verlangt der Harness vor dem nächsten Edit eine 3-Zeilen-Reflexion (`Hypothese / Beleg / Änderung`, `parseReflection`); erkennt wiederholte gleiche Hypothesen (`sameHypothesis`).
- **`core/effort.ts`:** Auflösen der Denkstufe je Lauf/Chat (das Wort des Modells selbst, `off` = Abschalten; Welle 81: nie übersetzt; Vorrang: Lauf > Chat > Default). `effortMenu` liefert die Punkte fürs Modell-Menü (PC und App): nur, was das Modell laut Modell-Liste bzw. Profil kennt.
- **`core/ask.ts`:** Node-freie Logik für `ask_user` (1–4 Fragen, 2–4 Optionen + automatisches „Sonstiges“, `parseAskQuestions`, `formatAskAnswer`).
- **`core/title.ts`, `title-regeln.ts`, `title-woerter.ts`, `title-tag.ts`:** Chat-Titel in mehreren Anläufen (SPEC „Welle 74 – Titel“): vorläufig aus den eigenen Worten (`autoTitle`), Tag `<titel>` in einer Antwort (`TITLE_RULE`, `TitleTagStream`), sonst versteckte Nachfrage nach dem Lauf (`titleExchange` in `agent.ts`, Anlass `titelAnlass`), einmal schärfen. Güteprüfung `titelBrauchbar`. Wo ein Tag zählt, steht an `TitleTagStream` (Zeilen aus Webseiten/XML bleiben stehen). Neue Muster: erst einen Fall in `test/w74-titel-worte.test.ts` ergänzen, dann die Regel.
- **`core/stage-cards.ts`:** Berechnet Etappen-Karten aus gespeichertem Verlauf (PC & App).
- **`core/delivery.ts`:** Lesebestätigungen (`sent` / `read` / `failed`) an Nutzer-Nachrichten.
