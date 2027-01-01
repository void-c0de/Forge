# Forge – Spezifikation (v0.1)

Forge ist ein lokaler Coding-Agent-Harness (Vorbild: Claude Code Desktop, Antigravity, Codex), der ein lokales OpenAI-kompatibles Modell (Standard: llama-swap, Alias `Qwen3.8-27B-lokal`) mit Tool-Calling, Fix-Loop und einer sehr cleanen, dunkelgrauen Oberfläche verbindet.

Diese Datei ist der **Vertrag** zwischen Agent A (Core/Main/Mock/Tests) und Agent B (Renderer/Preload-Typen). Alles unter Abschnitt 3 (Schnittstellen) ist verbindlich. Wer etwas daran ändern muss, ändert zuerst diese Datei und sagt es im Commit.

---

## 0. Harte Regeln (für beide Implementierer)

- Stack: Electron + electron-vite + React + TypeScript. Kein Python, kein Qt. Node 26, npm 12.
- Gerüst steht und baut (`npm run build`, `npm test`, `npm run typecheck`).
- Projektordner: der Ordner dieses Repositorys. **Keine Dateien außerhalb ändern.**
- **Niemals** llama-server/llama-swap oder ein GPU-Modell starten. Tests laufen nur gegen den Mock-Server (Abschnitt 7).
- **Niemals** Chat-Verläufe/Session-Dateien fremder Programme lesen.
- Listener nur auf `127.0.0.1`. Keine Cloud-Aufrufe.
- Bibliotheken/APIs vor Verwendung in `node_modules` bzw. Doku prüfen. Nichts erfinden.
- Nach jeder Änderung selbst `npm run build && npm test && npm run typecheck` ausführen und die Ausgabe lesen. Nie "funktioniert" behaupten ohne gelaufenen Test.
- Wichtige Versionen (bereits installiert): electron 44, electron-vite 5, vite 7 (gepinnt – vite 8 kollidiert mit electron-vite), react 19, vitest 5, marked 18, highlight.js 11, zod 4. `package.json` ist `"type": "module"`; Main-Prozess nutzt `import.meta.dirname`, Preload wird als `index.mjs` ausgegeben.

---

## 1. Produktziel und Benutzerwünsche

### 1.1 Ziel
Ein lokaler Agent, der in einem Projektordner Code liest, ändert, baut und testet – mit einem lokalen 27B-Modell – und dabei **nie "fertig" meldet, solange `verify` nicht grün ist**.

### 1.2 Oberfläche (so wenig wie möglich, nur das Folgende)
Dunkelgrau, sehr clean, keine überladenen Panels. Farben: Hintergrund `#1e1f22`, Seitenleiste `#191a1d`, Flächen `#26272b`, Rahmen `#333438`, Text `#d4d4d8`, Sekundärtext `#8b8d94`, Akzent `#7c9cf5` (dezent, nur für Fokus/Links/aktive Zustände). Schrift: `Segoe UI Variable` → `Segoe UI` → sans-serif; Code: `Cascadia Mono` → `Consolas` → monospace. Keine Webfonts, keine Animationen über 150 ms.

**Layout (drei Zonen):**

1. **Linke Leiste** (252 px, 200–460 ziehbar, Strg B fährt sie ganz ein; unter 820 px Fensterbreite Schublade): Neuer Chat · Suchen ·
   Projekte mit ihren Chats (klappbar, Abzweige eingerückt, Angeheftete oben) · „Ohne Projekt“ · „Neues Projekt“ · unten Gedächtnis und Einstellungen.
   Eine Zeile zum Modell-Server erscheint nur, wenn er aus ist, startet oder einen Fehler meldet. Reihenfolge: `lib/leiste.ts`.
   Rechtsklick/⋯, F2, Entf, Strg-/Umschalt-Klick und Ziehen: `components/SessionItem.tsx`; Verschieben und Löschen immer mit „Rückgängig“ (`state/chatliste.ts`).
2. **Mitte: Chat**
   - Nachrichten: Benutzer rechtsbündig dezent, Assistent linksbündig als gerendertes Markdown (`marked`) mit Code-Highlighting (`highlight.js`, Theme dunkel, eigenes CSS).
   - **Tool-Aufrufe als einklappbare Karten**: Kopfzeile = Icon + Tool-Name + Kurzargument (z. B. `read_file src/main/index.ts:1-80`) + Status (läuft/ok/Fehler, Dauer). Eingeklappt standard. Ausgeklappt: Argumente + gekürzte Ausgabe als Monospace. `verify`-Karten zeigen grün/rot deutlich.
   - **Dateipfade sind anklickbar** (im Text, in Tool-Karten): öffnet eine rechte Vorschau-Leiste (Abschnitt 1.3). `.md` wird gerendert, Code mit Highlighting und Zeilennummern.
   - Streaming-Token werden live angezeigt; „Denken"-Abschnitte (`reasoning_content`) als eingeklappte graue Zeile „Überlegt …".
   - Abschlussmeldung des Agenten (Abschnitt 6) wird als Karte mit grünem Haken dargestellt, wenn `verify` grün war.
3. **Eingabefeld unten** (`components/Composer.tsx`, Teile in `components/eingabe/`; Einzelheiten: „Welle 74 – Eingabefeld“):
   - Darüber bei Bedarf: eine Hinweiszeile, Etappen-Zeile, Karte (Rückfrage, Freigabe …), wartende Nachrichten; im neuen Chat die Projektleiste.
   - Textfeld, darunter „+“ · Modus (`Auto` · `Nachfragen` · `Nur Befehle fragen` · `Plan`) · Modell mit Nachdenken und Prüfen · Senden/Stopp.
   - Statuszeile: `Ø Tok/s ● live` · `Cache` · `Kontext`, je Klick ein kleines Fenster. Rechtsklick auf „Kontext“: zusammenfassen, kürzen, vorab einlesen,
     „Einzelheiten …“ (Fenster „Kontext“).

### 1.3 Seitenfenster rechts (nur bei Bedarf sichtbar)
Ein Fenster (`components/panel/Seitenfenster.tsx`, Strg J) mit den Reitern Vorschau · Änderungen · Analyse · Hintergrund; Terminal, Dateien und Web erst, wenn
man sie öffnet. Ab 1181 px Fensterbreite schiebt es den Chat (der behält mindestens 340 px), darunter liegt es darüber und hat ein ✕. Der Dateibaum
(Strg Umschalt E) steht als Spalte daneben. Inhalte: je eine Datei in `components/panel/` ohne Eigenschaften, erst beim Öffnen geladen.
Alles, was dort etwas aufmacht, ruft `state/layout.ts` (auch über `state/store.ts`): `openPanel(reiter?)`, `togglePanel(reiter)`, `toggleSidePanel()`,
`openFile(pfad[:zeile])` / `closeFile()` (zurück zum Reiter davor), `toggleTree(an?)`, `revealInTree(pfad)` (Zustand `treeReveal`), `openMemory(id?)`,
`openProjectDialog(projekt?, danach?)`, `leaveViews()` (zurück zum Chat). Breiten rechnet `lib/resize.ts` (`panelMass`, `leisteMax`).
Reiterzeile (`panel/reiterzeile.ts`): Der gewählte Reiter steht immer frei im Bild, auch wenn das Fenster schmaler oder die Schrift größer wird (`rolleZu`);
fehlt zum Anfang oder Ende nur noch ein Stück Rand, rollt sie ganz dorthin. Wo Reiter verdeckt sind, läuft die Zeile weich aus
(`data-links`, `data-rechts`); das meldet der Browser (`IntersectionObserver` auf den ersten und letzten Reiter), beim Rollen rechnet Forge nicht mit.

### 1.4 Modi (Berechtigungen)
| Modus | Verhalten |
|---|---|
| `auto` | Alle Tools laufen ohne Rückfrage. (Standard) |
| `manual` | Jedes schreibende/ausführende Tool (`write_file`, `edit_file`, `run_command`) fragt vorher per Dialog im Chat („Erlauben / Ablehnen / Immer für diesen Run"). Lesende Tools und `verify` laufen frei. |
| `accept_edits` | `write_file`/`edit_file` frei, `run_command` fragt. |
| `plan` | Nur lesende Tools; der Agent liefert einen Plan als Markdown und endet. |

### 1.5 Einstellungen (ein Dialog, zwei Spalten)
Modell: Basis-URL, API-Key, Modellname, Kontextfenster (0 = von `/props` lesen), Temperatur, max. Tokens pro Antwort. Agent: Kompressionsschwelle (%), max. Tool-Runden pro Run, `run_command`-Timeout (s), max. Ausgabezeilen. Oberfläche: Seitenleiste einklappen, Schriftgröße. Verbindungstest-Button (`GET /v1/models`).
Qualität (Welle 12, eigener Tab „Qualität“, jeder Schalter mit Hilfetext, Standard an): Kritiker-Runde, Test-Wächter, Fehler erst reproduzieren, Denkaufwand nach Schwierigkeit, Reflexion nach roter Prüfung, Notizblock, gestufte Prüfung, Repo-Karte + Symbolsuche, bekannte Lösungen, git-Checkpoints (3.12–3.15).

---

## 2. Architektur

```
src/
  core/          Agent-Kern. REINES TypeScript, KEIN electron-Import. Testbar mit vitest. Später als CLI nutzbar.
    types.ts     Alle Interfaces aus Abschnitt 3 (einzige Quelle der Wahrheit, wird 1:1 aus dieser Spec übernommen)
    agent.ts     AgentRun: Schleife Modell -> Tool-Calls -> Tool-Ergebnisse -> Modell ...
    llm/
      openai-client.ts   Streaming-Client fuer /v1/chat/completions (fetch, SSE)
      toolcall-parser.ts Text-Fallback-Parser fuer <tool_call><function=...> Bloecke
    tools/
      registry.ts        Tool-Definitionen (JSON-Schema) + Dispatcher
      read_file.ts list_files.ts grep.ts write_file.ts edit_file.ts run_command.ts verify.ts
      output.ts          Kuerzen/Filtern von Ausgaben
    context/
      tokens.ts          Token-Schaetzung
      compressor.ts      Kompression (Tool-Ausgaben entfernen, Zusammenfassung)
    verify/
      detect.ts          Auto-Erkennung des Pruefbefehls (forge.json, package.json, pytest, cmake, cargo, Makefile)
    prompts/
      system.ts          Systemprompt (Abschnitt 6)
  main/          Electron-Hauptprozess
    index.ts     Fenster, App-Lifecycle
    ipc.ts       Alle IPC-Handler (Kanalnamen aus Abschnitt 3.7)
    settings.ts  Laden/Speichern %APPDATA%\Forge\settings.json (zod-validiert)
    sessions.ts  Sitzungs-Persistenz %APPDATA%\Forge\sessions\<id>.json + angehaengte Zeilen <id>.jsonl (siehe „Welle 74 – Leicht“)
    runs.ts      Run-Manager: startet AgentRun aus core, leitet Events per IPC, Abbruch
    fs-bridge.ts Dateiinhalt fuer Vorschau-Leiste (nur innerhalb cwd oder explizit geoeffneter Pfade)
  preload/
    index.ts     contextBridge.exposeInMainWorld('forge', ...)   (Agent A verdrahtet)
    api.ts       TypeScript-Typ `ForgeApi` fuer window.forge   (Agent B definiert, Agent A implementiert dagegen)
  renderer/
    index.html
    src/main.tsx, App.tsx, components/..., state/..., styles/...
test/
  mock-openai-server.mjs  Mock-Server (Abschnitt 7), Node http, 127.0.0.1
  *.test.ts               vitest
```

**Datenfluss:** Renderer → `window.forge.*` (preload) → IPC → `main/ipc.ts` → `core` (AgentRun). Events vom Core gehen über `main/runs.ts` → `webContents.send(IPC.RUN_EVENT, event)` → Renderer.

**Persistenz:** `%APPDATA%\Forge\settings.json`, `%APPDATA%\Forge\sessions\<sessionId>.json`, `%APPDATA%\Forge\projects.json` (zuletzt benutzte Ordner). Pro Projekt optional `<cwd>\forge.json` (Abschnitt 3.5).

**Projekt löschen (Welle 18c, IPC `project:delete`):** Die Seitenleiste leitet Projekte aus `projects.json` und aus den Chats ab. Löschen nimmt den Ordner (jede Schreibweise) aus `projects.json` und löscht die Chats des Projekts (`chats: 'delete'`) bzw. verschiebt sie nach „Ohne Projekt“ (`'move'`: `noFolder`, Arbeitsordner `workspace/<Anlagetag>`, Verlauf und `updatedAt` bleiben) – dauerhaft, für alle Fenster und die App (`sessions:changed`). Läuft in einem der Chats ein Auftrag, ändert sich nichts. Der Projektordner auf der Platte bleibt.
**Feste Regel:** Gelerntes Wissen (`memory/`, Lernpunkte, Wissensquellen `knowledge/`, `learned-files.json`, globale und Projekt-`FORGE.md`, Skills) ist nie projekt- oder chatabhängig: Chat löschen, Projekt löschen und Archivieren löschen nie Wissen, höchstens Verknüpfungen (z. B. `MemoryPoint.project`).

**GPU-Schutz:** Immer nur **ein** aktiver Modell-Request gleichzeitig (Core-Queue in `main/runs.ts`). Mehrere Runs sind möglich, werden aber seriell abgearbeitet; weitere stehen als „wartet" in Hintergrundaufgaben.

---

## 3. Schnittstellen (VERTRAG – in `src/core/types.ts` 1:1 übernehmen)

### 3.1 Nachrichten und Modell

```ts
export type Role = 'system' | 'user' | 'assistant' | 'tool'

export interface ToolCall {
  id: string                 // vom Server oder generiert: "call_<n>"
  name: string
  arguments: Record<string, unknown>   // bereits geparst (JSON oder Text-Fallback)
}

export interface ChatMessage {
  role: Role
  content: string
  reasoning?: string          // reasoning_content des Modells (nicht zurueckschicken, nur anzeigen)
  toolCalls?: ToolCall[]      // nur role === 'assistant'
  toolCallId?: string         // nur role === 'tool'
  toolName?: string           // nur role === 'tool'
  tokens?: number             // geschaetzt oder aus usage
  createdAt: number           // Date.now()
  images?: ChatImage[]        // Welle 31: nur role 'user' - Bilder (Datei unter <data>/attachments, nie base64 in der Session)
  imagesDropped?: boolean     // Welle 31: bei Kompression durch Platzhalter ersetzt (images bleibt nur fuer die Anzeige)
}

export interface ChatImage {  // Welle 31
  name: string                // Anzeigename
  file: string                // "<sha256>.<png|jpg|gif|webp>" unter <data>/attachments
  mime: string
  w?: number; h?: number      // Groesse nach dem Verkleinern (hoechstens 1568 px Kante)
  tokens: number              // Schaetzung: ceil(w/28)*ceil(h/28), ohne Groesse 1024
}

export interface ModelConfig {
  baseUrl: string             // "http://127.0.0.1:8080"  (ohne /v1)
  apiKey: string              // "local"
  model: string               // "Qwen3.8-27B-lokal"
  contextWindow: number       // 0 = vom Server lesen (Welle 13b: zuerst GET /upstream/<modell>/props, dann /props; Rueckfall Welle 16: zuletzt gemessen, sonst 77824)
  temperature?: number        // Welle 13b: nur gesendet, wenn gesetzt (fehlt = Sampling-Vorgabe des Servers; Lernaufrufe setzen 0, seit Welle 78 nur bei Qwen)
  maxTokens: number           // Welle 13b: Standard 32768 (Denken bis 16k + Antwort)
  reasoningBudget?: number    // Welle 13b: Standard 0 = nicht senden (Server gibt 16384 vor)
  family?: 'auto' | 'qwen3' | 'qwen4'   // Welle 31: Einstellung Modellfamilie (Standard auto = aus ID/Architektur erkennen)
  wireFamily?: 'qwen4' | 'default'      // Welle 31: nur Laufzeit, beim Laufstart aufgeloest (nie gespeichert)
  effortSwitchOk?: boolean              // Welle 31: nur Laufzeit; Template-Selbsttest effortEarly === false -> Qwen 4 darf je Runde "none" senden
  vorn?: ModellVorn                     // Welle 78: nur Laufzeit, nicht bei Qwen; was in diesem Chat vorne im Prompt steht ({ stufe, aus?, an? })
}

export interface UsageStats {
  promptTokens: number
  completionTokens: number
  durationMs: number
  tokensPerSecond: number
}
```

### 3.2 Core-API

```ts
export type Mode = 'auto' | 'manual' | 'accept_edits' | 'plan'

export interface RunOptions {
  runId: string
  sessionId: string
  cwd: string                 // Projektordner, Wurzel fuer alle Tools
  mode: Mode
  model: ModelConfig
  messages: ChatMessage[]     // bisheriger Verlauf (ohne Systemprompt)
  userInput: string
  maxToolRounds: number       // Standard 80 (Welle 13c: Modellrunden)
  commandTimeoutSec: number   // Standard 120
  maxOutputLines: number      // Standard 120
  compressThresholdPct?: number // Welle 13b: nur ausdrueckliche Ueberschreibung (%); fehlt = automatisch n_ctx − 20000 (contextLimits)
  verifyCommand?: string      // ueberschreibt Auto-Erkennung
  // Berechtigungsentscheidung fuer manual/accept_edits. Gibt true (erlauben) zurueck.
  askPermission?: (call: ToolCall) => Promise<boolean>
}

export type RunEvent =
  | { type: 'token'; runId: string; text: string; channel: 'content' | 'reasoning' }
  | { type: 'model_title'; runId: string; title: string } // nur Agent → Hauptprozess: Titel aus <titel>…</titel> (siehe „Welle 74 – Titel“)
  | { type: 'title_exchange'; runId: string; sessionId?: string; messages: ChatMessage[]; title: string; failed?: boolean } // Welle 74: versteckte Titel-Nachfrage
  | { type: 'message'; runId: string; message: ChatMessage }   // fertige Nachricht (assistant/tool) fuer den Verlauf
  | { type: 'tool_call'; runId: string; call: ToolCall }
  | { type: 'tool_result'; runId: string; callId: string; name: string; ok: boolean; output: string; durationMs: number }
  | { type: 'tool_output'; runId: string; callId: string; text: string } // Welle 74: Live-Ausgabe eines laufenden Befehls (gebuendelt)
  | { type: 'memory_applied'; runId: string; points: MemoryPoint[]; tokens?: number } // Welle 74: Zeile „Erinnert“
  | { type: 'verify_result'; runId: string; ok: boolean; command: string; output: string; durationMs: number; attempt: number }
  | { type: 'context_stats'; runId: string; stats: ContextStats }
  | { type: 'permission_request'; runId: string; call: ToolCall }
  | { type: 'compressed'; runId: string; removedTokens: number; method: 'drop_tool_outputs' | 'summarize' }
  | { type: 'done'; runId: string; status: 'success' | 'incomplete' | 'aborted'; finalMessage: string; verifyGreen: boolean }
  | { type: 'error'; runId: string; message: string; detail?: string; fatal: boolean; canContinue?: boolean } // Welle 13b: canContinue = „Weitermachen“ anbieten; message sagt es in Worten (core/llm/fehlertext.ts), detail = Rohtext des Modell-Servers, nur unter „Einzelheiten“
  // Welle 13b: Wartezeile - Modell laedt (/running), Einlese-Fortschritt (return_progress), Neuversuch
  | { type: 'wait_progress'; runId: string; phase: 'model_loading' | 'prompt' | 'retry'; processed?: number; total?: number; cache?: number; attempt?: number; maxAttempts?: number; detail?: string }

export interface ContextStats {
  contextWindow: number
  usedTokens: number          // Welle 13b: usage.prompt_tokens der letzten Antwort + Schaetzung der neuen Nachrichten (sonst Schaetzung inkl. Tools)
  usedPct: number             // 0-100
  lastPromptTokens: number
  lastCompletionTokens: number
  tokensPerSecond: number
  lastResponseMs: number
  compressThresholdPct: number // Anzeige: Kompressionsgrenze in % des Fensters
  compressAtTokens?: number; warnAtTokens?: number; newChatAtTokens?: number // Welle 13b: Schwellen aus n_ctx
  // KV-Cache-Diagnose (5.1), alle optional
  cacheTokens?: number; promptEvalTokens?: number; promptEvalMs?: number; cacheHitPct?: number
  lastCacheMissReason?: string; cacheTip?: string; cacheHistory?: CacheRound[]; pendingCache?: CachePrediction
}

export interface AgentCore {
  startRun(opts: RunOptions, onEvent: (e: RunEvent) => void): Promise<void>  // loest sich auf, wenn 'done' oder fataler 'error' gesendet wurde
  abort(runId: string): void
  compress(messages: ChatMessage[], model: ModelConfig, method: 'drop_tool_outputs' | 'summarize'): Promise<ChatMessage[]>
  listModels(model: ModelConfig): Promise<string[]>
  probeContextWindow(model: ModelConfig): Promise<number>   // GET /upstream/<modell>/props, dann /props, Fallback: model.contextWindow, Fallback 77824
}
```

**Verhalten von `startRun` (verbindlich):**
1. Systemprompt (Abschnitt 6) + `messages` + neue User-Nachricht bauen. Verify-Befehl ermitteln (`verifyCommand` → `forge.json` → Auto-Erkennung).
2. Schleife (max. `maxToolRounds`): Streaming-Request mit `tools` → Tokens als `token`-Events → fertige Assistant-Nachricht als `message`. Tool-Calls aus `message.tool_calls` **oder** per Text-Fallback (Abschnitt 4.2) extrahieren.
3. Für jeden Tool-Call: ggf. `askPermission` (Modus) → `tool_call` → ausführen → `tool_result` → `tool`-Nachricht anhängen.
4. **Nach jedem `write_file`/`edit_file`** merkt sich die Schleife „geändert seit letztem verify". Antwortet das Modell **ohne Tool-Call** (Abschlussversuch) und ist (a) etwas geändert und `verify` nicht danach grün gelaufen oder (b) `verify` noch nie gelaufen obwohl Dateien geändert wurden, dann wird die Antwort **nicht** als `done` akzeptiert: Der Harness hängt eine User-Nachricht an: `"[Harness] Abschluss nicht akzeptiert: verify ist nicht grün (Stand: <letztes Ergebnis>). Führe das Tool verify aus und behebe Fehler, bevor du abschließt."` und setzt die Schleife fort. Max. 3 solche Zurückweisungen, danach `done` mit `status: 'incomplete'`.
5. Im Modus `plan`: keine schreibenden Tools angeboten; erste Antwort ohne Tool-Call → `done` (`verifyGreen` irrelevant, `status: 'success'`).
6. Wenn keine Datei geändert wurde (reine Frage): Antwort ohne Tool-Call → `done`, `status: 'success'`, `verifyGreen: false` erlaubt.
7. **Gleiche-Fehler-Erkennung:** Verify-Ausgabe wird normalisiert (Zeiten/Pfade entfernt) und gehasht. Dreimal derselbe Hash → Harness hängt an: `"[Harness] Derselbe Fehler zum 3. Mal. Wechsle den Ansatz: Ursache zuerst mit Debug-Ausgabe/Lesen belegen, dann anders beheben."`
8. Nach jeder Modellantwort `context_stats` senden; liegt `usedTokens >= compressAt` (Welle 13b: `n_ctx − 20000`, bzw. `compressThresholdPct` als Überschreibung), vor dem nächsten Request komprimieren (Abschnitt 5) und `compressed` senden.
9. `abort(runId)` setzt ein Flag, bricht den laufenden fetch per `AbortController` ab und killt laufende Kindprozesse (`run_command`/`verify`). Danach `done` mit `status: 'aborted'`.

### 3.3 Tool-Definitionen (JSON-Schema, an das Modell gesendet)

Alle Pfade **relativ zu `cwd`**; absolute Pfade nur, wenn sie innerhalb `cwd` liegen (sonst Fehler `"Pfad außerhalb des Projekts"`). `..`-Ausbrüche ablehnen.

```ts
export interface ToolResult { ok: boolean; output: string }   // output ist bereits gekuerzt (Abschnitt 3.4)

export interface ToolContext {
  cwd: string
  commandTimeoutSec: number
  maxOutputLines: number
  verifyCommand: string | null
  signal: AbortSignal
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: object          // JSON-Schema
  kind: 'read' | 'write' | 'exec'
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>
}
```

| Tool | kind | Parameter | Ausgabe |
|---|---|---|---|
| `read_file` | read | `path: string`, `start_line?: number` (1-basiert, Standard 1), `end_line?: number` (Standard start+119, max 300 Zeilen bzw. 11 000 Zeichen pro Aufruf; ohne Bereich kleine Dateien ganz) | Zeilen als `NNN|<inhalt>` mit Zeilennummer; Kopfzeile `path (Zeilen a-b von N)`. Hinweis am Ende, wenn mehr Zeilen folgen. Welle 27: Zeilen, die unverändert noch ungekürzt im Verlauf stehen, kommen nur als Verweis „Zeilen a-b unverändert seit Schritt N (siehe dort)“; ab 4 Lesungen derselben Datei Hinweis, ab 8 bei Bereichen über 40 Zeilen nur Umriss + geänderte Zeilen. |
| `list_files` | read | `path?: string` (Standard `.`), `depth?: number` (Standard 2, max 4), `glob?: string` | Baum relativ zu cwd; ignoriert `node_modules`, `.git`, `out`, `dist`, `target`, `__pycache__`, `.venv`. Max `maxOutputLines` Einträge. |
| `grep` | read | `pattern: string` (RegEx), `path?: string`, `glob?: string`, `max_results?: number` (Standard 50), `context?: number` (Kontextzeilen wie `grep -C`, Standard 0, max 5) | `pfad:zeile: text` – jede Zeile auf 200 Zeichen gekürzt; Kontextzeilen `pfad-zeile- text`, Gruppen durch `--` getrennt; Ausgabe höchstens 6000 Zeichen. |
| `write_file` | write | `path: string`, `content: string` | Erstellt Ordner, schreibt UTF-8. Antwort `geschrieben: path (N Zeilen)`. Setzt „geändert"-Flag. |
| `edit_file` | write | `path: string`, `start_line: number`, `end_line: number`, `expected_hash: string`, `new_content: string` | Ersetzt Zeilen `start..end` (1-basiert, inklusiv) durch `new_content`. `expected_hash` = erste 8 Hex-Zeichen von SHA-256 über die zu ersetzenden Zeilen (mit `\n` verbunden, ohne CR, ohne abschließenden `\n`). Stimmt der Hash nicht → `ok:false`, Ausgabe enthält die aktuellen Zeilen mit Nummern und den korrekten Hash. **`read_file` liefert diesen Hash pro Bereich mit** (siehe unten). Leeres `new_content` löscht die Zeilen. `end_line = start_line - 1` fügt vor `start_line` ein. Welle 27: Erfolgsausgabe zeigt die neuen Zeilen ±3 im `NNN|`-Format mit `hash(a-b)` und „Zeilen ab X (vorher ab Y) um ±k verschoben“ – kein erneutes Lesen nötig. |
| `run_command` | exec | `command: string`, `timeout_sec?: number` (max `commandTimeoutSec`), `cwd?: string` | Startet über `cmd.exe /d /s /c` (Windows) bzw. `bash -lc` (Linux/macOS; ohne bash `/bin/sh -c`) in eigener Prozessgruppe (Timeout/Abbruch beendet die ganze Gruppe, auch wenn die Shell schon fertig ist und nur noch Hintergrundprozesse wie `server &` die Ausgabe offen halten); stdout+stderr zusammengeführt, gekürzt (3.4), Kopfzeile `exit <code> in <ms>` oder `TIMEOUT nach Ns`. Welle 33: Über der Kürzungsgrenze (auch bei `verify`) liegt die volle Ausgabe in `.forge/tmp/befehl-<id>.log` (eigene `.gitignore` mit `*`, höchstens 20 Dateien); im Text steht dann `[Volle Ausgabe (N Zeilen): <pfad> – … read_file … start_line/end_line …]`. Die ungekürzte Fassung geht nur als `tool_result.full` an die Oberfläche (nicht an die App, nie ans Modell). Einstellung `agent.outputToFile` (Standard an). **Welle 87:** (a) Läuft `run_command` im Auftrag am Zeitlimit noch, wird er nicht beendet, sondern zieht in die Hintergrund-Liste um (`BackgroundRegistry.uebernimm(…, 'limit')`, `BackgroundInfo.uebernommen`): Ergebnis `ok:true`, fester Satz „Zeitlimit von Ns erreicht – der Befehl läuft als bgN im Hintergrund weiter …“ + bisherige Ausgabe, `extra.background`. Das Ergebnis kommt genau einmal: über `read_output` oder als angehängter Hinweis „[Harness] Im Hintergrund fertig: …“. Er zählt wie vom Modell gestartet: höchstens 4 Prozesse (Liste voll → `TIMEOUT` mit Beenden wie bisher), höchstens 30 Minuten (`BACKGROUND_LIMIT_MAX_MIN`, danach beendet + Hinweis), endet mit dem Auftrag (kein Warten am Abschluss, kein späterer Hinweis), außer er hat eine lokale Adresse genannt (Entwicklungsserver). **Ein Stopp des Benutzers beendet ihn immer** (`runEnded(gestoppt)`), auch mit Adresse. `verify`, Hooks und alle anderen Aufrufer von `runShell` ziehen nicht um. (b) Von sehr langer Ausgabe bleiben 1 MB Anfang und 3 MB Ende (vorher die ersten 4 MB), dazwischen `[… N Bytes Ausgabe ausgelassen …]`. (c) Alle `runShell`-Aufrufer: Ist die Shell fertig (`exit`) und bleibt die Ausgabe 150 ms still (`STILLE_NACH_ENDE_MS`), obwohl ein von ihr gestarteter Prozess die Leitungen offen hält (`dienst &`), endet der Schritt mit dem Exit-Code der Shell. Der fremde Prozess wird vom Schritt nicht beendet, sondern steht als `bgN` in der Hintergrund-Liste (`uebernommen: 'rest'`, endet wie vom Modell gestartet mit dem Auftrag bzw. beim Stopp); ein fester Satz ganz hinten nennt das (`restSatz`). Ohne Liste (kein Auftrag) oder bei voller Liste wird er beendet (Linux/macOS: Prozessgruppe) und der Satz sagt es; unter Windows lässt sich ein solcher Rest nicht mehr beenden, wenn `cmd.exe` schon fertig ist – der Satz sagt dann „läuft noch“. Die Leitungen werden geleert, nicht geschlossen (kein Schreibfehler beim fremden Prozess). Vor dem Abgeben wartet der Schritt eine Leserunde ab (`stilleVorbei`): Lag das Ende der Ausgabe schon bereit, weil Forge selbst kurz stockte, oder sind beide Leitungen zu Ende, endet der Befehl regulär mit der ganzen Ausgabe. Wird ein Rest aus der Liste beendet (`stop_process`, Auftragsende, Stopp), schließt Forge zusätzlich seine Leitungen: Der Eintrag endet und gibt seinen Platz frei, auch wenn sich der Prozess nicht beenden lässt (eigene Sitzung, Windows). (d) `read_output`/`run_background` warten nicht weiter, sobald eine Nachricht des Benutzers anliegt (`ToolContext.nachrichtWartet`, Nachsehen alle 250 ms nur während des Wartens); hinten steht „Warten beendet: Eine Nachricht des Benutzers wartet.“ Werkzeugbeschreibungen unverändert. |
| `verify` | exec | `target?` (Welle 12a) | Führt den Prüfbefehl des Projekts aus (3.5). Ausgabe wie `run_command`, zusätzlich erste Zeile `VERIFY GRÜN` oder `VERIFY ROT (exit N)`. Löst `verify_result`-Event aus und setzt „verify grün seit letzter Änderung". **Mit `target`** (Welle 12a): führt nur diesen Befehl als gezielten Nachweis aus, erste Zeile `VERIFY ZIEL GRÜN: <befehl>` / `VERIFY ZIEL ROT (exit N): <befehl>`; zählt **nicht** als volles verify (kein `verify_result`, kein Abschluss), fragt in manual/accept_edits nach wie `run_command`. |
| `notes` | read | `action: 'append'\|'set'\|'read'`, `text?: string` (Welle 12b) | Notizblock des Modells für diesen Lauf (`ctx.notes`, max. `NOTES_MAX_CHARS` = 4000 Zeichen; zu lang → `ok:false`, mit `set` zusammenfassen). Nur in der Tool-Liste bei `RunOptions.notes` (Einstellung je Sitzung fest → Liste byte-stabil). Ändert keine Projektdateien, keine Rückfrage, nichts auf der Platte. Siehe 3.13. |
| `multi_edit` | write | `path: string`, `edits: {start_line, end_line, new_content, expected_hash?}[]` (höchstens 30) (Welle 33) | Mehrere Änderungen in EINER Datei, atomar (ungültiger Bereich, Überlappung, Hash-Konflikt → nichts geschrieben). Alle Nummern beziehen sich auf den Stand vor dem Aufruf; je Änderung dieselben Regeln wie `edit_file` (Lese-Pflicht über den Lesespeicher, sonst `expected_hash` je Änderung). Ausgabe: neue Positionen je Änderung + Ausschnitt ±3 mit `hash(a-b)` je Block; Lese-Buch, Sicherung, Diff-Vorschau (ein Bereich, Blöcke wählbar; Teilannahme = eine Änderung über den Bereich), afterEdit-Hooks und Syntaxprüfung wie `edit_file`. Steht hinten in der Tool-Liste. |
| `find_symbol` | read | `name: string`, `usages?: boolean` (Standard true), `max_results?: number` (Standard 30) (Welle 12c) | Definition(en) aus der Repo-Karte (`Datei:Zeile: Signatur  [art]`, auch `Klasse.methode`/`Klasse::methode`, sonst ohne Groß/Klein, sonst „Ähnliche Namen“) und Verwendungen (Wortsuche nur in Dateien, die den Namen enthalten; Definitionszeilen ausgenommen). Nur in der Tool-Liste bei `RunOptions.repoMap` (je Sitzung fest → byte-stabil). Zählt zu `READ_TOOLS`. Siehe 3.14. Welle 33: optional `path` + `line` (Fundstelle) → Definition und Verwendungen über den Sprachserver (`ctx.lsp`); ohne Fundstelle die Verwendungen der ersten Definition per LSP (nur echte Bezüge). Kein Server/keine Antwort → wie bisher (Repo-Karte + Wortsuche). |

**`read_file`-Hash-Hilfe:** Hinter der Kopfzeile folgt `hash(a-b)=xxxxxxxx` für den gelesenen Bereich. Das Modell liest also, kopiert den Hash in `edit_file`. Bei Teilbereichen muss es den Bereich exakt so lesen, wie es ihn ersetzen will (die Spec ermutigt im Systemprompt: „Lies genau die Zeilen, die du ersetzen willst, und übernimm den Hash").

**Antwort nach einer Ablehnung (Welle 87, `tools/edit_file.ts`, `tools/multi_edit.ts`, `tools/registry.ts`):** Angenommen wird nichts Neues, nur der Text der Ablehnung ist genauer. (a) „old_text nicht in der Datei gefunden“: der Ausschnitt zeigt die Stelle, für die die meisten Zeilen von old_text stimmen (`ankerPerAbstimmung`: jede Zeile, die ohne Einrückung in der Datei steht, stimmt für ihre Startzeile; Gleichstand = die erste; keine Stimme = wie bisher die erste Zeile, die den Text enthält; Zeilen, die öfter als 1000-mal in der Datei stehen, stimmen nicht mit), höchstens 12 Zeilen (`ANKER_MAX_ZEILEN`). (b) Steht `new_content` schon als Block in der Datei und fehlt alles, was nur in old_text steht, hängt der feste Satz „new_content steht schon in der Datei (Zeilen a-b). Sieh nach, ob die Änderung schon drin ist.“ an, der Ausschnitt zeigt diese Stelle (nicht bei Allerweltszeilen unter 8 Zeichen). (c) `multi_edit` prüft alle Einträge und nennt alle Fehler in einer Antwort (je Zeile einer; die ersten 3 old_text-Fehler mit Ausschnitt; ungültige Bereiche und Überlappungen ebenfalls alle); ein einzelner Fehler lautet wie bisher. (d) Unbekannter Werkzeugname: „Unbekanntes Tool: X. Erlaubte Namen: …“ (`unbekanntesTool`, alle Namen aus `ALL_TOOLS`). Werkzeugbeschreibungen unverändert.

**Verschobene Zeilen (Welle 89, `tools/edit_file.ts` `verorte`, `context/read-ledger.ts`):** `expected_hash` sagt, welche Zeilen gemeint sind – es wird nie geraten. Das Lese-Buch führt je Lauf eine kleine Tabelle „gezeigte Prüfsumme → Datei, von, bis“ (jede Zeile `hash(a-b)=…` aus `read_file`, dem Ausschnitt nach einer Änderung und aus Ablehnungen; höchstens 100 je Datei, dazu ein 32-Bit-Fingerabdruck je gezeigter Zeile) und die lückenlose Reihe der eigenen Änderungen. Regeln für `edit_file` und jede Änderung in `multi_edit` (die Diff-Vorschau zeigt dieselbe Stelle): (1) Prüfsumme gehört zu einer Anzeige, in der `start..end` liegt, und seither hat nur Forge geändert: die Nummern gelten als die der Anzeige; das Buch weiß, wohin diese Zeilen gewandert sind (auch bei gleichen Zeilen wie `}` oder leeren) → dort ändern, Hinweis „Bereich anhand expected_hash automatisch um ±N … korrigiert“. Verschiebungen aus der LAUFENDEN Antwort kennt das Modell noch nicht (mehrere Aufrufe in einer Antwort): sie werden immer eingerechnet. Kann das Modell eine gemeldete Verschiebung aus einer früheren Antwort selbst eingerechnet haben (die Nummern liegen auch im heutigen Stand in der Anzeige), gibt es zwei mögliche Stellen → Ablehnung „Edit abgelehnt in …“ mit beiden Stellen samt Prüfsumme, außer beide ergäben dieselbe Datei. (2) Ein Befehl oder Hook hat die Datei verändert: die gezeigten Zeilen werden am Inhalt gesucht (bei mehreren Treffern entscheiden die Nachbarzeilen der Anzeige); steht er nur noch an genau einer anderen Stelle → verlegen bzw. zwei mögliche Stellen ablehnen; steht er nirgends mehr → einmal mit aktuellem Ausschnitt ablehnen, danach (ab der nächsten Antwort) gilt diese Prüfsumme wie eine unbekannte. (3) Keine Anzeige bekannt: Bereich passt / genau ein Treffer in ±5 Zeilen (wie Welle 38) / genau ein Treffer in der ganzen Datei → verlegen; mehrere Treffer anderswo → Ablehnung statt „trotzdem bearbeitet“. (4) Sonst wie bisher (Lesespeicher entscheidet). Ohne `expected_hash` ändert sich nichts. `multi_edit` nennt verlegte Bereiche und unpassende Prüfsummen jetzt in der ersten Zeile („Änderung N: …“). Belegt mit einer festen Zufallsreihe (`test/w89-gegenprobe-zeilen.test.ts`). Gegenprobe (`test/w89-gegenprobe-zeilen-grenzen.test.ts`): „laufende Antwort“ ist die fortlaufende Nummer der Modell-Antwort im ganzen Lauf (`ReadLedger.current.antwort`, vom Agenten gesetzt) – nicht die Rundennummer, die je Etappe wieder bei 1 beginnt, während der Verlauf stehen bleibt; die Erlaubnis-Karte rechnet mit derselben Nummer wie das Werkzeug (auch beim zweiten Aufruf einer Antwort und bei Nummern, die es heute nicht mehr gibt); das Eingrenzen über Nachbarzeilen endet nach `SUCH_BUDGET` Vergleichen (viele gleiche Zeilen bleiben dann mehrdeutig). **Zwei mögliche Stellen (Welle 89, `tools/zwei-stellen.ts` `waehleStelle`, `test/w89-zeilen-ablauf.test.ts`):** Häufigster Ablauf: Datei lesen, in Antwort 1 oben ändern, in Antwort 2 weiter unten ändern, mit der Prüfsumme der ganzen Anzeige von damals – bisher jedes Mal eine Nachfrage. Jetzt in dieser Reihenfolge: (a) Das Ergebnis einer Änderung, die Zeilen verschiebt, nennt nach „Zeilen ab … verschoben.“ zwei Zeilen „Für die neuen Nummern gilt:“ / `hash(a-b)=…` – die größte noch gültige Anzeige, in der verschobene Zeilen liegen, in den Nummern von jetzt (`ReadLedger.frischNach`; nur wenn diese Prüfsumme noch nicht in der Tabelle steht); `multi_edit` ebenso vor seinem Ausschnitt. Mit ihr und den neuen Nummern entsteht der Fall nicht. (b) Sonst entscheidet `new_content`: Stimmen zur Form (Klammer-Bilanz des ersetzten Bereichs gleich der von `new_content`, Einrückung) und zum Inhalt (wörtlich übernommene Zeilen, leicht veränderte Zeilen ab Wortnähe 0,6, stehen gebliebener Rand). Als Beleg zählt nur eine Zeile, die etwas sagt und in der Datei genau einmal steht. Entschieden wird nur ohne Gegenstimme, mit Inhalt UND Form für dieselbe Stelle oder mit deutlichem Inhalt (zwei wörtliche Zeilen Abstand; eine Zeile Abstand bei zu zwei Dritteln erhaltener Stelle; Rand nur an einer Stelle), nur wenn erste oder letzte Zeile der Stelle zu `new_content` passt, nicht wenn sich dort nichts änderte, und nicht wenn ein um bis zu 6 Zeilen verschobener Bereich `new_content` besser erklärt (dann hat sich das Modell verrechnet). Einfügen, Löschen und ganz neu Geschriebenes bleiben bei der Nachfrage. Gegenprobe: Eine Zeile von `new_content`, die wörtlich an einer der beiden Stellen steht, gilt als übernommen und nie als „leicht verändert“ einer anderen Zeile (sonst gewann eine nur ähnliche Zeile der fremden Stelle, wenn die übernommene mehrfach in der Datei steht); über 1 Million Wortvergleichen (Wörter beider Stellen × Wörter von `new_content`, etwa eine Zeile mit zehntausenden Zeichen) wird nicht verglichen, es bleibt bei der Nachfrage (vorher Sekunden bis Minuten Stillstand); die Wortnähe rechnet mit 32 Bit. (c) Die Nachfrage sagt an der Überschrift einer Stelle „(derselbe Aufruf noch einmal ändert diese Stelle)“ – Stelle 2 (die genannten Nummern im Stand von jetzt), außer die Hinweise neigen zu Stelle 1 (auch wenn Zeilen der Anzeige inzwischen selbst geändert wurden). Kommt in einer SPÄTEREN Antwort genau derselbe Aufruf (Nummern, Prüfsumme, `new_content`) bei unveränderter Datei, und steht die Nachfrage noch im Verlauf (`ReadLedger.merkeNachfrage`, `AnzeigeOrt.gefragt`), wird die angekündigte Stelle geändert, Hinweis „unverändert wiederholt: geändert wie angekündigt …“ – keine Schleife. Gemessen an erfundenem Quelltext (TS, Python, CSS, HTML; 400 Läufe, je Modell 887 verschobene Aufrufe; bis Welle 88 / Schritt 14 allein / jetzt): alte Nummern 878 falsch / 880 abgelehnt / 605 abgelehnt; umgerechnete 0 / 853 / 611 abgelehnt; gemischt 458 falsch / 866 / 625 abgelehnt; mit der frischen Prüfsumme 4 abgelehnt; falsch überschrieben jetzt 0 (auch in drei weiteren Reihen mit zusammen 5500 Läufen). Gegenprobe (`test/w89-gegenprobe-zwei-stellen.test.ts`): feste Reihe danach 604 / 610 / 623 abgelehnt, 0 falsch; eigene Reihe mit fast gleichen Nachbarblöcken (Tests, Routen, Schalter, Tabellen, CSS-Regeln) und 16 Änderungsarten: 274 000 Entscheidungen, 0 falsch bei Änderungen, die Klammern und Einrückung heil lassen, 42 falsch bei Änderungen, die sie brechen (halbe Blöcke ersetzt). Nicht eingebaut, weil dabei falsche Stellen getroffen wurden: Form allein, eine einzelne ähnliche Zeile allein, mehrfach vorkommende Zeilen als Beleg, „wie bisher in diesem Lauf“ (beim gemischten Modell jede zweite falsch).

**Kodierung und Zeilenenden (Welle 86, `tools/datei-text.ts`, `core/zeilenenden.ts`):** `read_file`, `edit_file`, `multi_edit`, `write_file` und die Diff-Vorschau lesen eine vorhandene Datei in IHRER Kodierung und schreiben sie genau so zurück: UTF-8, UTF-8 mit BOM (die BOM gehört nicht zum Text und bleibt), UTF-16 LE/BE (mit BOM; ohne BOM, wenn jedes zweite Byte 0 ist), sonst Windows-1252 (Byte für Byte umkehrbar, auch für ISO-8859-1). Nicht verlustfrei lesbar (Binärdaten, kaputtes UTF-16) oder ein neues Zeichen, das es in Windows-1252 nicht gibt → `ok:false`, fester Satz mit „Nichts geändert.“, 0 geänderte Bytes; `write_file` überschreibt so eine Datei nicht. `read_file` hängt bei Nicht-UTF-8 eine Tatsachenzeile ganz hinten an. Neue Dateien: UTF-8 ohne BOM wie bisher. Zeilenende je Zeile: unveränderte Zeilen behalten ihres (LF oder CRLF), neue Zeilen bekommen das der ersetzten Stelle (sonst der Zeile davor, sonst das häufigere); das gilt auch für „einzelne Blöcke verwerfen“ (`applyHunks`). `write_file` auf eine durchgehend mit CRLF gespeicherte Datei schreibt Inhalt ohne CR mit CRLF und nennt das hinten im Ergebnis („ – Zeilenenden CRLF wie bisher in der Datei.“). Beginnt der neue Text selbst mit einer BOM, steht sie in einer BOM-Datei trotzdem nur einmal. Umbenennen über den Sprachserver (`find_symbol`) lehnt Nicht-UTF-8-Dateien ab. „Rückgängig“ kopiert Bytes (Sicherung bzw. git) und ist davon unberührt. Werkzeugbeschreibungen unverändert.

Hash-Funktion (Core, von beiden Seiten verwendet, exportiert als `hashLines(lines: string[]): string`):
```ts
sha256(lines.map(l => l.replace(/\r$/, '')).join('\n')).hex.slice(0, 8)
```

### 3.4 Ausgabe-Kürzung (`core/tools/output.ts`)

```ts
export function trimOutput(raw: string, maxLines: number): string
```
- CR entfernen, ANSI-Codes entfernen, Zeilen > 300 Zeichen hart kürzen (`…`).
- Wenn mehr als `maxLines`: Zeilen, die auf `/error|fehler|fail|exception|warning|✗|×|FAILED|Error:|TS\d{4}|panic|Traceback/i` matchen, **immer behalten** (plus 2 Zeilen Kontext danach); Rest: erste 20 + letzte 30 Zeilen; dazwischen `… (N Zeilen ausgelassen) …`.
- Gesamtlänge max. 12 000 Zeichen.
- Welle 87: `use_skill` und `mcp` tragen das interne Feld `ToolDefinition.ganzeZeilen` (geht nicht ans Modell): Zeilen über 300 Zeichen bleiben ganz (`trimOutput(…, ganzeZeilen = true)`), Zeilenzahl und Gesamtgrenze gelten weiter. Eine MCP-Antwort als einzeiliges JSON wird vorher umbrochen (`jsonUmbrechen`: je Eintrag bzw. Schlüssel eine Zeile; der Text wird nur an den Kommas der obersten Ebene getrennt und nicht neu geschrieben – große Zahlen, Schlüssel-Reihenfolge und Schreibweise bleiben Zeichen für Zeichen). Über der Grenze liegt die volle Ausgabe in `.forge/tmp/skill-<id>.log` bzw. `mcp-<id>.log` mit Pfad im Text (`ganzeAusgabe`, wie bei Befehlen; `agent.outputToFile` aus = nur gekürzt). Alle anderen Werkzeuge bleiben Byte für Byte gleich.
- Welle 90 (Skills kommen richtig an und überleben das Kürzen): (a) `parseSkillHead` liest einen Kopf-Wert über mehrere eingerückte Zeilen (`description: >-`, `|`, schlichte Folgezeilen; vorher blieb `>-` als Beschreibung). Einzeilige Köpfe bleiben Zeichen für Zeichen; in einem alten Chat mit so einem Skill kommt die richtige Beschreibung einmal als angehängte Meldung „Wissensquellen/Skills – … geändert“, der eingefrorene Systemprompt bleibt. (b) `use_skill` hängt an die Anleitung die Liste „Beilagen in diesem Skill (Ordner …)“ (Dateien im Skill-Ordner außer `SKILL.md`, ohne versteckte Einträge und Verknüpfungen, höchstens 40, 4 Ebenen; ohne Beilagen bleibt die Ausgabe wie bisher). `name="<skill>/<Pfad>"` lädt eine Beilage (Kopf `# Skill: <skill>/<Pfad>`, kein neuer Parameter); der Pfad muss nach Auflösen von `..`, absoluten Pfaden und Verknüpfungen im Skill-Ordner liegen, sonst „liegt nicht im Ordner des Skills“. Über 400.000 Bytes oder keine Textdatei: Meldung mit dem Ort der Datei. (c) Eine Regel fürs Kürzen (`core/skills/wieder.ts`): `dropToolOutputs` macht aus einer alten gelungenen `use_skill`-Ausgabe `[Skill „name“ war geladen – bei Bedarf erneut laden]` (gilt als gekürzte Ausgabe, wird nicht erneut gekürzt; bereits gekürzte Verläufe alter Chats bleiben). Was im laufenden Auftrag geladen wurde und nicht mehr ganz im Verlauf steht, hängt der Lauf nach jeder Kompression genau einmal wieder an: `[Harness] Skill-Anleitungen (nach Kontext-Kompression erneut eingefügt):` (ersetzt die vorige solche Nachricht, eigene Nachricht wie der Notizblock), je Skill höchstens 6.000, zusammen höchstens 12.000 Zeichen, zuletzt geladene zuerst bedient. Tests `test/w90-skills.test.ts`.
- Welle 92 (Schritt 26, Skills lernen: Versionen, Rückweg, Zahlen; `core/skills/lernen.ts`): kein neues Werkzeug, kein Modellaufruf, kein Wort dazu im Systemprompt oder in der Werkzeug-Liste – Forge fordert das Modell nie von sich aus auf, Skills anzulegen. Das Modell schreibt `<Projekt>/.forge/skills/<name>/SKILL.md` mit `write_file`/`edit_file`/`multi_edit`; wie das geht, steht nur im Handbuch `docs/llm/skills.md` (`search_docs`). Erkannt wird allein am Pfad (`projektSkillOrdner`). (B) Formprüfung nach jeder solchen Änderung, Anhang an der Werkzeug-Ausgabe **nur bei Mängeln**: `[Harness] Skill-Form (<name>): …` (Ordnername ungültig, `name` fehlt/ungültig/passt nicht zum Ordner, `description` fehlt oder über 200 Zeichen, Kopf mit `---` nicht geschlossen, Anleitung leer oder über `SKILL_MAX_CHARS`). (C) Vor jeder Änderung bleibt die alte Datei Byte für Byte als `<skill>/.versionen/<Zeit>.md` (UTC, `2026-05-01T10-20-30-123Z.md`, bei gleicher Millisekunde `-1`, `-2` …); neu anlegen und „nichts geändert“ legen keine Kopie an; es wird nichts aufgeräumt. `.versionen` ist versteckt (keine Beilage, kein Skill). Änderungen per `run_command` oder von Hand im Editor erzeugen keine Kopie. (D) Rücknahme nur auf Klick: IPC `skills:zurueck` `{ name, scope, cwd?, version }` → `{ gesichert }` (`skillZurueck`: erst der jetzige Stand als neue Fassung, dann daneben schreiben und umbenennen – die Rücknahme ist damit selbst umkehrbar); nicht über den Fernzugriff. Seite Gedächtnis → Quellen → Skills: je Skill ein Satz mit den Zahlen und bis zu 5 „Frühere Fassungen“ mit Knopf „Zurückholen“ (ohne Nachfrage, Meldung mit „Rückgängig“). (E) Zähler je Skill, nur Zahlen, in `<Datenordner>/skill-zahlen.json` (Schlüssel = Pfad der SKILL.md; `SkillsApi.zaehle?`): `geladen` und `zuletzt` je gelungenem `use_skill` (Beilagen zählen nicht), am Auftragsende je im Auftrag geladenem Skill einmal `gruen` (`done.verifyGreen`) oder `rot` (Status `incomplete`); Abbruch und Ende ohne Prüfung zählen nur als geladen. `SkillInfo.zahlen`/`versionen` kommen mit `skills:list` (nur Anzeige). Gegenprobe: „Ordnername ungültig“ steht nur da, wenn der Skill wirklich nicht in der Liste steht (kein gültiger `name` im Kopf und der Ordnername taugt auch kleingeschrieben nicht); am Auftragsende zählen nur ganz geladene Skills (Beilagen allein nicht); scheitert das Zurückschreiben, bleibt keine Hilfsdatei im Skill-Ordner. Tests `test/w92-skills-lernen.test.ts`, `test/w92-skills-seite.test.tsx`, `test/w92-gegenprobe-skills.test.ts`.
- Welle 90 (MCP: ganzes Schema auf Abruf, tote Server bremsen nicht; `core/mcp/manager.ts`): (1) `mcp action="list"` nennt je Werkzeug eine Zeile ohne Schema (Name, bis zu 12 Parameter mit `*` für Pflicht, Beschreibung bis 180 Zeichen; vorher hing ein nach 320 Zeichen abgeschnittenes JSON daran) und endet mit „Ganzes Schema eines Werkzeugs: mcp action="list" mit server und tool.“ Mit `tool` (dazu `server`, sonst der eine Server, der es anbietet) kommt die ganze Beschreibung und das ganze Schema als gültiges JSON (`schemaText`: bis 11.000 Zeichen in einer Zeile, darüber eingerückt); über der Ausgabegrenze von 12.000 Zeichen liegt es wie jede `mcp`-Ausgabe in `.forge/tmp/mcp-<id>.log`. Kein neuer Parameter, Werkzeug-Beschreibung unverändert. (2) Scheitert `action="call"`, hängt hinter der Fehlermeldung das Schema dieses Werkzeugs bzw. die Liste der Werkzeuge des Servers (nicht nach einem Abbruch; kein eigener Schema-Prüfer). (3) `promptSummary` verbindet alle Server gleichzeitig und wartet zusammen höchstens `MCP_SUMMARY_WAIT_MS` (3 s, vorher bis zu 30 s je Server nacheinander). Wer nicht da ist oder scheitert, steht als „nicht erreichbar – …“ da und wird `MCP_FAIL_MEMO_MS` (5 Minuten) lang von der Übersicht nicht neu versucht (gleicher Wortlaut, also keine neue Übersicht); der Merker fällt, sobald der Server verbunden ist oder seine Einstellungen sich ändern. Ein später Start läuft im Hintergrund zu Ende. `list`/`call` mit `server` versuchen es immer sofort; eine Suche ohne `server` verbindet gleichzeitig, lässt gemerkte Server aus und nennt sie. `stopOne` beendet einen hängenden Start sofort. (4) Übersicht nur bei Änderung: seit Welle 85 (`promptState.mcp`), unverändert. Tests `test/w90-mcp.test.ts`.
- Welle 90 (Gegenprobe Schritte 18 und 19, Tests `test/w90-gegenprobe.test.ts`): Die wieder angehängte Skill-Nachricht bekommt höchstens die Hälfte des Platzes, der nach dem Kürzen bis zur Kürz-Schwelle frei ist (`skillsWieder(…, gesamt)`, weiter höchstens 12.000 Zeichen; reicht es für keine Anleitung, bleibt die Zeile mit den Namen) – bei kleinem Fenster löste sie sonst selbst das nächste Kürzen aus (gemessen: 12-mal statt 3-mal in 33 Runden). MCP-Übersicht: Wer nach der Wartezeit noch nicht geantwortet hat, steht als „antwortet noch nicht (3 s gewartet, startet vielleicht noch) – ein Aufruf mit server="<id>" wartet darauf“ da (ein langsam startender Server ist nicht „nicht erreichbar“); echte Fehlschläge heißen weiter „nicht erreichbar – …“. Ausschalten und wieder Einschalten eines Servers (oder des Hauptschalters) löscht den gemerkten Fehlschlag. An einer Fehlermeldung von `action="call"` hängt das Schema nur bis 4.000 Zeichen, darüber steht der Aufruf, der es ganz liefert.
- Welle 91 (Schritt 23, Kürzen ohne Modell; `core/context/compressor.ts`): (a) `compactHistory` faltet ältere Runden, die nur aus gelungenen `write_file`-Aufrufen mit mindestens `WRITE_FOLD_MIN_CHARS` (1.500) Zeichen Inhalt bestehen, zu einer angehängten Zeile je Datei unter `[Harness] Früher geschrieben (Inhalt gekürzt – die Dateien liegen im Projekt, bei Bedarf gezielt lesen):` (`WRITE_LOG_PREFIX`; die Zeile ist die erste Zeile der Werkzeug-Ausgabe, „geschrieben: pfad (N Zeilen)“). Kleine `write_file`-Aufrufe, alle `edit_file`/`multi_edit`, Fehlschläge und Runden, die Lesen und Schreiben mischen, bleiben als Aufruf stehen; Lese-Runden falten wie seit Welle 72 unter ihrem eigenen Kopf. Der Kritiker bekommt für so gefaltete Dateien wieder den Unterschied statt nur den Namen (der Inhalt steht nicht mehr im Verlauf). (b) `dropToolOutputs` behält den Pfad einer ausgelagerten Ausgabe: `[Ausgabe entfernt – N Zeilen, ok – volle Ausgabe: .forge/tmp/….log]`; ohne ausgelagerte Ausgabe bleibt der Ersatztext Zeichen für Zeichen wie bisher. Beides wirkt erst beim nächsten Kürzen, bereits gekürzte Teile alter Chats bleiben. Ob das Falten mit echtem Modell Runden spart oder zu erneutem Lesen führt, ist nicht gemessen (lange Aufgabe aus Schritt 21). Tests `test/w91-kuerzen-falten.test.ts`.
- Welle 91 (Schritt 24 Teile 1 und 2, Tatsachen der Zusammenfassung; `tatsachen` in `core/context/compressor.ts`): Hinter den Text des Modells hängt `summarize` ohne Modellaufruf, was aus dem ersetzten (ungekürzten) Teil des Verlaufs feststeht: `Geänderte Dateien (von Forge ermittelt):` (je Zeile eine Datei, die `write_file`, `edit_file` oder `multi_edit` gelungen geändert hat, dazu die Zeilen aus „Früher geschrieben“; jede einmal, höchstens 60; Änderungen durch Befehle kennt Forge hier nicht), `Letzte Prüfung (von Forge ermittelt): rot|grün|neutral|ohne Ergebnis – <Kopfzeile von verify>` (mit „– danach wurden noch Dateien geändert“, wenn es so war) und `Frühere Nachrichten des Benutzers (wörtlich):` (jede echte Nachricht hinter `» `, ohne Anhänge und Harness-Zusätze, je höchstens 1.500, zusammen höchstens 6.000 Zeichen, die neuesten zuerst bedient; der laufende Auftrag steht weiter oben unter „Auftrag (wörtlich)“). Eine frühere Zusammenfassung trägt ihre drei Teile weiter. Gibt es nichts davon, bleibt die Zusammenfassung Zeichen für Zeichen wie bisher. Die Anweisung an das Modell (`SUMMARY_PROMPT`) ist unverändert; ob sie ohne „Geänderte Dateien“ und „letztes verify-Ergebnis“ auskommt, entscheidet erst eine Messung. Tests `test/w91-zusammenfassung-tatsachen.test.ts`.
- Welle 91 (Schritt 24 Teile 3 und 4, Fehlschläge der Zusammenfassung): Eine Antwort mit Endgrund `length` (nach der Token-Grenze abgeschnitten) gilt überall als gescheitert („Zusammenfassung wurde abgeschnitten“), wie bisher die leere. Beim automatischen Kürzen im Lauf (`summarize` mit `ohneZweitaufruf`) gilt zusätzlich eine Antwort unter `SUMMARY_MIN_CHARS` (40) Zeichen als gescheitert, und nach einem Fehlschlag der Zusammenfassung als Fortsetzung des Verlaufs folgt kein zweiter Aufruf mit eigenem Systemprompt mehr (er verdrängte den Chat vom einzigen Cache-Platz): Rückfall ist sofort `compactHistory`, Meldung wie bisher „Zusammenfassung fehlgeschlagen (…) – nur alte Tool-Ausgaben gekürzt.“ Nach `ZUSAMMENFASSUNG_MAX_FEHL` (2) Fehlschlägen versucht derselbe Lauf keine Zusammenfassung mehr und kürzt nur noch ohne Modell. Ausnahme bleibt der Notfall „Kontext zu groß“ (Server lehnt ab): dort fasst Forge weiter mit eigenem Prompt zusammen, auch nach zwei Fehlschlägen. Der Knopf „Zusammenfassen“ und `/komprimieren` behalten den zweiten Versuch mit eigenem Prompt (dort gibt es keinen kostenlosen Rückfall) und die Mindestlänge gilt dort nicht. Tests `test/w91-zusammenfassung-fehlschlag.test.ts`.
- Welle 91 (Gegenprobe Schritte 23 und 24): (1) „Letzte Prüfung“ nennt nur echte Ergebnisse: Ein `verify`-Text ohne Kopfzeile `VERIFY …` (unterbrochen, abgelehnt, in den Hintergrund verschoben) ändert die Angabe nicht (vorher „rot“). Ist die Ausgabe schon gekürzt (`[Ausgabe entfernt …]`), steht `rot|nicht grün|ohne Fehler (Ausgabe schon gekürzt)` da – „rot“ nur, wenn der Ersatztext „Fehler“ nennt; ein gekürztes Zeitlimit wurde sonst zu „rot“, ein gekürztes „kein Prüfbefehl“ zu „grün“. Tests `test/w91-pruefung-alarm.test.ts`. (2) Unter „Frühere Nachrichten des Benutzers (wörtlich)“ steht kein Text von Forge: Der Fix-Auftrag des Prüfers (Merkmal `fixRun` bzw. Anfang `PRUEFER_FIX_PREFIX` in `core/types.ts`, derselbe Text wie in `main/pruefer-flow.ts`) bleibt draußen – vier solche Aufträge verdrängten sonst die Worte des Benutzers aus den 6.000 Zeichen. Tests `test/w91-worte-pruefer.test.ts`. (3) Läuft beim Zusammenfassen ein anderer Auftrag als der, der in einer früheren Zusammenfassung unter „Auftrag (wörtlich)“ steht, zieht dessen erster Absatz als `» Früherer Auftrag (erster Absatz): …` zu den früheren Nachrichten um (vorher verschwand er, sobald das Modell ihn nicht wiederholte; wo der Auftrag endet, steht nicht im Text, darum nur bis zur ersten Leerzeile). Derselbe Auftrag steht nicht doppelt da. Tests `test/w91-frueherer-auftrag.test.ts`. (4) Der Pfad im Ersatztext einer gekürzten Ausgabe ist der aus dem letzten Hinweis „[Volle Ausgabe …“ (den hängt Forge hinter die Ausgabe), nicht aus einem gleich aussehenden Text in der Ausgabe des Befehls. Tests `test/w91-protokollpfad.test.ts`.

### 3.5 Verify-Erkennung (`core/verify/detect.ts`)

```ts
export interface ForgeProjectConfig {    // <cwd>/forge.json, optional, zod-validiert
  verify?: string                        // z. B. "npm run build && npm test"
  ignore?: string[]                      // zusaetzliche Ignore-Muster fuer list_files/grep
  tiers?: { typecheck?: string; tests?: string } // Welle 12c: eigene Schnellstufen ({files} = geaenderte Dateien bzw. geaenderte Testdateien)
}
export function detectVerifyCommand(cwd: string): { command: string | null; source: 'forge.json' | 'package.json' | 'pytest' | 'cargo' | 'cmake' | 'make' | 'none' }
```
Reihenfolge: `forge.json.verify` → `package.json` (scripts: `build`, sonst `typecheck`, sonst `lint` → `npm run …`; dazu `test` → `npm test`, außer dem Platzhalter „no test specified“) → `pyproject.toml`/`pytest.ini`/`tests/` → `python -m pytest -q` (Windows; Linux/macOS: `python3 -m pytest -q` bzw. `.venv/bin/python …`/`venv/bin/python …`, wenn das Projekt ein venv hat) → `Cargo.toml` → `cargo build && cargo test` → `CMakeLists.txt` → `cmake --build build` → `Makefile` → `make` → `.py`-Dateien (ohne Tests) → `python3 -m py_compile <dateien>` (Windows `python`) → `.js/.mjs/.cjs` → `node --check <datei>` je Datei (höchstens 40 Dateien, 2 Ebenen, ohne node_modules/venv/dist; `test_*.py` → pytest) → `null` (z. B. leerer Ordner, HTML, C/C++ ohne Build-Datei).
Bei `null` ist verify **NEUTRAL**: Syntaxcheck (tools/syntax.ts) aller im Lauf geänderten Dateien (`ToolContext.changedFiles`), Ausgabe `VERIFY NEUTRAL – kein Prüfbefehl; Syntax geprüft: ok|Fehler (n Dateien)` + Harness-Anleitung „[Harness] Kein Prüfbefehl festgelegt.“ (`HARNESS_NO_VERIFY_NOTE`: verify, verify target, propose_verify) – Welle 43: höchstens EINMAL je Sitzung (`ToolContext.noVerifyNote`; steht sie im Verlauf, nicht erneut); bei Entscheidung „Ohne Prüfbefehl arbeiten“ (`RunOptions.verifyChoice() === 'none'`) keine Anleitung, Kopfzeile `ohne Prüfbefehl (so gewählt)`, Systemprompt `NO_VERIFY_CHOSEN_PROMPT`. `verify_result.neutral = true`. Neutral zählt nicht als rot: keine Reflexion, kein Fehler-Fingerabdruck/Lern-Rot, keine Repro-/Test-Wächter-Ablehnung; Abschluss (Auto-Verify läuft auch ohne Prüfbefehl) nur bei grünem Syntaxcheck. Welle 43: Forge schlägt den Prüfbefehl selbst vor (`verifyCandidates` in verify/detect.ts, bester zuerst: Build-Skripte, *.sln, Gradle, Meson, `npx tsc --noEmit`, `g++ -fsyntax-only`; nie automatisch ausgeführt). Renderer: EINE Karte „Prüfbefehl für dieses Projekt“ beim Öffnen des Chats (Übernehmen/Anderen eingeben/Ohne Prüfbefehl arbeiten/Später) über IPC `verify:prompt`/`verify:set`; Main schreibt `forge.json` („verify“, andere Felder bleiben, hübsch formatiert) und merkt die Entscheidung pro Projekt in `<Datenordner>/verify-prompts.json` (`set`/`none`, ältere `never` = `none`; core/verify/verify-choice.ts). Ein laufender Auftrag nimmt den neuen Befehl beim nächsten verify. Modell: Tool `propose_verify {command, reason}` → Ereignis `verify_proposal` → dieselbe Karte (Lauf wartet nicht); eine vom Modell geschriebene `forge.json` mit nur „verify“ wird ebenso zur Karte umgeleitet (nur wenn der Host `verifyChoice` liefert), mit weiteren Schlüsseln fragt der Harness wie bisher nach Freigabe. Einstellungen → Agent → „Prüfbefehl je Projekt“ (`verify:info`, Speichern/Entfernen/Erkennen/Wieder fragen).

### 3.6 Einstellungen- und Sitzungs-Schema (zod in `core/types.ts`, ohne Electron)

```ts
export interface Settings {
  model: ModelConfig
  agent: {
    maxToolRounds: number        // 80 (Welle 13c)
    commandTimeoutSec: number    // 120
    maxOutputLines: number       // 120
    compressThresholdPct?: number // Welle 13b: fehlt = automatisch (n_ctx − 20000); alter Standard 40 wird migriert
    defaultMode: Mode            // 'auto'
  }
  ui: {
    sidebarCollapsed: boolean
    theme?: 'dark'|'light'|'system'   // 'dark' – Welle 74: Hell/Dunkel (data-theme am <html>, sofort wirksam)
    akzent?: 'glut'|'patina'|'stahl'  // 'glut' – Welle 74: Signalfarbe (data-akzent)
    fontSize: number             // 14 – Grundgroesse in px, alle Schriftgroessen haengen daran (tokens.css)
    pinnedProjects: string[]     // [] – Welle 74: angeheftete Projekte, oben in der Leiste in dieser Reihenfolge (Ziehen heftet an);
                                 //      alle anderen und „Ohne Projekt“ nach ihrem neuesten Chat (core/chat-ordnung.ts). Ersetzt projectOrder.
    renderOnIgpu?: boolean       // true – Linux: Oberflaeche per render-node-override auf der iGPU, nach Neustart. Welle 13b: DRI_PRIME
                                 //      gesetzt -> keine eigene Wahl; sonst kleinster VRAM (amdgpu), Treiber i915/xe bzw. AMD-APU, boot_vga, Rueckfall i915
                                 // Welle 74: aurora und limitFps gibt es nicht mehr; alte Eintraege werden beim Laden ignoriert
  }
}
export const DEFAULT_SETTINGS: Settings   // mit obigen Werten; model = { baseUrl:'http://127.0.0.1:8080', apiKey:'local', model:'Qwen3.8-27B-lokal', contextWindow:0, maxTokens:32768, reasoningBudget:0 } (keine Temperatur)
// Welle 13b: settingsVersion (2) + migrateSettings: alte Standards (Temperatur 0.2, 16384, Denk-Budget 8192, Kompression 40 %) werden beim Laden umgestellt

export interface Session {
  id: string                     // crypto.randomUUID()
  title: string                  // erste 60 Zeichen der ersten User-Nachricht
  cwd: string
  mode: Mode
  model: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  stats: ContextStats | null
  noFolder?: boolean             // "Kein Ordner": cwd = <Forge-Daten>/workspace/<JJJJ-MM-TT>, nicht in der Projektliste
}

export interface SessionSummary { id: string; title: string; cwd: string; updatedAt: number; noFolder?: boolean }

export interface RunSummary {
  runId: string; sessionId: string; title: string
  status: 'queued' | 'running' | 'success' | 'incomplete' | 'aborted' | 'error'
  startedAt: number; endedAt?: number; verifyGreen: boolean
}
```

### 3.7 IPC-Kanäle (`src/core/ipc-channels.ts`, von Main und Preload importiert)

```ts
export const IPC = {
  // Renderer -> Main (invoke, mit Antwort)
  SETTINGS_GET: 'settings:get',               // () => Settings
  SETTINGS_SET: 'settings:set',               // (Settings) => Settings
  MODELS_LIST: 'models:list',                 // () => string[]
  MODEL_PROBE: 'model:probe',                 // () => { ok: boolean; contextWindow: number; error?: string }
  SESSION_LIST: 'session:list',               // () => SessionSummary[]
  SESSION_GET: 'session:get',                 // (id) => Session
  // Welle 74: Listen sind nach SessionSummary.lastUserAt sortiert (zuletzt selbst beschrieben bzw. angelegt) - eine Regel fuer PC und App:
  // core/chat-ordnung.ts ordneChats. SESSION_CREATE liefert einen leeren neuen Chat am selben Ort wieder, statt einen zweiten anzulegen.
  // Aendert das Fenster die Liste (SESSION_MUTATIONS, main/bus.ts captureHandlers), bekommen die Senken danach SESSIONS_CHANGED: Das Handy laedt neu.
  SESSION_CREATE: 'session:create',           // ({ cwd, mode }) => Session   cwd '' = "Kein Ordner": Main legt
                                              //   <Forge-Daten>/workspace/<JJJJ-MM-TT> an (noFolder: true, kein Projekt).
                                              //   Der Renderer ruft es erst beim ersten Senden eines Entwurfs auf ("Neu" = Entwurf).
  SESSION_DELETE: 'session:delete',           // (id) => void
  SESSION_RENAME: 'session:rename',           // (id, title) => void
  PROJECTS_LIST: 'projects:list',             // () => string[]
  PROJECT_PICK: 'project:pick',               // () => string | null   (Ordner-Dialog)
  PROJECT_DELETE: 'project:delete',           // ({ cwd, chats: 'delete' | 'move' }) => ProjectDeleteResult (Welle 18c, auch App)
  RUN_START: 'run:start',                     // ({ sessionId, userInput, mode, model }) => { runId }
  RUN_ABORT: 'run:abort',                     // (runId) => void
  RUN_LIST: 'run:list',                       // () => RunSummary[]
  PERMISSION_REPLY: 'permission:reply',       // ({ runId, callId, allow, always }) => void
  CONTEXT_COMPRESS: 'context:compress',       // ({ sessionId, method, fokus?, id? }) => { removedTokens: number; stats: ContextStats; before: number; after: number; text?: string }
  CONTEXT_COMPRESS_ABORT: 'context:compress-abort', // Welle 91: ({ sessionId }) => boolean; laufendes Zusammenfassen dieses Chats abbrechen
  FILE_READ: 'file:read',                     // ({ sessionId, path }) => { path, content, language }   (nur innerhalb cwd)
  FILE_OPEN_EXTERNAL: 'file:openExternal',    // (absPath) => void  (shell.openPath)
  // Main -> Renderer (send)
  RUN_EVENT: 'run:event',                     // RunEvent
  RUN_LIST_CHANGED: 'run:listChanged'         // RunSummary[]
} as const
```

### 3.8 Preload-API (`src/preload/api.ts`, **Agent B** schreibt den Typ, **Agent A** implementiert ihn in `src/preload/index.ts`)

```ts
export interface ForgeApi {
  settings: { get(): Promise<Settings>; set(s: Settings): Promise<Settings> }
  models: { list(): Promise<string[]>; probe(): Promise<{ ok: boolean; contextWindow: number; error?: string }> }
  sessions: {
    list(): Promise<SessionSummary[]>; get(id: string): Promise<Session>
    create(o: { cwd: string; mode: Mode }): Promise<Session>; delete(id: string): Promise<void>; rename(id: string, title: string): Promise<void>
  }
  projects: { list(): Promise<string[]>; pick(): Promise<string | null> }
  runs: {
    start(o: { sessionId: string; userInput: string; mode: Mode; model: string }): Promise<{ runId: string }>
    abort(runId: string): Promise<void>; list(): Promise<RunSummary[]>
    onEvent(cb: (e: RunEvent) => void): () => void          // gibt Unsubscribe zurueck
    onListChanged(cb: (r: RunSummary[]) => void): () => void
  }
  permissions: { reply(o: { runId: string; callId: string; allow: boolean; always: boolean }): Promise<void> }
  context: { compress(o: { sessionId: string; method: 'drop_tool_outputs' | 'summarize' }): Promise<{ removedTokens: number; stats: ContextStats }> }
  files: { read(o: { sessionId: string; path: string }): Promise<{ path: string; content: string; language: string }>; openExternal(absPath: string): Promise<void> }
}
declare global { interface Window { forge: ForgeApi } }
```

### 3.9 Gemeinsame Daten Windows ↔ Linux (Dual-Boot; `src/main/datadir.ts`, `src/core/paths/map.ts`)

- **Datenordner:** Standard wie bisher (`%APPDATA%\Forge`, Linux `~/.config/Forge`). Zeiger `<Standardordner>/datadir.json`
  `{ dir }` (liegt nie im gemeinsamen Ordner) lenkt alle Forge-Daten in einen gemeinsamen Ordner (z. B. NTFS-Datenpartition).
  Ohne Zeiger und ohne Regel exakt altes Verhalten (Listen werden dann auch nicht dedupliziert). Fehlt der Zielordner (Partition nicht eingebunden), läuft Forge mit dem Standardordner
  und meldet das deutlich. Wechsel wirkt nach Neustart (`APP_RELAUNCH`).
- **Kopieren** (`copyData`): nur Forge-Daten (`settings.json, projects.json, usage.json, learned-files.json, sessions/, memory/,
  knowledge/, skills/, workspace/, backups/, attachments/, vorschau/` – keine Chromium-Ordner, keine `*.tmp`). Quelle bleibt unverändert, im Ziel wird
  nie gelöscht; vorhandene Zieldateien bleiben, außer `overwrite` – dann zuerst Sicherung nach `<Ziel>/sicherung-<Zeit>/`.
- **Sperre** `<Datenordner>/forge.lock` `{ host, os, pid, startedAt, bootAt }`: beim Start gesetzt, beim Beenden entfernt.
  Zustände `DataLockState`: frei/eigen, uebernommen (Absturz), fremd (anderes System hatte noch gesperrt → übernommen + Warnung),
  besetzt (zweite Instanz auf diesem System → nicht überschrieben, Knopf „Sperre übernehmen“). Nie blockierend.
  Entfernt bei `will-quit`/Prozessende und beim Herunterfahren mit offenem Forge (Windows: Fenster-`session-end`,
  Linux/macOS: `powerMonitor` `shutdown`), damit das andere System keine falsche „noch gesperrt“-Warnung zeigt.
- **Lauf mit fremdem Projektordner** (z. B. `C:\…` unter Linux ohne passende Regel): `runs.ts` startet nicht, sondern meldet
  einen deutschen Fehler (Hinweis Pfad-Zuordnung) – sonst würde der Pfad relativ zum Programmordner aufgelöst.
- **Pfad-Zuordnung** `settings.data.pathMap: { windows, linux }[]` + automatische Regel aus `<Datenordner>/datadir-roots.json`
  (Datenordner je System). Beim Lesen abgebildet: Sitzungs-`cwd`, `projects.json`, Gedächtnis-`project`, `learned-files.json`-Schlüssel,
  Wissensquellen-Pfade, Lernordner, `ui.pinnedProjects`, `web.saveDir`. Gespeichert wird im Stil des schreibenden Systems – da jede
  Regel in beide Richtungen gilt, ist Hin- und Herwechseln verlustfrei. Windows-Präfixe ohne Groß/Klein, Linux exakt; Pfade ohne
  passende Regel bleiben unverändert.
- **Systemeigene Felder** (`server.exePath`, `server.configPath`, `web.searxngDir`): Windows nutzt wie bisher das Feld selbst,
  andere Systeme `settings.data.perOs[<plattform>][<feld>]` – ein gemeinsamer Ordner überschreibt so nie den Windows-Wert.
- **Wissensquellen**, deren Ordner auf diesem System fehlt: `KnowledgeSourceStatus.unreachable = true`, Eintrag und Index bleiben.
- IPC (nicht über Fernzugriff): `DATADIR_INFO → DataDirInfo`, `DATADIR_PICK`, `DATADIR_CHECK({dir}) → DataDirCheck`,
  `DATADIR_SET({dir|null, copy, overwrite}) → DataDirSetResult`, `DATADIR_TAKE_LOCK`, `APP_RELAUNCH`; Preload `window.forge.dataDir`.
- Oberfläche: Einstellungen → Tab „Daten“ (`DataPane.tsx`).
- **Windows-Daten unter Linux** (`src/main/windata.ts`, `datamerge.ts`, `windata-ipc.ts`, UI `WinDataPanel.tsx`): gemeinsamer Ort
  ist der Windows-Datenordner selbst (`C:\Users\<du>\AppData\Roaming\Forge`, unter Windows unverändert). Linux sucht in
  `/media/<du>/*`, `/run/media/<du>/*`, `/mnt/*` und den Einhängepunkten aus `lsblk -J -b -o NAME,PATH,FSTYPE,LABEL,UUID,MOUNTPOINT,SIZE,TYPE`
  nach `*/Users/*/AppData/Roaming/Forge` (mit `settings.json` oder `memory/`, ohne Groß/Klein). Nicht eingebundene NTFS-Partitionen
  (≥ 2 GB, kein BitLocker) per `udisksctl mount -b` (Start: `--no-user-interaction`; Knopf: polkit fragt grafisch; Ruhezustand →
  zweiter Versuch `--options ro`). Startangebot `WINDATA_OFFER` nur Linux, ohne Zeiger, nicht abgelehnt (`<Standard>/windows-daten.json`).
  Übernahme `WINDATA_ADOPT({dir, drives})`: Sicherung `<Standard>-Sicherung-<Zeit>` + `<Ziel>/sicherung-<Zeit>/`, Zusammenführen
  (`mergeLocalInto`: Wissenspunkte nach id/Titel, neuerer gewinnt, Tags vereinigt; Projekte/gelernte Dateien vereinigt; Sitzungen,
  Wissensquellen-Indizes, Skills nur Fehlendes; `settings.json`: Windows gewinnt, dazu `data.perOs.linux` und `data.pathMap`
  `C:\ ↔ <Einhängepunkt>` + gewählte weitere Laufwerke), Zeiger mit **Anker** `{ uuid, mount, rel, letter, label }`.
  Fehlt der Ordner beim Start, findet `relocateByAnchor` die Partition per UUID (`/dev/disk/by-uuid`, `/proc/self/mounts`) bzw.
  bindet sie still ein; Zeiger und Zuordnung werden nachgezogen (neue Regel vor die alte, max. 3 je Laufwerk).
- **Nur lesbar** (nur Nicht-Windows; NTFS durch Schnellstart/Ruhezustand gesperrt, Schreibtest schlägt fehl): `ResolvedDataDir.readOnlyDir`,
  Forge schreibt in den Standardordner, liest Einstellungen (falls dort keine) und Wissenspunkte (`MemoryStore`-Overlay,
  `MemoryPoint.readOnly = true`, in der Liste und beim Nachlesen (Welle 85, vorher `recall`); Löschen → deutscher Fehler) aus dem gemeinsamen Ordner und vermerkt
  `<Standard>/nachtragen.json { target, since, rules? }`. Erster Start mit schreibbarem Ordner: `mergeLocalInto(since)` trägt nach
  (`since = 0` = Übernahme bei gesperrter Partition → alles).
- **fstab** („Windows-Laufwerk immer einbinden“): `WINDATA_FSTAB_PREVIEW → FstabPlan` (Zeile
  `UUID=<uuid> /mnt/windows ntfs3 uid=<uid>,gid=<gid>,umask=022,windows_names,nofail,x-gvfs-show 0 0`, Befehl zum Kopieren),
  `WINDATA_FSTAB_APPLY` per `pkexec /bin/sh -c <Skript> <uuid> <mp> <zeile>` (Werte vorher geprüft, Sicherung
  `/etc/fstab.forge-sicherung-<Zeit>`, nichts doppelt).
- **Schreiben** (`src/core/fs-atomic.ts`): alle JSON-Dateien atomar (`<datei>.<pid>.<n>.tmp` + rename); lehnt das Dateisystem
  rename über eine vorhandene Datei ab (EPERM/EACCES/EBUSY/EEXIST/EXDEV …), wird kopiert und die tmp-Datei entfernt. UTF-8, LF.

### 3.10 Plattformen Windows / Linux (Linux-Port; `src/core/platform.ts`)
- Ein Ort für Plattform-Unterschiede: `hostPlatform()`, `isWindows()`, `platformLabel()`, Pfadvergleiche `samePath`/`pathStartsWith`/
  `caseKey`/`normPathForCompare` (Windows/macOS ohne Groß/Klein, **Linux exakt**), `pathStyleKey` (Oberfläche: nach Pfad-Stil).
  Ohne Node-Importe, auch im Renderer nutzbar (dort Plattform aus `navigator.userAgent`).
- **Windows-Verhalten bleibt unverändert** (gleiche Texte, gleiche Befehle, gleicher Systemprompt).
- llama-swap: `defaultLlamaSwapPaths(platform, home)` – Ordner `llama-swap` im Benutzerordner (`llama-swap(.exe)` + `config.yaml`). Fehlt das
  Programm dort: Linux/macOS Suche im `PATH`; Windows sucht llama-swap und SearXNG an den Dateinamen (Desktop, Dokumente, Downloads, Benutzerordner,
  Laufwerke; zwei bis drei Ebenen tief) und trägt den Fund ein (`main/programme-suchen.ts`). Ist nur eines der beiden Felder ausgefüllt, wird das
  andere ergänzt, zuerst aus der Nähe des ausgefüllten. Ein llama-swap mit eigener `llama-swap.yaml` geht vor einem mit bloßer
  `config.yaml`; welcher Ordner es ist, sagt ein Hinweis (`IPC.LLAMA_SWAP_FOUND`). Die Merkdatei `programme-gesucht.json` entsteht erst nach einer
  vollständigen Suche und nennt die Laufwerke und nur das, was nicht zu finden war; ein neues Laufwerk wird nachgeholt. Der Serverstart wartet nur auf llama-swap. `DEFAULT_LLAMA_SWAP_EXE/CONFIG` = Werte der laufenden Plattform.
  Windows-Pfade (`C:\…`) aus gemeinsamen Einstellungen werden unter Linux ignoriert (`resolveLlamaSwapPaths`).
- Prozesserkennung (nie zweiten Modellserver starten): Windows `tasklist` (`llama-server.exe`, `llama-swap.exe`), Linux `/proc/<pid>/comm`
  bzw. `cmdline` (`llama-server`, `llama-swap`), macOS `ps`. Linux startet llama-swap `detached` (eigene Prozessgruppe) und stoppt
  mit `SIGTERM` an die Gruppe, nach 5 s `SIGKILL`; Windows wie bisher `taskkill /T /F`.
- SearXNG: `web.searxngAutoStart` (Standard an) und `web.searxngDir` (leer = Ordner `searxng` im Benutzerordner).
  Linux: `venv/bin/python run_searxng.py` oder `python -m searx.webapp` mit `SEARXNG_SETTINGS_PATH=<dir>/settings.yml`.
  „Nicht gefunden“ wird nur einmal pro Programmlauf geloggt.
- Systemprompt `{{platform}}`: Windows → `Windows`, sonst `Linux; run_command nutzt bash: POSIX-Syntax, Pfade mit /, Groß-/Kleinschreibung zählt`.
- Syntaxprüfung C/C++: g++, unter Linux/macOS ersatzweise clang++ (`SyntaxResult.tool` kann `'clang++'` sein).
- Fenster: rahmenlos wie unter Windows (X11 und Wayland), Linux-Fenster-Icon `build/icon.png`, Desktop-Name `forge.desktop`.
- Paketierung: `npm run dist:linux` → AppImage, deb, tar.gz (`electron-builder.yml` → `linux`), Start `scripts/start-linux.sh`,
  Startmenü-Eintrag `npm run shortcut:linux`. Anleitung: `LINUX.md`.
- **Windows-Engine (Welle 16)**: llama-swap wie unter Linux (gleicher Endpoint, Key, Modell-ID `Qwen3.8-27B-lokal`), auch mit einem eigenen
  llama-server-Build. Beim Kaltstart des Modells antwortet `/props` erst nach einigen Sekunden; läuft der Grafikspeicher über, lagert Windows
  still in den RAM aus (alles wird langsamer). Kontextgröße und Tempo trägt Forge nie hart ein, es misst live.
- **iGPU unter Windows** (`src/main/gpu-win.ts`, `gpu-win-wire.ts`): `ui.winIgpu` (Standard an, nur win32 sichtbar). Beim Start und nach
  dem Speichern der Einstellungen (nur gepackte Forge.exe, nicht im E2E-Modus) `%SystemRoot%\System32\reg.exe` ohne Shell:
  `reg query HKCU\Software\Microsoft\DirectX\UserGpuPreferences /v <process.execPath>`; nur wenn `GpuPreference=1;` fehlt
  `reg add … /t REG_SZ /d "GpuPreference=1;" /f` (andere Einträge wie `SwapEffectUpgradeEnable=1;` bleiben) und einmal der Hinweis
  „ab dem nächsten Start“ (Windows-Benachrichtigung). Aus: nur Forges eigene Wahl (`GpuPreference=1`) entfernen (`reg delete … /f`),
  eine andere Wahl des Benutzers bleibt. Fehler von reg.exe werden nur geloggt. Kein `--disable-gpu`.
- **Zuletzt gemessene Kontextgröße** (`src/main/engine-info.ts`): jedes vom Server gelesene n_ctx landet je Plattform+Modell in
  `<Datenordner>/engine-info.json` (`{ contextWindows: { "win32|<modell>": { nCtx, at } } }`, nur bei Änderung geschrieben).
  Rückfall ohne Server-Antwort: Einstellung „Kontextfenster“ → zuletzt gemessen (`ContextWindowSource 'remembered'`, Anzeige
  „zuletzt gemessen“) → `DEFAULT_CONTEXT_WINDOW` („geschätzt“). Gilt für Auftrag (`RunOptions.rememberedContextWindow`/
  `onContextWindowMeasured`), „Verbindung testen“ und Komprimieren.

---

### 3.11 Stichwörter, Absichten und unsichtbare Harness-Teile (`core/prompts/directive-patterns.ts`, `harness-display.ts`)

- **Regeltabelle `RULES`** (rein, ohne Node-Importe; Kern und Oberfläche nutzen sie): je Regel `id`, `group`, `label` (Chip),
  `help`, `examples` (Hilfe + Tests), `re` (auf dem *maskierten* Text) oder `test`, `note` (Hinweis ans Modell), `effects`
  (`readOnly`, `noVerify`, `noTools`, `thinkHard`, `thinkOff`, `readAll`, `focus`, `stagesOn/Off`, `remember`, `learn`, `web`,
  `crawl`), `unless`, `neg` (Verneinung „nicht/kein/ohne“ davor/darin sowie „nicht,“/„nicht mehr/lange/nötig“ direkt
  danach prüfen, Standard an), `highlight`.
  Maskiert (lösen nichts aus): Code-Blöcke, `Backticks`, URLs, Zitate in "…"/„…“, Dateinamen, `#Quelle`, `github:`.
  Absichten: fix/broken, debug, feature, refactor, explain, review, tests, perf, docs, plan, urgent; Antwort: brief, codeOnly,
  lang, table, list; Gespräch (ganze Nachricht): confirm, stop (`noTools`), question. Dazu die Welle-8-Steuerwörter.
- `parseDirectives(text, custom?, { attachments? })` → `Directives` + `fileRefs`. Neue Felder in `Directives`: `noTools`,
  `knowledgeQuestion`, `notes` (Hinweise der Regeln, Tabellen-Reihenfolge, ohne Dubletten), `intents` (Regel-IDs, `custom:<id>`).
- `isSmallTalk(text)`: Floskeln + Wortschatz (normalisiert: Umlaute, gedehnte Buchstaben, Tippfehler Abstand ≤ 1); „ja/ok/weiter“
  sind Bestätigung, kein Smalltalk; „testen/teste nochmal/tests“ sind ein Auftrag (nur das Hauptwort „test“ zählt).
  `isKnowledgeQuestion(text)`: Fragewort-Anfang, kein Projektbezug (Dateien, Bezeichner, „dieser/unser/hier/im Projekt“,
  bestimmter Artikel oder Pronomen irgendwo – „was ist DER Fehler?“, „how does THIS work?“ –, Ausnahme „der Unterschied
  zwischen …“), kein Auftrag; mit 📎-Anhang nie.
- **Wirkung `noTools`** (Smalltalk, Wissensfrage, Abbruch, eigene Regel): Tool-Liste und Systemprompt bleiben **unverändert**
  (KV-Cache); der Harness beantwortet Tool-Aufrufe mit `HARNESS_NO_TOOLS` (ok=false) und beendet den Lauf nach 2 solchen Runden
  mit `incomplete`.
- **Eigene Stichwörter:** `settings.agent.keywordRules: CustomKeywordRule[]` (Standard `[]`; `{ id, enabled, pattern, regex,
  label, note, effect: 'none'|'readOnly'|'noVerify'|'noTools'|'thinkHard' }`), über `RunOptions.keywordRules` an `parseDirectives`.
  Einfaches Muster: Groß/Klein egal, `*` = beliebig, Wortgrenzen an den Enden; ungültige Regex wird ignoriert (UI meldet sie).
- **Stichwörter vom Modell (`core/tools/keyword_rules.ts`, `core/keyword-rules.ts`, `main/keyword-rules.ts`):** Tool
  `keyword_rules` (`kind: 'write'`, `readActions: ['list','test']`, `askInAcceptEdits: true`) mit `action` list | test (`sentence`) |
  add (`pattern`, `note`, `name?`, `effect?`, `regex?`) | update (`id` + Felder, `enabled?`) | remove (`id`). Zugriff über
  `RunOptions.keywords`/`ToolContext.keywords: KeywordRulesApi { list, add, update, remove }` (Fehler = Error mit deutschem Text:
  ungültige Regex, Dublette (gleiches Muster, Leerraum/Groß-Klein egal), leere note, unbekannte Wirkung, max. 200 = `KEYWORD_RULES_MAX`,
  Schema `keywordRules.max(200)`). Main speichert in `settings.agent.keywordRules` und sendet `IPC.SETTINGS_CHANGED` (Payload
  Settings, nur lokale Fenster, nicht Fernzugriff); der Renderer übernimmt sie (`settings.onChanged`), ein offener Einstellungsdialog
  zieht nur `keywordRules` nach. Harness: `callKind(def, args)` – lesende Aktionen gelten als `read`; Plan-Modus erlaubt nur
  list/test (Tool steht in der Plan-Tool-Liste), manual und accept_edits fragen bei add/update/remove nach (`permission_request`
  mit `preview` = lesbare Regel-Vorschau, `path: 'Einstellungen → Stichwörter'`); zählt nicht als Dateiänderung (kein verify-Zwang).
  Eingebaute Regel `keywordRule` („leg ein Stichwort an“, „neues Stichwort“, „merk dir: wenn ich X sage …“, „immer wenn ich X
  schreibe …“) gibt den Hinweis „nutze keyword_rules“ und unterdrückt dabei `remember`.
- **Unsichtbar:** Der Harness-Block hängt wie bisher an der Nutzer-Nachricht (`<Eingabe>\n\n[Harness] Erkannte Stichwörter: …`,
  vor den `[Anhang: …]`-Blöcken) und reine Harness-Nachrichten beginnen mit `[Harness]` – der gespeicherte Verlauf und damit der
  Prompt bleiben byteweise gleich. Nur die Anzeige filtert (`splitUserContent`, `visibleUserText`, `withoutHarness`,
  `isHarnessMessage`; Anhänge werden über ihren Code-Zaun abgegrenzt, `[Harness]` *in* einem Anhang bleibt): Chat, Titel,
  Export, Pfeil-hoch, Bearbeiten/Neu generieren (senden ohne alten Block), Android-App (`mobile/src/lib/harness.ts`, Kopie).
  Lokale Hinweiszeilen der Oberfläche beginnen mit `[Hinweis]` und bleiben sichtbar.
- **Einstellungen (`ui`)**: `showDirectiveChips` (Standard false), `highlightKeywords` (true), `showHarnessMessages` (false).

### 3.12 Qualität am Abschluss (Welle 12a: `core/review/critic.ts`, `core/verify/testguard.ts`, `core/verify/repro.ts`)

Alle drei Bausteine sind einzeln schaltbar (Bench): `RunOptions.criticReview` / `testGuard` / `reproFirst` (im Kern: fehlt = **aus**,
bestehende Tests unverändert), Einstellungen `settings.agent.criticReview` / `testGuard` / `reproFirst` (Standard **an**, je mit Hilfetext).
Im Plan-Modus alle aus. Sie greifen nur im Abschlusszweig nach **grünem** verify (eigenes verify oder Auto-Verify), Reihenfolge
rot→grün-Nachweis → Test-Wächter → Kritiker. Ablehnungen sind Harness-Nachrichten (`[Harness] …`, im Chat unsichtbar) plus
`loop_guard`-Event mit `kind` `repro` | `test_guard` | `critic` (Anzeige als Hinweiszeile). Systemprompt und Tool-Liste bleiben
unverändert (KV-Cache); einzig `verify` hat das optionale Feld `target`.

- **Schnappschüsse:** Vor der ersten Änderung einer Datei (`write_file`/`edit_file`, wie die Sicherung) merkt sich der Lauf den
  Inhalt (≤ 1 MB; `null` = neu angelegt). `FileChange { path, before, after }` = Schnappschuss vs. aktueller Inhalt.
- **Erst reproduzieren (`reproFirst`):** aktiv nur bei Absicht `fix` | `broken` | `debug` (`REPRO_INTENTS`, aus `Directives.intents`),
  nicht bei „ohne verify“/ohne Tools. Hinweis `REPRO_NOTE` (`[Harness] Erst reproduzieren: …`) im Harness-Block der Nutzer-Nachricht.
  Nachweis gilt, wenn (a) `verify target=X` rot war, danach eine Datei geändert wurde und `verify target=X` grün ist, oder (b) das
  volle verify **vor der ersten Datei-Änderung** (`write_file`/`edit_file`; ein vorheriges `run_command` wie „npm test“ zählt nicht) rot
  und nach einer Änderung grün war. Abgelehnt wird nur, wenn das Modell Dateien per `write_file`/`edit_file` geändert hat (eine Frage, bei
  der nur Befehle liefen, braucht keinen Nachweis). Fehlt er nach einer Änderung: Ablehnung
  `reproRejectNote` höchstens `REPRO_MAX_REJECTIONS` (2) Mal, danach Abschluss mit Warnung (`loop_guard repro`).
- **Test-Wächter (`testGuard`):** `parseTestCount(verifyOutput)` (vitest, jest, mocha, pytest, cargo, ctest, go -v) bei jedem
  vollen verify; Baseline = größte Gesamtzahl/wenigste Skips im Lauf. Abgelehnt, wenn das letzte verify weniger Tests oder mehr
  übersprungene zeigt, wenn in Testdateien (`isTestFile`) neue `skip/only/xit/fit/@pytest.mark.skip/#[ignore]/DISABLED_/@Disabled/t.Skip`
  stehen (`xit/fit/xdescribe/fdescribe` nur in JS/TS-Dateien), Testfälle entfernt (nicht, wenn dabei mehr parametrisierte Tests
  `it.each`/`@pytest.mark.parametrize`/`t.Run`/… entstehen – das prüft die Testanzahl) oder `expect/assert` auskommentiert wurden,
  eine Testdatei gelöscht wurde (auch per `run_command` rm/del/git rm/Remove-Item; `mv`/`git mv`/`move` nur, wenn das Ziel kein
  Testpfad ist; nie unter `node_modules`; außer im Lauf selbst angelegte). Zeilenzählende Formate (go -v) liefern bei gekürzter
  Ausgabe keine Zahl; ctest-Skips kommen aus der Liste „The following tests did not run“. Ablehnung zählt wie verify-Ablehnungen (`MAX_REJECTIONS`, dann
  `incomplete`). Verlangt der Benutzer selbst das Löschen/Überspringen von Tests (`userAllowsTestRemoval`), ist der Wächter aus.
- **Kritiker-Runde (`criticReview`):** höchstens `CRITIC_MAX_ROUNDS` (2) je Aufgabe/Etappe, nur wenn der Diff nicht leer ist (nur Befehle
  geändert → keine Runde). In Etappen ist die „Aufgabe“ die Etappe (Gesamtaufgabe nur zur Einordnung, spätere Etappen kein Mangel). Ein zusätzlicher Modellaufruf mit
  gleicher Tool-Liste, Verlauf + Harness-Nachricht `criticPrompt` (`[Harness] Kritiker-Runde n/2`: Aufgabe, Diff ≤ 12 000 Zeichen,
  automatische Auffälligkeiten wie TODO/Platzhalter/große Löschung, fester Prüfauftrag, Antwortformat `KRITIK OK` bzw.
  `KRITIK: MÄNGEL` + Liste), Nachdenken an (bei `thinking: 'adaptive'`), keine Tokens gestreamt (Live-Schritt `critic`).
  `KRITIK OK`, kein Urteil, Tool-Aufruf oder Fehler → Abschluss (nichts wird an den Verlauf gehängt). Befund → Prüfauftrag,
  Antwort (assistant) und `criticFindingNote` (`[Harness] Kritiker-Befund: …`) kommen in den Verlauf, neue Arbeitsrunde.

#### Schon vorher rote Tests zählen nicht gegen den Auftrag (Welle 92: `core/verify/vorher-rot.ts`)

`RunOptions.vorherRot` (`VorherRotQuelle`, fehlt = wie bisher: rot bleibt rot; der Host liefert sie nicht im Plan-Modus und nicht beim
Arbeiten in einer Kopie; verglichen wird nur, wenn es einen Stand vor dem Auftrag gibt – git-Checkpoint oder Ablage). Ablauf im Abschlusszweig, wenn
das letzte **volle** verify des Prüfbefehls rot ist und seither nichts geändert wurde (Auto-Verify oder eigenes verify):
- Forge fragt die Quelle **höchstens einmal je Auftrag**, erst bei der **ersten Ablehnung** (nicht beim ersten roten Prüflauf).
  **Gratis-Fall:** Beginnt der Auftrag auf genau dem Dateibaum, auf dem der letzte endete, und ist dessen Endstand bekannt, kostet
  das keinen Prüflauf. Sonst wird der Stand vor dem Auftrag in eine **Wegwerf-Kopie** ausgepackt (Temp-Ordner, `node_modules` als
  Verknüpfung), der Prüfbefehl läuft dort **einmal**, die Kopie wird gelöscht. Im Projekt entsteht nichts. Auf grünen Projekten
  und bei Aufträgen, die grün enden: kein zusätzlicher Prüflauf, kein zusätzlicher Modellaufruf.
- **Urteil „nur vorher rot“** (`nurVorherRot`) nur, wenn alles gilt: der Stand vorher nennt Tests beim Namen, hat eine Zusammenfassung
  und war höchstens zur Hälfte rot; jeder jetzt rote Test war vorher mit **derselben ersten Fehlerzeile** rot; die Zusammenfassung
  zählt genau die genannten Tests; kein grüner Test fehlt; es gibt **keine Fehlerzeile, die es vorher nicht gab**; die Ausgabe ist
  ungekürzt. Sonst: rot bleibt rot (fehlt der Kopie z. B. eine ignorierte `.env`, greift nichts).
- **Kein Vergleich** (Gegenprobe; dann auch kein Prüflauf in einer Kopie), wenn der rote Test verhindert haben kann, dass der Rest
  überhaupt lief (`vergleichbar`): Schalter „beim ersten Fehler aufhören“ (`-x`, `--maxfail`, `--bail`, `-failfast`; pytest meldet
  „stopping after …“) oder eine Kette `a && b`, deren letzter Teil nicht nach einem Testlauf aussieht – geprüft am Prüfbefehl und an
  den Befehlszeilen, die npm in der Ausgabe nennt. Ebenso, wenn in **diesem** Auftrag bei einem vollen verify schon weniger Tests rot
  waren als jetzt (oder es grün war): das Rot ist dann im Auftrag entstanden, auch wenn die Kopie (z. B. ohne ignorierte Datei) es
  genauso zeigt. Nennt der Prüfbefehl den Projektordner mit festem Pfad, liefe er in der Kopie gegen den Stand von jetzt – kein Vergleich.
- **Stopp** wirkt sofort: der Auftrag wartet nicht auf die Quelle, sie räumt ihre Kopie im Hintergrund weg (nicht blockierend).
- Bei „nur vorher rot“ läuft der Abschluss wie nach grünem verify (`done.verifyGreen = true`), davor steht einmal ein sichtbarer
  Vermerk im Verlauf (hinten angehängt): „Prüfbefehl: 2 Tests waren schon vor diesem Auftrag rot …“. Ist daneben Neues rot,
  nennt die Ablehnung die schon vorher roten Tests als Tatsache („Schon vor diesem Auftrag rot …“).
- Am Ende meldet der Auftrag der Quelle den Stand (`merken`): rote Tests nur, wenn sie nicht von diesem Auftrag stammen. Endet ein
  Auftrag mit eigenen Änderungen ohne solchen Stand, vergleicht Forge in diesem Ordner nicht mehr, bis dort ein Auftrag grün endet
  (was dort rot ist, kann von Forge stammen). Alles nur im Arbeitsspeicher. Der Host gibt die Quelle jedem Auftrag mit, der Dateien
  ändern darf (nicht Plan-Modus, nicht Arbeit in einer Kopie) – auch wenn es für ihn keinen Stand gibt: dann meldet er nur sein Ende.

### 3.13 Denkweise und Notizblock (Welle 12b: `core/prompts/effort.ts`, `core/review/reflection.ts`, `core/tools/notes.ts`)

Einzeln schaltbar: `RunOptions.effortHints` / `reflection` / `notes` (im Kern: fehlt = **aus**), Einstellungen
`settings.agent.effortHints` / `reflection` / `notes` (Standard **an**, je mit Hilfetext). **KV-Cache:** Systemprompt, Tool-Liste und
`reasoning_effort` (rendert das Template in den Systemprompt) bleiben in allen Anfragen einer Sitzung gleich; pro Runde ändern sich nur
das Request-Feld `chat_template_kwargs.enable_thinking` (Welle 13b: kein Denk-Budget je Runde mehr – das Budget gibt der Server vor bzw.
`ModelConfig.reasoningBudget`, wenn ausdrücklich gesetzt). Alle Hinweise sind Harness-Text (`[Harness] …`, im Chat unsichtbar).

- **Schwierigkeit (`effortHints`, nur wenn `thinking !== 'off'`, Tools erlaubt und nicht im Plan-Modus):** `estimateDifficulty({ intents, files, userInput })`
  → `leicht | mittel | schwer` (Punkte: debug 3, fix/broken/perf/refactor/feature 1; ≥ 3 Dateien 2, 2 Dateien 1; ≥ 3 Listenpunkte
  oder > 500 Zeichen 1; ≥ 3 schwer, ≥ 1 mittel; 0 Punkte → leicht bei Antwort-Absicht oder < 200 Zeichen). Dateien = Datei-Verweise/
  Anhänge bzw. Dateien der Etappe. `effortNote` (`[Harness] Denkaufwand: niedrig|hoch …`, leer bei mittel) steht im Harness-Block der
  Nutzer-Nachricht bzw. im Etappen-Hinweis; `loop_guard effort` (nicht bei mittel). leicht → Welle 13b: kein eigenes Budget,
  nur `(Reasoning effort: low)` im Hinweis (Template-Schalter bleibt gleich → KV-Cache). schwer → bei `thinking: 'adaptive'` nach jedem roten verify
  wieder nachdenken. Nach `EFFORT_ESCALATE_RED_STREAK` (2) roten vollen verify in Folge (und jedem weiteren Vielfachen): Nachricht
  `escalateNote` (`[Harness] Denkaufwand für diese Runde: sehr hoch (Reasoning effort: xhigh) …`), Nachdenken an, Schwierigkeit ab jetzt
  schwer, `loop_guard effort`. Grünes verify setzt die Serie zurück.
- **Reflexion (`reflection`, nicht im Plan-Modus):** Nach jedem roten vollen verify (eigenes oder Auto-Verify) folgt `REFLECT_REQUEST`
  (`[Harness] Reflexion: … Hypothese: / Beleg: / Änderung:`) nach den Fehlerstellen. Antworten danach werden mit `parseReflection`
  (Antworttext + Denktext, alle drei Zeilen nötig, DE/EN, Markdown egal) gelesen. Fehlen sie, werden `write_file`/`edit_file` dieser
  Antwort **einmal je rotem verify** nicht ausgeführt (Tool-Ergebnis `REFLECT_MISSING`, `ok:false`, vor jeder Rückfrage, `loop_guard
  reflection`); Aufrufe in derselben Antwort wie das rote verify sind ausgenommen. Will das Modell danach abschließen, ohne seitdem etwas
  geändert zu haben, wird das einmal abgelehnt (`REFLECT_HELD_FINISH`, zählt wie eine verify-Ablehnung) – sonst endete der Lauf als
  Erfolg, obwohl die zurückgehaltene Änderung nie geschrieben wurde. Gleicht eine Hypothese (`sameHypothesis`: Jaccard
  der Wortmengen ≥ 0.6) einer früheren seit dem letzten grünen verify, folgt `repeatedHypothesisNote` (`[Harness] Schleifen-Wächter:
  Gleiche Hypothese …`), Nachdenken an, `loop_guard hypothesis`. Reihenfolge der Harness-Nachrichten nach verify: Fehlerstellen →
  Reflexion → Denkaufwand → gleiche Hypothese → „Derselbe Fehler zum 3. Mal“.
- **Notizblock (`notes`):** Tool `notes` (3.3). Text lebt nur im Lauf (Speicher), Event `{ type: 'notes', runId, text }` bei jeder
  Änderung (Anzeige: aufklappbar in der Etappen-Karte `TaskList`, auch ohne Etappen). Jede Etappe bekommt `notesBlock(text, 'aus früheren
  Etappen')` (`[Harness] Notizblock (…):`) im Etappen-Hinweis; nach jeder Kompression wird ein aktueller Notizblock-Hinweis angehängt
  (frühere werden entfernt).

### 3.14 Schneller prüfen, Code finden, aus Fehlern lernen (Welle 12c: `core/verify/tiers.ts`, `core/context/repomap.ts`, `core/tools/find_symbol.ts`, `core/memory/fingerprint.ts`)

Einzeln schaltbar: `RunOptions.tieredVerify` / `repoMap` / `knownFixes` (im Kern: fehlt = **aus**), Einstellungen
`settings.agent.tieredVerify` / `repoMap` / `knownFixes` (Standard **an**, je mit Hilfetext), Bench `--off tieredVerify,repoMap,knownFixes`.
Systemprompt unverändert; die Tool-Liste ändert sich nur über die Einstellung `repoMap` (je Sitzung fest). Hinweise sind Harness-Text.

- **Gestufte Prüfung (`tieredVerify`, nicht im Plan-Modus/„ohne verify“):** Ruft das **Modell** `verify` (ohne `target`) nach
  Änderungen auf (`write_file`/`edit_file` seit der letzten Schnellprüfung), baut `detectTiers(cwd, verifyCommand, geänderteDateien)`
  Schnellstufen: (1) Typecheck/Lint – `tsc --noEmit -p <tsconfig> --pretty false`, `eslint <dateien>`, `mypy`/`ruff check`/`flake8 <dateien>`,
  `cargo check --quiet`, `go vet <pakete>`; (2) betroffene Tests – `vitest run <tests> --passWithNoTests`, `jest <tests> --passWithNoTests`,
  `mocha`, `node --test`, `pytest -q <tests>` (Exit 5 = grün), `go test <pakete>`; höchstens `TIER_MAX_TEST_FILES` (12) Testdateien.
  **Nur Werkzeuge, die das volle verify selbst ausführt** (Text des Prüfbefehls inkl. aufgerufener npm-Skripte, `expandVerifyText`),
  JS-Werkzeuge nur, wenn sie in `node_modules` liegen (`node "node_modules/…"`, nie npx/Netz). `forge.json.tiers` ersetzt die Erkennung.
  Lint/Typecheck je Datei (eslint, mypy, ruff, flake8) nur für Dateien innerhalb der Zielpfade, die das volle verify dem Werkzeug gibt
  (`toolTargets`, z. B. `eslint src`). Fehlt ein Werkzeug (`toolMissing`: exit 127/9009, „No module named …“, „command not found“,
  cmd.exe-Meldung), wird die Stufe ausgelassen statt rot; lief keine Stufe, gilt gleich das volle verify.
  Betroffene Tests (`affectedTests`): geänderte Testdateien, Testdateien mit gleichem Stamm (`foo.ts` → `foo.test.ts`, `test_foo.py`)
  und Testdateien, die die Datei importieren. Pfade relativ mit `/`, in doppelten Anführungszeichen (cmd.exe und bash).
  Ausführung `runTiers`: erste rote Stufe → Ausgabe `VERIFY ROT (Stufe i/n: <label>, exit N)` + Befehlsausgabe + Hinweis „volles verify
  übersprungen“; zählt als **rotes verify** (`verify_result` ok:false, Fehlerstellen, Reflexion, Lernspeicher), aber ohne Testanzahl und
  ohne rot→grün-Nachweis. Alle grün → `VERIFY STUFEN GRÜN: <label> ✓ (… s), …` + Hinweis; zählt **nicht** als verify (kein
  `verify_result`), das volle verify läuft beim Abschluss (Auto-Verify) oder beim nächsten `verify` ohne weitere Änderung. Ohne
  Auto-Verify lautet der Ablehnungs-Stand „nur die Schnellprüfung ist grün, das volle verify fehlt noch“. `loop_guard tiered` bei jeder
  Schnellprüfung. Keine passende Stufe → sofort volles verify.
- **Repo-Karte (`repoMap`):** `getRepoMap(cwd)` – Symbolindex aus dem Umriss (`outline.ts`, `symbolFromSignature`: ts/js, py, c/c++/java/cs/kt,
  rust, go; Welle 89: Modifizierer und Annotationen vor `class/struct/interface/enum`, Kotlin `fun name(`, TypeScript
  `const Name = memo(`/`forwardRef(`, gleich in `symbol-range.ts`, dort auch Kotlin-Funktionen mit Empfänger; das Blockende zählt erst am
  Zeilenende, damit zerlegte Parameter `({ a }) => {` nicht als Rumpf gelten), höchstens `REPOMAP_MAX_FILES` (4000) Quelldateien ≤ 512 KB, ohne `node_modules/.git/dist/build/target/venv/…`. Einmal je
  Projektordner im Prozess gebaut, `refresh()` liest nur Dateien mit geänderter Größe/Änderungszeit oder nach `write_file`/`edit_file`
  (`markRepoFileDirty`) neu, entfernt gelöschte. Kompakte Karte `repoMapBlock` (Dateien nach Verweisen anderer Dateien auf ihre
  Top-Level-Symbole, je Datei bis 8 Namen, ≤ `REPOMAP_MAX_CHARS` 3000 Zeichen) steht ab `REPOMAP_MIN_FILES` (25) Quelldateien in der
  Kontext-Nachricht `[Harness] Kontext für diesen Lauf` (nicht bei Smalltalk/ohne Tools). Tool `find_symbol` (3.3).
- **Gewinner-Gedanke (`reflectionLearn`, nur mit `reflection` und Gedächtnis; Einstellung `settings.agent.reflectionLearn`, Standard an):** *(Welle 85: entfallen - Forge lernt nicht mehr von selbst, siehe „Arbeitsstand statt selbsttätigem Lernen“)*
  Jede gelesene Reflexion (Hypothese/Beleg/Änderung) wird mit `errorKey` des roten verify, auf das sie antwortet, mitgeschrieben. Wird verify
  danach grün (rot → Änderung → grün), ist die letzte Reflexion der Gewinner, frühere mit gleichem Fingerabdruck und anderer Hypothese sind
  falsche Fährten (`src/core/memory/reflection-learn.ts`). Statt `learnFromFix` (kein Modellaufruf) entsteht `memory.remember` mit Titel
  „<Fehlerbild>: Ursache war <Hypothese>“, Text `Symptom:/Gewinner-Hypothese:/Beleg:/Änderung:/Nicht die Ursache war:/Dateien:/Fehlerkern:`,
  Tags Sprache, Projekttyp, `compiler`, `fehler:<key>`, `reflexion`, `fingerprint:<key>`. Gleicher Fingerabdruck → vorhandener Punkt (auch
  von `learnFromFix`) wird unter seinem Titel aktualisiert, falsche Fährten werden vereinigt. Event `memory`, Titel in FORGE.md. Ein
  `knownFixes`-Treffer auf einen Reflexions-Punkt liefert „Prüfe zuerst: <Hypothese> …; Nicht die Ursache war damals: …“.
- **Bekannte Lösung (`knownFixes`, nur mit Gedächtnis, nicht im Plan-Modus):** Bei jedem roten verify (auch Auto-Verify und rote
  Schnellstufe) bildet `errorFingerprints(output)` bis zu drei normalisierte Fehlerkerne (ohne Pfade, Dateinamen, Zeilen/Spalten; der
  erste = `coreErrorText`, Schlüssel = `errorKey` wie `learnFromFix`). *(Welle 85: nur noch der genaue Treffer, Text als Tatsache - siehe unten.)* `findKnownFix` sucht in `memory.list()` unter den gelernten Fixes
  (Tag `compiler`): exakt über Tag `fehler:<key>`, sonst den ähnlichsten gespeicherten „Fehlerkern:“ (Jaccard ≥ 0.75); gleicher
  Projektordner vor allgemein, neuere zuerst; jeder Punkt höchstens einmal je Lauf. Treffer → Harness-Nachricht `knownFixNote`
  (`[Harness] Bekannte Lösung: Derselbe Fehler („…“) wurde am TT.MM.JJJJ schon einmal behoben. Gelernte Lösung: …`) direkt nach den
  Fehlerstellen, `loop_guard known_fix` (detail = Titel). Reihenfolge nach verify: Fehlerstellen → Bekannte Lösung → Reflexion →
  Denkaufwand → gleiche Hypothese → „Derselbe Fehler zum 3. Mal“.

### 3.15 git-Checkpoints und Messen (Welle 12d: `core/git/checkpoint.ts`, `main/git-checkpoints.ts`, `scripts/bench-forge.mjs`)

Einstellung `settings.agent.gitCheckpoints` (Standard **an**, Hilfetext im Tab „Qualität“). Läuft komplett im Main-Prozess (`runs.ts`),
der Agent-Kern, Systemprompt und Tool-Liste bleiben unberührt (kein Einfluss auf den KV-Cache, kein Modellaufruf). Nie fatal, **nie push**.

- **Voraussetzung:** Projektordner liegt in einem git-Repo (`git rev-parse --is-inside-work-tree`) und ist dort **nicht** ignoriert
  (`git check-ignore -q .`; z. B. `bench-out/` im Forge-Repo → kein Checkpoint). Nicht im Plan-Modus. git fehlt / Fehler / länger als
  `GIT_TIMEOUT_MS` (30 s) je Aufruf → kein Checkpoint, Lauf normal.
- **Vor dem Lauf** (`beginCheckpoint`, wird abgewartet): Schnappschuss des ganzen Arbeitsbaums inkl. unversionierter, nicht ignorierter
  Dateien über einen **temporären Index** (Kopie des echten, `GIT_INDEX_FILE`; `add -A`, `write-tree`, `commit-tree` mit Elternteil HEAD und
  Identität „Forge“). Branch, Index (Staging) und Arbeitsbaum des Benutzers bleiben unverändert. Ref `refs/forge/<runId>`
  (`GIT_REF_PREFIX`); nur die neuesten `GIT_KEEP_REFS` (20) bleiben.
- **Beim Laufende** (`finishCheckpoint`, im Hintergrund; `RUN_CHANGES` wartet darauf): zweiter Schnappschuss (Elternteil = vorher), Ref zeigt
  darauf. `files` = `git diff --name-status --no-renames vorher nachher` (`created`/`modified`/`deleted`, Pfade relativ zur Repo-Wurzel;
  enthält auch Änderungen durch Befehle oder von Hand). **Commit-Vorschlag** `suggestion` nur bei `done.status === 'success'` und
  `verifyGreen` mit mindestens einer Datei: Betreff = erste Zeile der Aufgabe (ohne `/befehl`-Zeilen, ≤ 60 Zeichen), dann Dateiliste
  (≤ 20) und „Geprüft: verify grün (Forge)“ – ohne Modellaufruf.
- **Nach einem Absturz** (Welle 86, `GitCheckpointStore.startup()` beim Forge-Start): Checkpoints ohne Stand danach (nicht laufend, nicht
  zurückgesetzt, nicht committet) werden abgeschlossen – Schnappschuss vom Stand beim Start, ohne Commit-Vorschlag. Damit geht
  „Über git zurücksetzen“ auch für einen abgebrochenen Auftrag. Nur wenn seither nichts erkennbar Fremdes dazukam: kein später begonnener Auftrag im selben Ordner, HEAD und Zweig wie vor dem Lauf. Sonst bleibt der Rückweg gesperrt wie bisher (der Stand JETZT enthielte fremde Arbeit, „Zurücksetzen“ nähme sie mit). Kopien (Sandkasten, `SandboxStore.startup()`): eine offene Kopie räumt
  Forge nach `SANDBOX_MAX_AGE_DAYS` (14) nur weg, wenn sie leer ist (Endstand bekannt und keine Datei geändert, oder Ordner fehlt);
  Kopien mit Änderungen bleiben in jedem Alter. Das Fenster „Änderungen“ zeigt bei einer offenen Kopie Dateizahl und Alter (`kopieAlter`).
  Welle 89: Eine Kopie gehört zu einem Chat (`SandboxInfo.sessionId`, `cwd`). Hat der Chat für denselben Projektordner eine offene Kopie,
  arbeitet der nächste Auftrag dort weiter (`SandboxStore.fortsetzen`, `beginSandboxRun`) - gleich, was Schalter, Einstellung oder Modus
  sagen, auch nach einem Neustart und aus der App. Es bleibt bei einem Ordner, einem Ausgangsstand und EINEM Gesamtunterschied; für den
  Folgeauftrag liegt nur ein Verweis `<Daten>/sandbox/<runId>.json = { kopie }` da, `SandboxInfo.laeufe` nennt ihn. Übernehmen und
  Verwerfen gehen von jedem dieser Aufträge aus und sind gesperrt, solange einer von ihnen läuft; der alte Endstand wird beim Fortsetzen
  vergessen (nie einen veralteten Stand übernehmen), fehlt er, bildet Übernehmen ihn nach. Im Chat steht bei jedem Auftrag in einer Kopie
  ein Hinweis mit beiden Ordnern (`kopieHinweis`). Der Auftrag darf in seiner Kopie lesen und schreiben, obwohl sie im Datenordner liegt
  (`satzFuer(…, { offen })`). Schnappschüsse (`indexKopie`): die Index-Kopie bekommt die Zeit des echten Index, sonst hielte git eine
  gleich lange Änderung in derselben Sekunde für unverändert. Übernehmen bildet den Endstand immer noch einmal aus dem Ordner der Kopie
  (er wird danach entfernt): auch was sich nach dem Laufende dort geändert hat, kommt an. Das Aufräumen alter leerer Kopien beim Start
  läuft über dieselbe Sperre wie Verwerfen und lässt eine Kopie stehen, in die sich ein Folgeauftrag gesetzt hat.
- **Ordner ohne eigenes Repository (Welle 91, `core/git/ablage.ts`, `beginOhneRepo`, `test/w91-rueckweg-ohne-git.test.ts`):** Bisher gab es
  dort keinen Schnappschuss – was ein Befehl löschte oder überschrieb, war weg. Jetzt liegt der Stand in einer Ablage im Forge-Datenordner:
  `<Daten>/schnappschuesse/<Prüfsumme des Ordnerpfads>` ist ein git-Ordner (`GIT_DIR`), der Projektordner nur Arbeitsordner
  (`GIT_WORK_TREE`); im Projekt entsteht nichts (kein `.git`). Gilt auch für Ordner, die ein größeres Repository per `.gitignore`
  ausschließt. `GitRunInfo.ablage` nennt die Ablage; Ablauf, Konflikterkennung und Zurücksetzen sind dieselben Funktionen wie bei
  git-Projekten (`finishCheckpoint`, `markConflicts`, `undoCheckpoint` über `lauf(info)`): gelöschte und überschriebene Dateien kommen
  zurück, neu angelegte werden gelöscht, nach dem Auftrag vom Benutzer Geändertes bleibt. Kein Commit-Vorschlag. Die Ablage ist von den
  git-Einstellungen des Benutzers abgeschirmt (`GIT_CONFIG_GLOBAL`/`NOSYSTEM`, `core.autocrlf=false`, `info/attributes` hebt jede
  `.gitattributes` im Ordner auf): Inhalte kommen Byte für Byte zurück, git startet keine Filter-Programme. **Grenzen** (`types.ts`):
  Forge geht den Ordner selbst durch (`sammle`, nur Namen und Größen) und gibt git die Dateiliste (`update-index --stdin`, unveränderte
  Dateien liest git nicht neu). Mehr als `ABLAGE_MAX_DATEIEN` (20 000) Dateien, mehr als `ABLAGE_MAX_BYTES` (200 MB) oder länger als
  `ABLAGE_MAX_MS` (8 s) → kein Stand; Dateien über `ABLAGE_MAX_DATEI_BYTES` (10 MB), Verknüpfungen (auch Junctions – nie verfolgt), nicht
  lesbare Dateien und die Ordner `.git/.hg/.svn`, `node_modules`, `.venv`, `venv`, `__pycache__`, Werkzeug-Caches sowie
  `dist/build/out/target/obj` neben einer Projektdatei (`package.json`, `Cargo.toml`, `CMakeLists.txt` …) bleiben draußen und stehen in
  `GitRunInfo.ausgelassen` (höchstens 30 beim Namen, Rest als Zahl). Nie ein Stand für Laufwerkswurzel, Benutzerordner (oder darüber)
  und den Forge-Datenordner (`ortErlaubt`). **Begrenzen und aufräumen:** je Ablage die Stände der letzten `GIT_KEEP_REFS` Aufträge;
  `git gc --prune=1.hour.ago` höchstens alle 3 Tage nach einem Auftrag (`ablagePflegen`, niemand wartet darauf); beim Forge-Start
  entfernt `ablagenAufraeumen` Ablagen, die `ABLAGE_MAX_TAGE` (30) Tage unbenutzt sind, und alle über die neuesten `ABLAGE_MAX_ORDNER`
  (20) hinaus. **Kein Stand:** der Grund (`KeinStandGrund`: `git-fehlt`, `ort`, `zu-viele`, `zu-gross`, `zu-langsam`, `fehler`) liegt
  als `{ kein }` in `<Daten>/git-checkpoints/<runId>.json` und kommt als `RunChanges.ohneStand` ins Fenster „Änderungen“ (ein Satz,
  `ohneStandText`) – nie in den Chat, keine Rückfrage. Der Abschnitt steht bei Ordnern ohne eigenes git immer im Fenster (auch wenn nur
  ein Befehl etwas geändert hat), mit „Auf den Stand vor dem Auftrag zurücksetzen …“ statt „Über git zurücksetzen …“ und der Zeile
  „Nicht im gemerkten Stand …“ (`ausgelassenText`). Doktor: die git-Zeile sagt, dass ohne git nichts zurückholbar ist, was ein Befehl
  löscht. **Projekte mit eigenem Repository** bleiben beim bisherigen Weg (Ref im eigenen `.git`): Eine zweite Ablage außerhalb hieße,
  jeden Inhalt ein zweites Mal zu lesen und zu speichern (Zeit vor jedem Auftrag, Platz bis zur Projektgröße), und schützte nur vor
  dem Löschen von `.git` selbst – dann fehlt ohnehin die Geschichte, die Forge nicht ersetzen kann. Deshalb weggelassen.
- **Ordner ohne eigenes Repository, Gegenprobe (Welle 91, `test/w91-rueckweg-gegenprobe.test.ts`):** (a) Der Stand danach hält sich an
  den Stand davor (`Vorher`, `vorherLesen`): Alles, was der Stand vor dem Auftrag ausließ, steht ohne Obergrenze in der Nachricht
  seines Commits (Zeile `forge-ausgelassen: [...]`) und bleibt auch danach draußen – eine zu große Datei, die ein Befehl verkleinert,
  oder ein Bauordner, dessen Projektdatei der Auftrag löscht, galt sonst als „neu angelegt“ und das Zurücksetzen löschte sie. Was
  vorher drin war, bleibt drin (Datei wächst über die Einzelgrenze, Auftrag legt eine Projektdatei neben „build“ an) und gilt nicht
  mehr als „gelöscht“. (b) Legt der Auftrag mehr an, als ein Stand fassen darf (`zu-viele`, `zu-gross`), vergleicht der Stand danach
  nur die Dateien von vorher (`GitRunInfo.nurVorher`): Gelöschtes und Überschriebenes kommt zurück, neu Angelegtes steht nicht in der
  Liste und bleibt liegen; das Fenster „Änderungen“ sagt es in einem Satz. (c) `markConflicts`/`undoCheckpoint` rufen git in Teilen
  auf (`inTeilen`, 20.000 Zeichen): Löschte ein Befehl Tausende Dateien, passten die Pfade nicht in eine Befehlszeile (Windows 32.767
  Zeichen) und nichts kam zurück – gilt auch für git-Projekte. (d) Viele neue Dateien nimmt das Merken in Teilen von 1000 auf
  (`ABLAGE_TEIL`): Reicht die Zeit beim ersten Stand eines großen Ordners nicht, macht der nächste Auftrag dort weiter, statt jedes
  Mal von vorn anzufangen.
- **Stand neben der Modellanfrage (Welle 91, `test/w91-stand-spaeter.test.ts`, `test/w91-stand-agent.test.ts`):** `runs.ts` wartet
  nicht mehr auf `GitCheckpointStore.begin()`, bevor die Anfrage hinausgeht (bei Ordnern ohne Repository hieß das: ganzen Ordner
  durchgehen und git rund achtmal starten, bis zu `ABLAGE_MAX_MS`). Der Stand beginnt, sobald die erste Anfrage zusammengestellt ist
  (Ereignis `context_stats` mit `pendingCache`), spätestens beim ersten ändernden Schritt. Der Agent wartet einmal je Auftrag über
  `RunOptions.vorAenderung` darauf – vor jedem Werkzeug der Art `write` oder `exec` (Schreib-Werkzeuge, `run_command`, `verify`,
  `run_background`), vor jedem MCP-Aufruf (auch „lesend“ gemeldeten), vor einem `beforeCommand`-Hook und vor der letzten Prüfung.
  Lesen und Web warten nicht; ein Stopp beendet das Warten sofort, der Schritt läuft dann nicht mehr. Gilt gleich für Projekte mit
  eigenem Repository (derselbe Speicher). Im Speicher läuft je Ordner immer nur ein Schritt (`nacheinander`): `finish()` reiht sich
  hinter den Stand desselben Auftrags (sehr kurzer Auftrag ohne Werkzeug, Stopp, Fehler → Stand danach ohne Änderungen), der Stand
  eines Folgeauftrags hinter den Abschluss des vorigen (kein Streit um den Index der Ablage). Plan-Modus und Kopie beginnen wie bisher
  keinen Stand. Während der Stand noch entsteht, liefert `get()` nichts (das Fenster „Änderungen“ wartet nicht darauf).
  **Frist nach „kein Stand“** (`pauseLesen`/`pauseMerken`, `test/w91-stand-pause.test.ts`): Bei `zu-viele`, `zu-gross`, `zu-langsam`
  schreibt Forge `forge-pause.json` in die Ablage (Grund, Zahl der Fehlversuche in Folge, Zeitpunkt). Bis dahin geht `beginOhneRepo`
  den Ordner nicht durch und meldet den gemerkten Grund samt `neuAb` (`RunChanges.ohneStandNeuAb`; der Satz im Fenster „Änderungen“
  nennt dann, dass der Grund von einem früheren Auftrag stammt und ab wann neu geprüft wird). Frist: `ABLAGE_PAUSE_MS` (10 min), je
  Fehlversuch doppelt, höchstens `ABLAGE_PAUSE_MAX_MS` (6 h). `zu-langsam` darf einmal sofort wieder (der Ordner ist dann schon einmal
  gelesen); stand beim Aufnehmen in Teilen (`ablageBaum`, je 1000 Dateien) mindestens ein Teil neu fest in der Ablage (`weiter`), gibt
  es keine Frist und die Zählung beginnt neu. Ein gelungener Stand löscht den Merker; liegt der Zeitpunkt weiter weg als die längste
  Frist (verstellte Uhr), gilt er nicht. `fehler`, `git-fehlt`, `ort` werden nicht gemerkt. **Messung** (Mock-Server, erfundener Ordner
  ohne Repository, 15 000 Dateien, Linux; `FORGE_MESSEN=1`), Zeit bis zur Modellanfrage: erster Auftrag 2264–2573 ms → 109–148 ms,
  weitere Aufträge 583–675 ms → 94–166 ms (ganz ohne Stand 107–142 ms). 21 000 Dateien (über der Grenze), Auftrag mit einem
  Schreib-Schritt: 675–895 ms → 145–152 ms, solange die Frist läuft.
  **Gegenprobe** (`test/w91-stand-gegenprobe-agent.test.ts`, `test/w91-stand-gegenprobe-lauf.test.ts`): MCP-Aufruf (schreibend und
  „lesend“ gemeldet), `verify` des Modells und mehrere ändernde Schritte in einer Antwort warten; ein Stand, der scheitert, hält nichts
  auf; Stopp während des Wartens vor einem Hook lässt weder Hook noch Befehl laufen. Mit dem echten Speicher und künstlich langsamem
  Stand (mit und ohne Repository): Befehl löscht/legt an → Zurücksetzen bringt alles zurück; Stopp während des Wartens und sofort ein
  zweiter Auftrag → getrennte Stände; nur gelesen → Abschluss wartet auf den Stand. Kein Fehler gefunden.
- **Anzeige:** `RunChanges.git?: GitRunInfo` (Antwort von `RUN_CHANGES`/`RUN_UNDO`), Konflikt je Datei (`markConflicts`: aktueller Inhalt per
  `git hash-object` ≠ Stand nachher). Panel „Änderungen“ → Abschnitt „git-Checkpoint“ (`GitSection`): Dateiliste, bearbeitbarer
  Commit-Vorschlag + „Commit erstellen“, „Über git zurücksetzen …“ (mit Bestätigung).
- **Commit** (`RUN_GIT_COMMIT {runId, message}` → `RunChanges`): `git add -A -- <Dateien des Laufs>` und `git commit --only -- <Dateien>`
  mit der Identität des Benutzers (Hooks laufen); andere vorgemerkte Dateien bleiben vorgemerkt. Ist inzwischen ein anderer Branch (oder ein
  losgelöster HEAD) ausgecheckt als beim Laufstart (`GitRunInfo.branch`), wird nicht committet (deutsche Meldung) – nie auf fremde Branches. Vorher unversionierte, im Lauf gelöschte
  Dateien werden ausgelassen. Fehlende Identität/„nichts zu committen“/Hook → deutsche Meldung (`gitErrorText`). Nie push.
- **Zurücksetzen** (`RUN_GIT_UNDO runId` → `RunChanges`): `git restore --source=<vorher> --worktree` für geänderte/gelöschte Dateien,
  neu angelegte löschen (nur innerhalb der Repo-Wurzel, auch nach Auflösen von Links). Konflikt-Dateien bleiben unangetastet; alles
  Konflikt → Fehler. Nicht nach einem Commit (dann `git revert`), nicht während der Lauf aktiv ist. Unabhängig von „Rückgängig“ (Sicherungen).
- Stand je Lauf: `<Daten>/git-checkpoints/<runId>.json` (die letzten 50).

**Messen (`npm run bench`, `scripts/bench-forge.mjs`):** `BENCH_SWITCHES` = alle Welle-12-Schalter (`criticReview`, `testGuard`,
`reproFirst`, `effortHints`, `reflection`, `notes`, `tieredVerify`, `repoMap`, `knownFixes`, `gitCheckpoints`); `--off a,b` schaltet sie
für einen Lauf aus. `--compare [liste]` (oder `npm run bench:vergleich -- --task <ordner>`) läuft nacheinander „alle an“ und je eine Variante
„ohne <schalter>“ (ohne Liste: `COMPARE_DEFAULT` = alle außer `gitCheckpoints`), `--repeat N` wiederholt jede Variante mit Seed+i.
Ergebnis: Tabelle (bestanden Ø, Δ zu „alle an“, fertig, verify-Runden, Dauer, Tokens, Fehler) auf der Konsole und als
`bench-out/vergleich-<task>-<zeit>.md`; jede Einzelmessung in `results.jsonl` mit `variant`. Nie parallel (GPU-Regel).

**Messreihe (Welle 92, Schritt 21: `npm run messen` = `node scripts/bench-forge.mjs --reihe`, `scripts/bench-reihe.mjs`, `docs/messreihe.md`):**
- **Aufgaben:** jeder Ordner `bench-tasks/<name>/` mit `aufgabe.json` (`titel`, `art` falle|kontrolle|lang, `falle`, `auftrag`, `verify`,
  `zeitlimitSec`, `typischSec`, optional `pakete`, `agent`, `kuerzenAbToken`, `seedBesteht`, `mockOhneVerify`), `seed/`, `pruefer.mjs`,
  `loesung/`, `falsch/`. 16 Stück: 12 Fallen (`f01`–`f12`), 3 Kontrollen in TypeScript (`k01`–`k03`), 1 lange (`l01`, senkt
  `agent.compressThresholdPct` auf rund `kuerzenAbToken` des Fensters; der Server wird nie neu gestartet). `kernel_multi` (ohne
  `aufgabe.json`) bleibt für `--task`. `.gitattributes`: `bench-tasks/** -text` (CRLF und Latin-1 gehören zur Aufgabe).
- **Schalter:** `--reihe`, `--label <name>` (Standard `vorher`), `--repeat` (in der Reihe Standard 3), `--nur a,b`, `--neu`, `--off`, `--mock`.
- **Ablauf:** Plan vor dem ersten Lauf (Wiederholung für Wiederholung alle Aufgaben), Dauer vorab in Worten (gemessene Dauer derselben
  Aufgabe, sonst `typischSec`; höchstens = Zeitlimits), dann Lauf für Lauf durch die echte App (`starteForge`, nie parallel, eigener
  Datenordner je Lauf, Auftrag wörtlich aus `aufgabe.json`). Mit Modell: Adresse und Modellangaben aus den Einstellungen des Benutzers
  (ohne Schlüssel), vorher eine Anfrage, ob der Server antwortet – sonst Meldung und Ende; es wird nie ein Server gestartet.
  Nach jedem Lauf eine Zeile in `bench-out/reihe/<label>/ergebnisse.jsonl`; Strg+C beendet Forge, der angefangene Lauf zählt nicht,
  derselbe Befehl setzt fort. Am Ende und bei Abbruch `auswertung.md` (deutsch; ab der zweiten Reihe mit Spalte „vorher“).
- **Status getrennt:** `bestanden`, `falsch`, `zeitlimit`, `abgestuerzt`; fehlende Läufe zählen als offen, `blockiert` (Paket fehlt) wird
  nicht gespeichert. Zeile: `reihe, task, art, lauf, status, forgeStatus, verifyGreen, aufrufe, abgelehnt, ohneAenderung, durationSec,
  runden, tokens, pruefung, error, modell, mock, off, at` und dahinter `MESS_FELDER`.
- **Drei Regeln gegen Mess-Fallen:** (1) der Prüfer läuft in einer frischen Kopie des Projekts ohne `.forge`/`.git`/Verknüpfungen in
  einem eigenen leeren Ordner, ohne `FORGE_*`/`BENCH_*` in der Umgebung; sein Protokoll liegt im Lauf-Ordner. (2) Pakete vorab: `pakete`
  werden als Junction auf `node_modules/<paket>` von Forge bereitgelegt; fehlt eines, ist der Lauf blockiert. (3) gezählt werden
  Werkzeug-Aufrufe und Ablehnungen (`abgelehnt`, `hashKonflikt`, `unbekanntesTool`, `nichtGeschrieben`) aus `werkzeug-zahlen.json` und
  „aufgehört ohne Änderung“ (Prüfsummen des Projekts vor und nach dem Lauf).
- **`--mock`:** je Aufgabe ein Skript aus `loesung/` (write_file je Datei, verify, Antwort); die Kürz-Schwelle bleibt dabei normal.
  Läufe ohne Modell liegen getrennt in `bench-out/reihe/mock-<label>/` und zählen nie als fertige Läufe der echten Reihe.
  Tests `test/w92-messreihe.test.ts`. Nicht gebaut: der optionale `seed` für den Server.
- **Gegenprobe:** „bestanden“ gilt nur mit Exit 0 **und** der Zeile `BESTANDEN: …` (ein Projekt, das den Prüfer beim Laden beendet,
  besteht nicht); der Temp-Ordner des Prüfers ist seine Hülle. Meldet Forge `error` und der Server antwortet nicht mehr, hört die Reihe
  auf (der Lauf wird nicht gespeichert, derselbe Befehl setzt fort); Fehler-Läufe bei laufendem Server nennt die Auswertung eigens.
  Ein Lauf ohne Ergebnis wird erst nach 300 ms als `abgestuerzt` gespeichert (Strg+C trifft Forge und das Skript zugleich). Eine halb
  geschriebene letzte Zeile in `ergebnisse.jsonl` wird abgeschlossen. Tests `test/w92-gegenprobe-messreihe.test.ts`.

**Messlatte (Welle 88: `core/werkzeug-zahlen.ts`, `main/werkzeug-zahlen.ts`, `core/telemetry.ts`, `scripts/einlese-tempo.mjs`):**
- **Prompt-Anfang als Datei:** `test/w88-prompt-oberflaeche.test.ts` vergleicht Systemprompt und Werkzeug-Liste Byte für Byte mit
  `test/fixtures/prompt-oberflaeche/<fall>.{system.txt,system-knapp.txt,tools.json}`; Fälle `win32`, `linux-bash`, `linux-sh`,
  `darwin-bash` werden nachgestellt (nie die Plattform des Testrechners), Ordner erfunden. Neu erzeugen nur mit `UPDATE_PROMPT=1`.
  `.gitattributes` (`-text`) hält die Zeilenenden fest. Jede Änderung dort heißt: jeder alte Chat liest einmal alles neu ein.
- **Ein Satz Zähler je Lauf, nur Zahlen** (`WerkzeugZahlen`): je Werkzeug Aufrufe, Fehler, Dauer, Zeichen der Ausgabe; Ablehnungen je
  Änderungsweg am festen Anfang des Ergebnisses (`ablehnungsArt`: „Edit abgelehnt“/„multi_edit abgelehnt“, „Hash-Konflikt“, „Unbekanntes
  Tool“, „Nicht geschrieben“, Hinweis „passte nicht“, seit Welle 89 `verlegt` = Hinweis „anhand expected_hash … korrigiert“ – gezählt nur bei dem Werkzeug, das den Anfang selbst schreibt: `edit_file`/`multi_edit`,
  `write_file`, „Unbekanntes Tool“ nur bei einem Namen außerhalb der Werkzeug-Liste; eine Suche, deren erste Zeile zufällig so anfängt,
  zählt nicht); geschriebene Tokens getrennt nach Denken, Antworttext, Werkzeug-Argumenten
  (`teileToken`: Denken laut Runde, Rest nach Zeichenanteil – eine Schätzung, die Summe stimmt); `write_file` auf eine vorhandene Datei
  (Anzahl, Bytes); bei 300 Zeichen gekappte Zeilen von `read_file`; Kürzungen je Art (`zeile`, `zeilen`, `zeichen`, `datei`).
  Schlüssel sind nur die festen Werkzeugnamen; ein vom Modell erfundener Name zählt unter `(unbekannt)` (auch `constructor`/`__proto__`). Keine Inhalte, Pfade, Texte.
  Gezählt wird im Speicher (`RunTelemetryTracker.recordTool`/`recordLlmRound`, `ToolContext.zahlen`, `trimOutput(…, zaehle)`), die
  Ausgaben bleiben Byte für Byte gleich. Hinaus gehen die Zähler genau einmal: Feld `zahlen` an `done` bzw. am fatalen `error`.
  Main zählt sie dann in `<Datenordner>/werkzeug-zahlen.json` dazu (`{ version, laeufe, seit, zuletzt, summe, letzter }`, ein Schreiben
  je Laufende, atomar; nie je Token, kein Zeitgeber) – nie in die Chat-Datei.
- **Lauf-Eintrag:** `SessionRunRecord` trägt `serverStand?` (`/props build_info`), `denkstufe?`, `forgeBuild?` („120.2“), `commit?`
  (`laufStand`, beim Start gemerkt, am Laufende abgeholt). Das Modell steht in der Nutzungsdatei.
- **Ergebniszeile des Benchmarks** (`ergebnisZeile`, `MESS_FELDER`): hinter den bisherigen Feldern immer `cacheHitPct`, `cachedTokens`,
  `newTokens`, `rereadTokens`, `serverStand`, `denkstufe`, `forgeBuild`, `commit`, `zahlen` (unbekannt = `null`, nie ein fehlendes Feld).
- **Einlese-Tempo:** `node scripts/einlese-tempo.mjs` schickt drei erfundene Texte (rund 8.000/32.000/64.000 Tokens, frische Kennung
  vorn = nichts im Cache) an den laufenden llama-swap und nennt Tokens je Sekunde je Größe (`bench-out/einlese-tempo.jsonl`). Startet
  nie einen Server, spricht nur mit 127.0.0.1/localhost und folgt keiner Umleitung. Zeitlimit oder abgerissene Verbindung bei einer
  Größe = Zeile „nicht gemessen“, die übrigen Größen bleiben erhalten.

### 3.16 Engine-Handoff: Modellserver, GPU-Slot, Anzeige (Welle 13b: `main/server.ts`, `main/gpu-slot.ts`, `main/runs.ts`, `main/gpu.ts`)

- **Fremder Server:** fremd ist er nur, wenn der Port der Basis-URL (:8080) belegt ist (antwortet oder ein Prozess lauscht:
  `/proc/net/tcp` → Socket-Inode → `/proc/<pid>/fd`, Windows `netstat -ano`, macOS `lsof`) und die PID nicht von Forge stammt. Forge
  schreibt beim Start `<Datenordner>/llama-swap.pid` (`{ pid, port, startedAt, exe }`); lebt dieser llama-swap nach einem Neustart von
  Forge noch, gilt er als eigen (stoppbar). Andere Modellserver auf anderen Ports stehen in `ServerStatus.otherModelProcesses` – Forge
  startet dann trotzdem keinen zweiten (GPU-Regel). „Server stoppen“ (Linux/macOS, fremd) beendet nur den Port-Besitzer samt seinen
  Kindern. Erreichbar = `GET /health`, Rückfall `/v1/models`; nach einem eigenen Start wird das Modell über `/upstream/<modell>/health`
  mit Geduld geladen.
- **Ein GPU-Slot** (`createGpuSlot`): Aufträge (`pump()` wartet), Lernen aus Dateien (je Datei), Zusammenfassen (`CONTEXT_COMPRESS`)
  und Vorwärmen (weicht aus: `skipped: 'busy'`). Abbruch eines wartenden Auftrags → `done aborted`.
  Welle 30: Vorrang statt FIFO (`GPU_PRIORITY`: Auftrag 50 > Prüfer-Fix/Zusammenfassen 40 > Prüfer 30 > Lernen 20 > Vor-/Nachwärmen 10 >
  Warmhalten 0; gleicher Vorrang = Ankunft). Halter mit `onPreempt` sind verdrängbar: unter 30 (Lernen, Wärmen) sofort, der Prüfer nur
  über `preempt()` – je nach `agent.prueferYield` (`ask` = Frage in der Wartezeile, `pause`, `wait`). `runPreemptible` startet die
  verdrängte Arbeit danach neu (Lernen wird nachgeholt, Prüfer-Aufruf neu gestellt). `run:gpuYield` (invoke `{ runId, pause, remember? }`
  → boolean, auch aus der App) = „Vorziehen“ bzw. Antwort auf „Prüfung pausieren und weiterarbeiten?“; `remember` speichert `prueferYield`.
  Nach einem Abbruch prüft der nächste Auftrag `/slots` (höchstens 5 s, Phase `slot_check`; Pausen 50, 100, 200, dann 400 ms).
- **Modell lädt:** vor dem ersten Request `GET /running` (llama-swap); ist das Modell nicht bereit → `wait_progress` `model_loading`
  („Modell wird geladen (llama-swap)“).
- **Welle 30 – Wartezeile in Phasen:** `wait_progress.phase` ∈ `gpu_wait` (holder, preemptible, ask), `prep` (detail = Vorarbeit über 2 s:
  Server-Start, Modellliste, Engine-Werte, git-Checkpoint, Datei-Verweise, Wissenssuche, GitHub, Systemprompt/Regeln, Wissensquellen,
  Repo-Karte, props-Probe), `model_loading`, `server_busy` (taskId, processed), `slot_check`, `prompt`, `retry`; `detail: 'ende'`
  (`WAIT_PHASE_END`) = Phase vorbei. `RunOptions.waitWatch` = bis zum ersten Fortschritt alle 2 s nur lesend `GET /running` und – nur bei
  geladenem Modell – `GET /upstream/<m>/slots` (ohne llama-swap `/slots`). `RunOptions.waitPhases` + eigene Phasen landen als
  `CacheRound.phases` (`{ phase, label, ms }`) in der ersten Cache-Runde (Kontext-Dialog). `agent.keepWarm` (Standard aus): alle 25 min
  das Hauptpräfix der zuletzt aktiven Sitzung (max_tokens 1, Vorrang 0), nur ohne Lauf und bei freiem Slot.
- **Welle 30 – Etappen:** jede Etappe setzt den Verlauf fort, der Etappen-Hinweis wird angehängt (Runde N Präfix von N+1, auch über
  Etappen; kein `after_stages`-Neuaufbau mehr). Komprimiert wird an der Schwelle bzw. einmal beim Etappenwechsel ab
  `STAGE_COMPRESS_NEAR` (85 %) der Schwelle. Die Prognose (`predictCache`) rechnet gegen den wirklichen Slot-Inhalt (`prevSlot`),
  unabhängig vom Absender (Ausnahme: RAM-Cache hält den eigenen Stand nachweislich).
- **Effekte pausieren:** `chatCompletion` meldet laufende Modellaufrufe (`onLlmActivity`), Main schickt `llm:busy` an die Fenster,
  `isModelBusy` wertet es aus (auch bei Lernen/Zusammenfassen/Vorwärmen).
- **Welle 27 (Cache-Treue):** `kv:slotDisplaced` (main → Fenster, `{ tag, label?, prevTag? }`) meldet einen fremden Aufruf auf dem
  einzigen Cache-Platz – „vorgewärmt“ gilt dann nicht mehr. `engine:info` (invoke → `EngineReport`) liefert die nur lesend ermittelten
  Engine-Werte (`GET /running` cmd: `--cache-ram`, `--ctx-checkpoints`, `--checkpoint-min-step`, `--parallel`, `--slot-save-path`;
  `/props`), den Template-Selbsttest (`POST apply-template`, ohne GPU, einmal je Modellstart) und die gelernte RAM-Cache-Passung.
  `run:prewarm` nimmt optional `draft` (Entwurf: Stichwörter, die den Prompt-Anfang ändern). `RunOptions.freshContext` = Fix-Lauf des
  Prüfers mit frischem kleinem Kontext; dessen Nachrichten tragen `fixRun` und stehen in späteren Läufen nur als Auftrag + Ergebnis.
  Slot sichern/laden (`/slots/0?action=save|restore`, Datei `forge-<sitzung>.bin`) nur, wenn `--slot-save-path` im cmd steht.
- **iGPU:** `DRI_PRIME` gesetzt → keine eigene Wahl; sonst kleinster VRAM (≥ 2 amdgpu), Treiber-Merkmal (i915/xe, AMD-APU ≤ 4 GB),
  bei mehreren `boot_vga`, Rückfall i915.
- **Kleinigkeiten:** leere Antwort übernimmt den Denktext nicht als Antworttext; Kürzungshinweis nennt `read_file start_line/end_line`
  und `grep`; `read_file` prüft vor dem Lesen die Größe (> 4 MB → Hinweis auf grep/Ausschnitt).

### 3.17 Abschluss-Semantik: „hört nicht mehr mittendrin auf“ (Welle 13c: `core/agent.ts`, `core/tools/set_tasks.ts`, `core/run-end.ts`)

- **Abschluss** ist eine Antwort ohne Tool-Call nur, wenn sie `## Fertig` enthält (auch `# Fertig`, `**Fertig**`; `## Erledigt`/`## Done`
  nur ohne Überschrift „Offen“/„Nächste Schritte“ – sonst Zwischenstand; `isFinishClaim`) oder eine echte Rückfrage an den Benutzer ist
  (letzter Satz endet mit „?“ und spricht ihn an: du/Sie, „soll ich“ …; Selbstfragen wie „Liegt es am Cache oder am Parser?“ oder
  „Warum gibt sie null zurück?“ zählen nicht; `isUserQuestion`). Frei (ohne `## Fertig`)
  enden: Plan-Modus, Läufe ohne Tools (Smalltalk/Wissensfrage), reine Fragen (`isAnswerOnlyRequest`: Frage/Erklären/Review/Plan bzw. „?“
  ohne Arbeitsabsicht) und Antworten direkt nach einer vom Benutzer abgelehnten Freigabe. Sonst: Harness-Nachricht `HARNESS_NUDGE`
  („Kein Tool-Call – ist die Aufgabe offen, rufe jetzt das nächste Tool auf, sonst schreibe ## Fertig mit Zusammenfassung.“),
  `loop_guard nudge`; Zähler `nudges` max. `NUDGE_MAX` (3) je Lauf, zurück bei Fortschritt (Dateiänderung oder grünes verify nach einer
  Änderung – ein erneutes grünes verify ohne Änderung ist kein Fortschritt); danach gilt
  die Antwort als Abschlussversuch. Auto-Verify läuft nur bei einem echten Abschlussversuch.
- **Offene Punkte:** `set_tasks` mit `todo=true` = leichte Todo-Liste (auch kleine Aufgaben; `status` open/running/done, Event `tasks` mit
  `todo: true`); im Notizblock zählen `- [ ] …` und `TODO …` (nicht in Etappen). Abschlussversuch mit offenen Punkten → einmal
  `HARNESS_TODO_PREFIX`-Ablehnung mit Liste (`loop_guard todo`); danach entscheidet die Kritiker-Runde (auch ohne Diff, mit den offenen
  Punkten und dem Diff, auch ohne verify), ohne Kritiker bis 3 Ablehnungen, dann `incomplete` (`open_todos`). Rückfragen sind davon
  ausgenommen. Bei „weiter“ gilt die offene Todo-Liste der ursprünglichen Aufgabe weiter (`resumedTodoList`: letzter erfolgreicher
  `set_tasks todo=true` seit der ursprünglichen Aufgabe; Event `tasks` beim Start).
- **Zähler getrennt:** Token-Limit (`finish_reason` length **oder fehlt**), verify nicht grün, Wächter (Test-Wächter, offene Punkte) – je max. 3,
  zurück nach neuer Änderung bzw. dem ersten grünen verify danach; die Reflexions-Zurückhaltung zählt nicht; `emptyRetries` nach jeder Runde
  mit Inhalt zurück. Ein am Token-Limit abgeschnittener Tool-Aufruf (`{_raw}`) zählt zum Token-Limit (sonst Schleife bis zum Rundenlimit).
- **Parser:** Text-Fallback zusätzlich für nackte `<function=…>`-Blöcke und JSON-Blöcke `{"name": <bekanntes Tool>, "arguments": {…}}`
  (```json-Zaun oder ganze Antwort), `<tool_call>` auch im Denktext. Unvollständig/unlesbar oder `{_raw}` (abgeschnittene Argumente) →
  `HARNESS_TOOLCALL_PREFIX`-Hinweis „Große Dateien in Teilen schreiben: write_file + edit_file“ statt Abschluss.
- **verify-Zeitlimit:** Einstellung `agent.verifyTimeoutSec` (Standard 600, auch für die gestufte Prüfung). Überschritten → Kopfzeile
  `VERIFY ZEITLIMIT (nach N s)` bzw. `VERIFY ZIEL ZEITLIMIT`, `verify_result.timeout = true`: kein Rot (keine Reflexion, kein
  Fingerabdruck, kein Repro-Nachweis); Abschluss ohne weitere Änderung erlaubt (`verifyGreen: false`). Auch „Prüfbefehl jetzt ausführen“
  meldet das Zeitlimit nicht als rot.
- **Endgrund sichtbar:** `done` mit `status: 'incomplete'` trägt `reason` (`RunEndReason`: round_limit, token_limit, verify_red, guard,
  open_todos, no_answer, tools_refused, stage_failed; Welle 17 compile_red, Welle 18b loop) und `canContinue`; vorher eine Assistant-Nachricht `## Nicht abgeschlossen` mit dem Grund.
  Oberfläche (Desktop und App): Toast je Grund (`runEndToast`), Karte mit „Weiter“ (sendet „weiter“; ein späteres Laufende derselben
  Sitzung – z. B. auf dem anderen Gerät fortgesetzt – nimmt die Karte zurück). Rundenlimit `agent.maxToolRounds`
  zählt Modellrunden, Standard 80 (Einstellungsdatei 40 → 80 migriert, `SETTINGS_VERSION` 3).
- **Kontinuität:** „weiter“/„ja“ (Absicht `confirm`) übernimmt die Denkstufe des vorigen Laufs (auch reine Fragen; `effortFromHistory`),
  Kritiker, Etappen und Zusammenfassung bekommen die ursprüngliche Aufgabe (`originalTaskFrom`). Eine Etappe gilt nur mit Dateiänderung
  als erledigt; scheitert sie (oder meldet sie „fertig“ ohne Änderung), folgt einmal ein zweiter Versuch mit frischem Kontext und Grund
  (dessen Stand gilt als geändert und ungeprüft). `summarize` scheitert → Rückfall `dropToolOutputs` (seit Welle 91 `compactHistory` ohne Zweitaufruf); die Zusammenfassung behält den Auftrag
  wörtlich und gliedert nach Ziel / erledigt / offen / nächster Schritt.
- **Stichwörter:** „nur lesen“/„ohne verify“ mit Verneinungs- und Objektprüfung („ändere nichts an den Tests, fixe X“, „nicht ohne verify“,
  „ohne Prüfung der Eingabe“ greifen nicht); Plan- und Frage-Hinweise entfallen bei Auftragsverben („plane und setze dann um“);
  Wissensfrage nur ohne Projekt-/Fehlerbezug (Fehlercodes, `error:` …).

### 3.17a Kompilier-Riegel (Welle 17: `core/tools/syntax.ts`, `core/agent.ts`)

- **Abhängige Dateien:** `syntaxCheck(abs, cwd, timeout, signal, { dependents: true })` prüft bei einem Header (`.h/.hpp/.hh/.hxx`)
  zusätzlich die Quelldateien, die ihn **direkt** per `#include` einbinden (`findDependents`: `"x.h"` relativ zur Datei, zum Projekt,
  zu `include/` und `src/`; `<x.h>` relativ zu Projekt, `include/`, `src/`; ausgelassen `node_modules`, `build*`, Punkt-Ordner, `third_party`;
  Symlink-Ordner nicht verfolgt, Suche begrenzt auf 20 000 Einträge/4 000 Quelldateien). Höchstens `DEPENDENTS_MAX` (10), Tests zuerst,
  3 parallel, zusammen höchstens 60 s; der Rest wird mit Zahl genannt. Rot, wenn eine Datei rot ist (Meldung nennt sie);
  `SyntaxResult.dependents { checked, red, total, more }`. Nur der Agent nach write/edit nutzt das (verify-neutral unverändert).
- **Meldung kürzen:** `SyntaxResult.brief` / `shortenCompilerOutput`: erste 3 Fehlerzeilen (`error:`, MSVC `error C…/LNK…:`,
  `undefined reference`, `multiple definition`), je mit Include-Kette davor und Codezeile + Caret danach, plus „(+N weitere Fehler)“.
  Das Modell bekommt `brief`, die UI-Karte (`syntax_check.output`) das volle Log.
- **Riegel:** Der Lauf merkt sich je geänderter Datei die letzte rote Syntaxprüfung (grün/übersprungen löscht den Eintrag). Beim
  Abschlussversuch (`finishGate`, vor Repro/Test-Wächter/Kritiker; nicht bei einer echten Rückfrage) werden rote Einträge neu geprüft
  (höchstens 3), danach – falls an – der Abschluss-Build. Rot → Harness-Nachricht `compileRejectNote` (`[Harness] Kompilierfehler: …
  (n/3)`, Liste + gekürzte Meldung, nur angehängt → KV-Cache bleibt) und `loop_guard compile`. Eigener Zähler `syntaxRejects`,
  höchstens `SYNTAX_MAX_REJECTIONS` (3, kein Reset bei Fortschritt); danach Ende `incomplete` mit Grund `compile_red`
  („⚠ Kompilierfehler ungelöst“).
- **Abschluss-Build (`RunOptions.finalBuild`, im Kern fehlt = aus; Einstellung `agent.finalBuild` Standard an, mit Hilfetext):**
  `CMakeLists.txt` → `cmake --build build` (ohne `build/CMakeCache.txt` vorher `cmake -S . -B build`), sonst `Makefile` → `make`.
  Nur nach Änderungen seit dem letzten Build, nicht bei „ohne verify“, nicht wenn verify denselben Build nach der letzten Änderung grün
  ausgeführt hat (`verifyCoversBuild`). Zeitlimit `FINAL_BUILD_TIMEOUT_SEC` (60): Überschreitung, fehlendes Werkzeug oder ein
  Fehlschlag ohne Compiler-/Linkerzeile → übersprungen mit Hinweis (`loop_guard compile`), kein Rot. UI-Karte: `syntax_check` mit
  `path` „Abschluss-Build (…)“.
- `tsc --noEmit` (Plan Punkt 5) bewusst nicht umgesetzt: prüft das ganze Projekt (fremde Typfehler würden den Riegel auslösen) und ist
  in größeren Projekten selten unter 20 s; TypeScript bleibt bei esbuild (nur Syntax).

### 3.17b Schleifen-Bremse und Vorwärmen eines leeren Chats (Welle 18b: `core/review/loop-brake.ts`, `core/agent.ts`)

- **Erkennung** (je Rundenschleife bzw. Etappe, an `RunOptions.loopGuard` gekoppelt, nicht ohne Tools): nach jedem Werkzeugaufruf
  `LoopBrake.observe`. Gezählt werden fehlgeschlagene Aufrufe, die einem fehlgeschlagenen Aufruf im Fenster (letzte 12 Runden seit dem
  letzten Fortschritt) fast gleichen – gleiches Tool und (gleicher Befehlsanfang `commandHead` + gleiche Zieldatei `commandTarget`) oder
  Trigramm-Ähnlichkeit > 0.8 des normalisierten Aufrufs (`normLoopText`: ohne Zahlen, Hex-Werte, Heredoc-Körper, Leerraum) – oder in
  einer anderen Runde denselben Gedankensatz haben (`loopThoughts`: Antwort- und Denktext, Sätze ≥ 20 Zeichen, Ähnlichkeit > 0.8).
  Nicht gezählt: vom Benutzer abgelehnt, nur lesende Befehle (`isReadOnlyCommand`, z. B. grep ohne Treffer), zurückgehaltene Änderung
  (Reflexion), Zeitlimit, verify NEUTRAL grün, abgeschnittene Argumente.
- **Eine Antwort zählt einmal (Welle 86):** gezählt werden Runden, nicht Aufrufe. Zähler = 1 + Zahl der verschiedenen früheren Runden
  mit passendem Eintrag; Aufrufe derselben Runde zählen einander nicht (sechs ähnliche Befehle in einer Antwort, die alle am selben
  Grund scheitern, sind ein Versuch). Für „gleicher Schritt, gleiches Ergebnis“ (Welle 23) zählt derselbe Schlüssel je Runde einmal.
  Schwellen und Texte bleiben; bei einem Aufruf je Runde ist alles wie vorher. Auch die Fenster zählen Runden: `LOOP_WINDOW_STEPS` = Runden
  mit Fehlschlag, und derselbe Schlüssel steht je Runde nur einmal in der Serie – sonst füllte eine Antwort mit vielen Aufrufen das Fenster
  allein, und eine echte Schleife über sechs Runden würde nie angehalten.
- **Fortschritt** setzt die Serie zurück: verify grün (auch Auto-Verify), der vorher rote Befehl läuft jetzt (Text > 0.8), eine andere
  Datei geändert (write/edit bzw. Schreibziel eines Befehls: Umleitung, `tee`, `sed -i`, `cp`/`mv`, im Fenster noch nicht geändert und
  nicht Ziel der roten Schritte), ein neuer Fehler (Fingerabdruck `loopErrorKey` im Fenster noch nicht gesehen), eine Nachricht des
  Benutzers während des Laufs.
- **Stufen:** ab `LOOP_HINT_AT` (3) hängt der Harness `loopBrakeNote` an die Tool-Ausgabe („Du drehst dich im Kreis. Hör auf, diesen
  Test zu reparieren. Prüfe, ob dein Test selbst falsch ist, lies die Spezifikation erneut und mach mit dem nächsten Schritt weiter.“),
  `loop_guard loop`, Nachdenken an. Ab `LOOP_STOP_AT` (6): `loopStopNote` an der Ausgabe, restliche Aufrufe der Runde `LOOP_SKIPPED`,
  Ende `incomplete` mit Grund `loop` (auch in Etappen, ohne zweiten Versuch), `## Nicht abgeschlossen` mit „Schleife erkannt …“.
  Nie im Präfix – KV-Cache bleibt.
- **Oberfläche (PC und App):** Karte „Schleife erkannt“ mit Weiter (`weiter`), Anders versuchen (`LOOP_RETRY_TEXT` „Weiter – anders
  versuchen“: Fortsetzung wie „weiter“, der Agent hängt `LOOP_RETRY_NOTE` unsichtbar an) und Stopp (Karte schließen). Aufeinanderfolgende
  rote, fast gleiche Schritte stehen als „N× derselbe Befehl (rot)“ (aufklappbar) im Schritt-Panel (`groupRepeatedCalls`, App-Kopie
  `mobile/src/lib/loop.ts`).
- **Vorwärmen eines leeren Chats:** ohne Benutzer-Nachricht im Verlauf hängt `prewarm` die feste Nachricht `PREWARM_PLACEHOLDER` an
  (sonst HTTP 500 der Jinja-Vorlage „No user query found in messages“); System und Tools bleiben byte-gleich zum echten Request. Ein
  HTTP-Fehler beim Vorwärmen ergibt am PC keinen roten Toast mehr, nur eine leise Notiz im Kontext-Dialog (`prewarmNote`).

### 3.17c Endlose Wiederholung innerhalb einer Antwort (Welle 78: `core/review/text-wiederholung.ts`, `core/llm/gebremst.ts`)

Etwas anderes als 3.17b: hier wiederholt sich der **Text einer einzigen Modellantwort**, bis `max_tokens` erreicht ist. Gilt für jedes Modell.
Leitsatz: im Zweifel laufen lassen, ein Fehlalarm ist schlimmer als eine spät erkannte Schleife.

- **Wann** (`WiederholungsWache`, je eine für Antwort und Denktext; Zeichen ohne Leerraum gezählt): das Ende des Textes ist zeichengenau
  derselbe Abschnitt, unmittelbar hintereinander, nach dem ersten Mal noch mindestens `MIN_MAL` (8, ab `LANG_AB` 500 Zeichen `LANG_MAL` 6)
  Mal **und** mindestens `MIN_ZEICHEN` (6000) Zeichen. Diese Menge gilt nur für ganze Sätze (`istText`: ein Satzende, überwiegend Buchstaben,
  keine `{ } < > ;`; am Zeilenende zählt auch „:“ nach ein paar Worten) und für ein einzelnes Wort unter `KURZ_UNTER` (12) Zeichen. Alles
  andere erst ab `SONST_ZEICHEN` (30.000): Codeblöcke, Code und Daten ohne Codeblock (CSV, Nullen, Base64, YAML), leere Formulare,
  Checklisten, Etiketten, Karten aus Punkten oder Emojis. Ein Abschnitt darf mehrere Sätze lang sein (bis 7000 Zeichen). Ähnliches,
  Umformuliertes und Zeilen mit anderer Nummer zählen nie. Nie in Tabellen (jede Zeile mit `|` oder Rahmenzeichen) und nie in
  Werkzeug-Aufrufen (auch als Text oder JSON); sobald ein Aufruf ankommt, wird die Antwort nicht mehr abgebrochen. Hat das Modell die
  Antwort selbst beendet (Server ohne Streaming), bleibt sie, wie sie ist.
- **Aus** bei `RunOptions.repeatGuard: false` (Einstellung `agent.repeatGuard`, Standard an) und wenn der Benutzer im Auftrag oder in einer
  Nachricht während des Laufs selbst Wiederholung verlangt (`verlangtWiederholung`: „schreib 200-mal …“, „200x hallo“, „100
  Einladungskarten“). Eine kurze Nachricht direkt danach („nochmal, aber lauter“) gehört noch dazu.
- **Was geschieht:** `gebremst` bricht nur diese Anfrage ab und liefert eine normale Antwort, in der der Abschnitt einmal steht
  (`kuerzeWiederholung`); im Verlauf endet sie mit `HARNESS_WIEDERHOLT_NOTE`, PC und App zeigen dafür die ruhige Zeile „Wiederholung
  gekürzt“ (`prompts/schnitt.ts`). 1. und 2. Mal: `wiederholungsHinweis` ans Modell (jedes Mal ein anderer), der Lauf geht sofort weiter,
  ohne Toast und ohne `loop_guard`. Steckte nur der Denktext fest, läuft die nächste Runde ohne Nachdenken. Erst beim 3. Mal
  (`WIEDERHOLUNG_HALT`) endet der Lauf nach einem Vermerk ans Modell (so wechseln sich die Rollen weiter ab) `incomplete`, Grund `loop`
  (Karte mit „Weiter“). Ein gelungener Werkzeugschritt, grünes Auto-Verify oder eine Nachricht des Benutzers setzt den Zähler auf null.
- **War die Antwort schon fertig** (`## Fertig`, Rückfrage an den Benutzer, beim Plaudern oder einer Frage eine ganze Antwort,
  `klingtFertig`), gilt sie: kein Hinweis, normaler Abschluss. Stand vor der Wiederholung ein vollständiger Aufruf als Text, wird er ausgeführt.
- Auch für Hintergrund-Aufgaben (gleicher Agent), Kritiker-Runde und unabhängigen Prüfer (`blindCompleter`).
- **Gegenprobe:** `node scripts/bremse-gegenprobe.mjs 400` schickt alle Textdateien des Repositorys und von `node_modules` als Text und als
  Codeblock durch die Bremse; erwartet sind 0 Treffer. Nach jeder Änderung der Grenzen laufen lassen. Die Beispiele aus dem Alltag stehen in
  `test/w78-wiederholung.test.ts`.

### 3.18 Von Claude Code übernommen: Steuern, Plan → Umsetzen, Hintergrund-Befehle, dauerhafte Freigaben (Welle 14)

Die ersten beiden Punkte beschreiben das Steuern ohne Antwort (Einstellung „Zwischendurch antworten“ aus). Mit ihr, dem Standard, gilt
3.18a; Annehmen, Ändern, Zurückziehen, „Jetzt senden“ und der Folgeauftrag laufen in beiden Fällen über dieselben Wege.

- **Steuern während des Laufs** (`RunOptions.steer`, `SteerMessage`, IPC `run:steer`, Event `steer`): Eine Nachricht im laufenden Auftrag
  bricht nicht ab. `main/runs.ts` nimmt sie an (`steerRun`, Event `steer` `pending`), der Agent entnimmt sie vor der nächsten Modellrunde und
  hängt sie als Nutzer-Nachricht mit unsichtbarem Block `HARNESS_STEER_NOTE` an (nur angehängt → KV-Cache bleibt; Event `injected`).
  Antwortet das Modell ohne Tool-Call, während eine Nachricht wartet, ist das kein Abschluss: erst einspeisen, dann weiter. Spätere
  Etappen bekommen die Hinweise im Etappen-Hinweis, Kritiker/Zusammenfassung in der Aufgabe. Endet der Lauf, bevor sie eingespeist wurde
  → Event `deferred` und ein Folgeauftrag in derselben Unterhaltung. Eine Steuer-Nachricht ist nie die „ursprüngliche Aufgabe“ bei „weiter“.
  Oberfläche: Enter = einspeisen, Strg+Enter = für danach einreihen; Liste wartender Nachrichten über dem Eingabefeld (PC und App,
  Fernzugriff erlaubt `run:steer`). Ein Folgeauftrag der offenen Unterhaltung wird als aktiver Lauf übernommen.
- **Jetzt senden** (Welle 47; IPC `run:steer-now` `{ runId, id }` → `{ ok, error? }`, `run:steer` mit `now: true`, `AgentCore.interrupt`):
  Eine wartende Steuer-Nachricht sofort einspeisen. Bricht NUR die laufende Modellanfrage ab (eigener AbortController je Anfrage, nicht
  der Lauf: kein `userAborted`, kein `done`/`aborted`, Etappen laufen weiter); läuft gerade ein Tool oder eine Vorbereitung, wird nichts
  abgebrochen und die Nachricht geht direkt danach vor der nächsten Modellanfrage hinein. Der bis dahin gestreamte Text bleibt als
  Assistent-Nachricht mit angehängter Markierung `HARNESS_INTERRUPTED_NOTE` im Verlauf (nur Anhängen hält den KV-Präfix gültig –
  Hybrid-Modelle rollen nur bis zu Checkpoints zurück, Verwerfen/Umschreiben hieße neu einlesen); halbe Tool-Calls fallen weg. Zu sehen, zu kopieren und zu finden ist die
  Markierung nicht (`wieAngezeigt`), statt ihrer steht eine ruhige Zeile da (`core/prompts/schnitt.ts`; nach Stopp nur, wenn es keine Endzeile gibt). Danach
  wie gewohnt Event `steer` `injected`. `ok: false` = Nachricht wartet nicht (mehr) bzw. Auftrag wird gestoppt. Oberfläche: Knopf
  „Jetzt senden“ an jeder wartenden und (Welle 83) jeder eingereihten Nachricht und am Eingabefeld, Umschalt+Strg+Enter = einreihen und sofort senden
  (Alt+Enter = für danach einreihen). Fernzugriff erlaubt `run:steer-now`.
- **Falsch gesendet? Korrigieren** (Welle 49; IPC `run:steer-cancel` `{ runId, id }`, `run:steer-edit` `{ runId, id, text }` →
  `{ ok, error? }`, `run:edit-message` `{ sessionId, messageIndex, createdAt?, text?, runId?, files=false, keepCopy=false }` →
  `EditRunMessageResult`; Fernzugriff erlaubt alle drei): Eine **wartende** Steuer-Nachricht lässt sich zurückziehen (✕, Event `steer`
  `cancelled`) oder bearbeiten (✎, Enter speichert, Esc bricht ab; Anhänge bleiben; Event `steer` `pending` mit derselben id und neuem
  Text = Anzeige ersetzt den Text – PC und App bleiben synchron). Schon eingespeist → `ok: false`, Hinweis „schon beim Modell
  angekommen“. „Bearbeiten“ an der Start-Nachricht des laufenden Auftrags oder einer eingespeisten Nachricht (auch während des Laufs,
  nach Rückfrage): alle Aufträge der Unterhaltung stoppen wie „Stopp“ (`stopSessionRuns`: kein Folgeauftrag aus Steuer-Nachrichten),
  warten bis der Verlauf gespeichert ist, dann wie Zurückspulen auf 0..N-1 kürzen (Dateien nur mit Haken, Standard: Änderungen bleiben;
  Kopie nur mit Haken) und den Text ins Eingabefeld stellen – Enter sendet die korrigierte Fassung. Nie vor die Start-Nachricht des
  Auftrags (`runId`) zurück; steht sie noch nicht im gespeicherten Verlauf (Auftrag wartete), wird nichts gekürzt (`notStored`).
  Kürzen = Präfix des bisherigen Verlaufs (KV-Cache bleibt bis dorthin gültig). „Rückgängig senden“ (PC): nach dem Start eines neuen
  Auftrags 5 s ein Hinweis mit „Rückgängig“ (= `run:edit-message` mit `runId` der Start-Nachricht, Text zurück ins Eingabefeld).
- **Plan → Umsetzen / Ändern** (`RunSummary.mode`, `run:start` mit `fromPlan`, `RunOptions.planText`, `core/prompts/plan.ts`): Nach einem
  Lauf im Modus Plan mit mindestens zwei Schritten zeigt der Chat „Umsetzen“ (Text `PLAN_IMPLEMENT_TEXT`, Modus Plan → Standardmodus) und
  „Ändern“ (`/plan ` im Eingabefeld). Der Hauptprozess nimmt die letzte Antwort als Plan; der Agent macht aus den Schritten
  (`parsePlanSteps`: nummeriert, Checkboxen, „### Schritt“, Aufzählung – nur die oberste Ebene; ohne Code-Blöcke; max. `TASKS_MAX`) die Todo-Liste
  (`HARNESS_PLAN_PREFIX`-Hinweis mit `- t1: …`); offene Punkte verhindern den Abschluss, „weiter“ findet die Liste wieder.
- **Hintergrund-Befehle** (`core/tools/background.ts`, `ToolContext.background`, `BackgroundApi`): Tools `run_background`
  (kind exec, fragt wie Befehle), `read_output` und `stop_process` (kind exec, `noAsk`: fragen nie, im Plan-Modus gesperrt), in fester
  Reihenfolge direkt hinter `run_command`. Ausgabe je Prozess im Puffer (`BACKGROUND_BUFFER_CHARS`, ältere Ausgabe verworfen und gemeldet),
  `read_output` liefert nur Neues; `wait_for`/`wait_sec` (max. `BACKGROUND_MAX_WAIT_SEC`). Höchstens `BACKGROUND_MAX_PROCS` je Lauf.
  Beenden samt Kindern: Windows `taskkill /pid <pid> /t /f`, Linux/macOS eigene Prozessgruppe (SIGKILL an die Gruppe). Der Agent beendet
  alle Prozesse eines Laufs vor `done`/fatalem Fehler (Hinweis „Hintergrund-Prozesse am Auftragsende beendet“), beim Beenden von Forge
  `killAllBackground()`. Ein Hintergrund-Befehl zählt nicht als Dateiänderung. Laufende Prozesse stehen im Hinweis der nächsten Etappe.
- **Dauerhafte Freigaben pro Befehlsmuster und Projekt** (`agent.commandRules`, `CommandRule`, `core/permissions.ts`,
  `RunOptions.commandAllowed`, `permission:reply` mit `rule`): Regel = Projektordner + Muster (genau oder mit `*`; ein `*` deckt nie
  `&& || ; | > <`, Backticks, `$(` oder Zeilenumbrüche ab; ein Muster beginnt nie mit `*`; mehrzeilige Befehle bekommen keine
  dauerhafte Freigabe und fragen immer). Gilt für `run_command`, `run_background` und `verify` mit Ziel in den Modi Manuell und
  Bearbeitungen automatisch (keine `permission_request`). Anlegen über „Immer erlauben: <Befehl>“ (PC) bzw. „Immer erlauben in diesem
  Projekt“ (App) – der Hauptprozess speichert nur ein Muster, das zum angefragten Befehl passt. Verwalten: Einstellungen → Agent →
  Dauerhafte Freigaben (speichert sofort). Pfad-Zuordnung Windows ↔ Linux gilt auch für den Projektordner der Regeln.

### 3.18a Zwischendurch antworten (Welle 84: `core/zwischen.ts`, `core/agent.ts`, `main/runs.ts`)

Der Benutzer schreibt, während Forge arbeitet; Forge antwortet in 1 bis 3 Sätzen und arbeitet **im selben Auftrag** weiter. Steckt ein Wunsch
darin, gehört er ab jetzt zur Aufgabe. Einstellung `agent.zwischenantwort` („Zwischendurch antworten“, unter Verhalten, Standard an) →
`RunOptions.zwischenantwort`; im Kern gilt: fehlt = aus. Aus = genau das Steuern aus 3.18. Umgestellt gilt ab dem nächsten Auftrag. Nie ein
zweiter Modellaufruf nebenher: eine Grafikkarte, ein Cache-Platz.

**Wann – Welle 91: Eine Nachricht bricht nichts mehr ab.** Bis Welle 90 beendete sie das laufende Nachdenken bzw. den Zwischentext
(`rundenphase`, `darfUnterbrechen`, `AgentCore.zwischenruf`): Der Gedanke stand dann abgeschnitten im Chat und das Modell dachte danach neu
– auf einem lokalen Modell mit einem Platz auf der Grafikkarte kostet das spürbar Zeit. Jetzt läuft die Runde **immer** normal zu Ende samt
ihrem Werkzeug-Aufruf; die Nachricht wird danach eingespeist (`injectSteer` vor der nächsten Modellrunde – der Weg, der vorher nur für
„schreibt einen Werkzeug-Aufruf“ galt). Nichts vom Gedachten geht verloren, nichts wird neu eingelesen, es gibt keinen zweiten Modellaufruf.
`steerRun` stößt den Agenten dafür nicht mehr an; `zwischenruf`, `rundenphase`, `darfUnterbrechen`, `ZWISCHEN_SAMMELN_MS`,
`ZWISCHEN_SAMMELN_MAX_MS`, `ZWISCHEN_UNTERBRECHEN_MAX` (der Unterbrechungs-Zähler) und `SCHRITT_DAUERT_MS` sind entfernt.

| Das Modell … | Was geschieht |
| --- | --- |
| liest noch, denkt nach, schreibt Zwischentext | nichts abbrechen: Runde zu Ende, ihren Aufruf ausführen, dann einspeisen. Endet sie ohne Aufruf (nur Text), wird gleich danach eingespeist; der Auftrag endet damit nicht |
| schreibt einen Werkzeug-Aufruf (auch als Text oder JSON) | Aufruf fertig schreiben und ausführen, dann einspeisen |
| schreibt die Schlussantwort (`## Fertig`, auch schon ab der Raute; im Modus Plan und bei einer Frage zum Projekt jeder Text) | nichts zerschneiden, danach einspeisen. Kommt keine Arbeit dazu, ist der Auftrag mit der kurzen Antwort fertig; Ergebnis (`finalMessage`, Prüfung, Tore) bleibt die Schlussantwort davor |
| führt ein Gespräch, in dem noch kein Werkzeug lief | nichts zerschneiden, danach im selben Auftrag beantworten |
| hat einen Auftrag ohne Werkzeuge (Gruß, Wissensfrage) | nicht einspeisen: gleich nach dem Ende startet der Folgeauftrag damit (sonst wären die Werkzeuge gesperrt) |
| führt einen Befehl aus | nach dem Befehl (siehe unten) |
| hat in diesem Auftrag noch nichts geschrieben | die Nachricht gehört einfach zum Auftrag (Hinweise aus 3.18, keine eigene Antwort) |

Mehrere Nachrichten in derselben Runde gehen zusammen hinein, nur die letzte trägt den vollen Hinweis → eine gemeinsame Antwort. Zieht der
Benutzer die Nachricht zurück, solange der Schritt noch läuft, geht es weiter, als wäre nichts gewesen.

**„Jetzt senden“ und Stopp (geprüft, bleiben wie sie sind).** „Jetzt senden“ (`interrupt`, 3.18) ist der ausdrückliche Knopf und darf
schneller sein: Er beendet weiterhin sofort die laufende Modellanfrage (Angefangenes bleibt mit `HARNESS_INTERRUPTED_NOTE` angehängt stehen,
ein halber Aufruf fällt weg, ein laufendes Werkzeug läuft fertig), der Auftrag läuft weiter. Wer das drückt, nimmt den verlorenen Gedanken
bewusst in Kauf. Wurde die Nachricht danach doch noch zurückgezogen, geht es unsichtbar weiter (`HARNESS_ZWISCHEN_WEITER`). Stopp hält den
Auftrag hart an wie bisher. `ZwischenAntwort.still` (das „stille“ halbe Stück vor einer Nachricht) entsteht nicht mehr; alte Chats mit
`still` werden gelesen und angezeigt wie bisher.

**Anzeige, solange sie wartet.** Unter der Blase steht ein fester Satz ohne Uhr: `liestSatz({})` = „Forge antwortet nach diesem Schritt“,
in der Schlange `liestSatz({ schlange: true })` = „Forge liest das, sobald der Auftrag dran ist“ (PC `WartendeBlasen.tsx`, App `Chat.tsx`).
Der Satz wechselt nicht mehr zwischen „gleich“ und „nach diesem Schritt“ – nichts springt.

**Langer Befehl: Die Antwort kommt nach ihm.** Geprüft und verworfen: ihn dafür automatisch in den Hintergrund zu schieben
(`stepToBackground`). Dieser Weg ist für eine bewusste Entscheidung gebaut und verliert, was Forge sonst garantiert: Das Zeitlimit und
„Stopp“ gelten für den verschobenen Befehl nicht mehr; der Merker „nach dem Befehl“ der Zeitleiste und die Suche nach neuen Testprogrammen
laufen schon beim Verschieben, „Zurücksetzen“ kennt spätere Änderungen also nicht; die Schleifen-Bremse und das Lernen sehen das Ergebnis
nicht; in der Schritt-Zeile und in der Endzeile fehlt es („31 Tests grün“), weil es nur als unsichtbarer Hinweis nachkommt. Dazu müsste jedes
Schreiben gesperrt werden, solange der Befehl die Dateien prüft. Der Benutzer kann den Schritt weiterhin selbst verschieben – dann wird seine
Nachricht sofort beantwortet.

**Antwort.** An der Nachricht hängt unsichtbar `HARNESS_ZWISCHEN_NOTE` (Beginn wie `HARNESS_STEER_PREFIX`, dieselbe Erkennung überall).
Welle 91: Der Hinweis ist deutlich gekürzt (das Modell schrieb den langen Text beim Denken ab) – gleiche Bedeutung, gleiche Zeilen
„Kommt dazu / Erledigt / Nicht geschafft“, gleicher Platzhalter. Der alte Wortlaut steht als `HARNESS_ZWISCHEN_NOTE_ALT` im Kern, wird nie
mehr geschrieben und in alten Chats nie geändert; erkannt und ausgeblendet wird er am selben Beginn. Das Modell
soll antworten und im selben Schritt mit dem nächsten Aufruf weitermachen. Schreibt es nur Text, endet der Auftrag nicht: unsichtbar
`HARNESS_ZWISCHEN_WEITER` (im Modus Plan `HARNESS_ZWISCHEN_PLAN`), kein `loop_guard`, kein Toast, zählt nicht als „Kein Tool-Call“; auch eine
Rückfrage am Ende hält ihn nicht an. Arbeitet es stumm weiter, erinnert `HARNESS_ZWISCHEN_OFFEN` einmal an der Tool-Ausgabe (keine Runde
extra). **Aufhören.** Forge deutet die Nachricht nicht (kein Wort wie „Stopp“ wird erkannt, jede Nachricht trägt denselben Hinweis). Ob der
Auftrag damit enden soll, entscheidet das Modell: Schließt es als Antwort auf eine Nachricht gleich mit `## Fertig` ab (kein Aufruf seit der
Nachricht), endet der Auftrag mit `success` – ohne Prüfung, ohne Tore und ohne Nachhaken, übrige Etappen bleiben offen, `verifyGreen` nur,
wenn die letzte Prüfung grün war und seither nichts geändert wurde. Hat es nach der Nachricht erst weitergearbeitet, ist `## Fertig` ein
gewöhnlicher Abschluss mit Prüfung. Wartet schon die nächste Nachricht, wird erst sie gelesen. Hart anhalten tut nur der Stopp-Knopf.

**Wunsch.** Das Modell meldet ihn in einer eigenen Zeile „Kommt dazu: …“, später „Erledigt: …“ bzw. „Nicht geschafft: …“ mit denselben Wörtern
(`leseZeilen`: auch fett, als Aufzählung, hinter einem Satz; nie im Codeblock; „nichts“ und der abgeschriebene Platzhalter zählen nicht).
`ZeilenFilter` nimmt die Zeilen schon aus dem Strom, `ChatMessage.titleTag` setzt sie beim Senden wieder ein. Hält sich ein Modell nicht an die
Form, fehlt nur die Zeile. Der Wunsch steht im Hinweis jeder weiteren Etappe, in der Aufgabe für Gegenlesen und Zusammenfassung und gilt nach
„Weitermachen“ weiter. Stand (`WunschStand`): `offen`, `erledigt`/`nicht` **nur**, wenn das Modell es ausdrücklich sagt – in einer Abschlussmeldung zählt
„Erledigt“ erst, wenn der Abschluss angenommen ist (rote Tests: nicht); am Laufende wird aus `offen` neutral `dazu`. Dafür gibt es keine Prüfrunde
und kein Nachhaken.

**Vertrag für die Oberflächen** (PC und App zeigen nur an):
- Ereignis `steer` und Schnappschüsse (`run:live` → `steer`, App-Stand `steer`): `SteerAnzeige` `{ zwischen: true, at, attachments?, images? }`.
  `zwischen` = als Blase ans Ende des Chats (Ändern/Zurückziehen über `run:steer-edit`/`run:steer-cancel`, bis `injected` kommt), sonst wie
  bisher als Zeile über dem Eingabefeld. Im Store liegen die Angaben je Auftrag in `steering[runId]` (`SteerNote`, PC und App).
- `ChatMessage.steerId` (role user) = `id` des Ereignisses: Die Blase wird durch genau diese Nachricht ersetzt. Reihenfolge: erst `message`,
  dann `steer` `injected`. Folgeauftrag aus wartenden Nachrichten: alle Kennungen mit Leerzeichen getrennt; davor kommt `deferred` mit
  `zwischen` – ohne Hinweis, die Blase darf bis zur `message` stehen bleiben.
- `ChatMessage.zwischen` (role assistant, `ZwischenAntwort`): `auf` = beantwortete Kennungen (normale Schrift, nicht Teil der Schritte; ihre
  `toolCalls` folgen darunter), `wuensche` = Zeilen darunter (`wunschZeilen(m, activeRunId)`: „Kommt gleich dazu“ mit Uhr, „Erledigt“ mit
  Haken, „Nicht geschafft“ und „Kam dazu“ ruhig). `still` = angefangenes Stück davor; ohne Text zeigt `schnittVon` dafür keine Zeile „Unterbrochen“.
- Ereignis `wunsch` `{ id, text, stand }`: neuer Stand, `mitWunsch` übernimmt ihn (Main speichert ihn mit `setWunsch`). Ein neuer Wunsch kommt nie
  einzeln, sondern mit seiner Nachricht.
- Ältere App oder älterer PC: unbekannte Felder und Ereignisse werden übergangen, der Text ist schon sauber; ohne `zwischen` gilt die alte
  Anzeige. Alte Chats haben die Felder nicht. Export und geteilter Text nennen den Wunsch in einer Zeile, Suche und Kopie sehen nur den Text.

**Anzeige am PC und in der App** (PC: `components/WartendeBlasen.tsx`, `schritte/Wunsch.tsx`; App: `screens/Chat.tsx`, `lib/stuecke.ts`; gemeinsame Regeln: `core/zwischen.ts` Teil 4):
- Die wartende Nachricht zeichnet dasselbe Bauteil wie jede eigene Nachricht (`alsNachricht`). Darunter steht im Abstand, ohne eigenen Platz: „Forge antwortet nach diesem Schritt“
  (Welle 91: ein fester Satz, kein Wechsel mehr nach 3 Sekunden), bei einem Auftrag in der Warteschlange „Forge liest das, sobald der Auftrag dran ist“ (`liestSatz`; bei mehreren nur unter der letzten).
- **Sie springt nicht:** Laufender Schritt und Gedanke stehen darüber, die Wartezeile darunter, also dort, wo alles nach dem Einspeisen auch liegt. Fehlt die Wartezeile,
  bleibt ihr Platz frei. Ein offener Gedanke wird schon mit der Nachricht zur Zeile, „Unterbrochen“ steht im Abstand. `npm run ui-shots -- --nur=zwischen-antwort` misst es.
- Zwischen `message` und `steer` `injected` steht sie nie doppelt da (`wartendeBlasen` vergleicht `steerId`). Ans Ende rollt der Chat nur beim Absenden, nicht beim Einspeisen.
- **Ändern, Zurückziehen, Jetzt senden:** PC in der Leiste über der Blase (Maus oder Tab), geändert wird an Ort und Stelle; App nach langem Druck, „Ändern“ holt sie ins
  Eingabefeld. Liest Forge sie, während am PC noch getippt wird, kommt der angefangene Text ins Eingabefeld.
- **Der Auftrag endet vorher:** Sie wandert von `steering[runId]` nach `folgt[sessionId]` und bleibt ohne Knöpfe stehen, bis die `message` mit ihrer `steerId` kommt. Endet der
  nächste Auftrag ohne sie, steht sie als „Nicht zugestellt“ da, nach „Stopp“ im Eingabefeld.
- Eingereihtes („für danach“) bleibt über dem Eingabefeld. Vorleser hören den Stand, die Antwort und jeden neuen Stand des Wunsches (`vorleseSatz`).
- Ausprobieren ohne Modell: Mock-API bzw. App mit `?mock=1`, Auftrag „Baue die Exportseite um“ (`state/mockZwischen.ts`, für beide derselbe).

**Kein Neu-Einlesen:** Alles wird nur angehängt, Stufe, Werkzeugliste und `tool_choice` bleiben gleich. `test/w84-zwischen-cache.test.ts` misst es
mit den echten Vorlagen von Qwen 3.8, Qwen 4, NemoChonk und Muse über den ganzen Weg samt Neustart: höchstens das Stück, das beim
Unterbrechen noch unterwegs war (rund 10 Token). Ein Hybrid-Modell geht dafür wie bei „Jetzt senden“ bis zu seinem letzten Checkpoint
zurück, also höchstens bis zum Anfang der unterbrochenen Antwort.

**Der ganze Weg:** `test/w84-zwischen-ganzer-weg-e2e.test.ts` spielt es in der gebauten App durch (Mock-Modellserver, Handy-Client wie in der
Android-App, Blick ins Fenster; braucht eine Anzeige, unter Linux `xvfb-run -a`): Frage mit Wunsch vom Handy, am PC mit der Tastatur ändern,
zurückziehen, Fenster neu laden, eine eingereihte Nachricht mit „Jetzt senden“ dazu, Nachricht während der Schlussantwort. Geprüft wird die
Reihenfolge an PC und Handy, dass jede Blase genau einmal dasteht und beim Lesen nicht springt, und dass die nächste Anfrage mit der vorigen
Zeichen für Zeichen beginnt.

### 3.19 /init, Regel-Hierarchie, Zurückspulen, Hunks (Welle 14 Teil 2)

- **/init** (`core/memory/init.ts`, `main/rules.ts`, IPC `project:init-draft` / `project:init-save`, `InitDraft`): ohne Modell ein
  Vorschlag für `<Projekt>/FORGE.md` aus erkanntem Prüfbefehl (Einstellung > forge.json > Auto-Erkennung), Projektart, README-Absatz,
  package.json-Skripten, Ordnerstruktur und Repo-Karte. Abschnitte `INIT_SECTIONS` (Prüfbefehl, Projekt, Struktur, Wichtige Module) werden
  bei erneutem /init ersetzt; Kopf, eigene Abschnitte und `## Gelernt (Forge)` bleiben wörtlich; `## Fallen und Stil` wird nur angelegt.
  Geschrieben wird erst nach „Speichern“ im Dialog; `expectCurrent` verhindert, dass eine inzwischen geänderte FORGE.md überschrieben wird.
- **Regel-Hierarchie** (`core/memory/rules.ts`, `RunOptions.ruleFiles` / `globalRules`, Einstellung `agent.ruleFiles`, IPC `rules:global-*`):
  Systemprompt in fester Reihenfolge: Lernspeicher, globale `FORGE.md` (`<Datenordner>/FORGE.md`, `GLOBAL_RULES_FILE`), Projektgedächtnis,
  `CLAUDE.md`/`AGENTS.md` (Repo-Wurzel über `.git`, dann Projektordner; je Ordner erst CLAUDE.md, dann AGENTS.md; gleicher Inhalt einmal;
  je Datei höchstens `RULE_FILE_MAX_CHARS`). Fehlt alles, ist der Prompt byte-gleich wie vorher; dieselbe Funktion (`prefixParts`) baut den
  Vorwärm-Request. `FORGE.md` in Unterordnern steht nie im Präfix: Betritt ein Tool (`read_file`, `write_file`, `edit_file`, `list_files`,
  `outline`, `grep` mit `path`) einen Unterordner, hängt der Agent dessen Regeln (flach → tief, je `SUBRULES_MAX_CHARS`) mit
  `HARNESS_SUBRULES_PREFIX <rel>/FORGE.md` an die Tool-Ausgabe – einmal je Kontext (steht die Kennzeile schon im Verlauf, nicht erneut;
  nach Kompression/in einer Etappe wieder). KV-Diagnose: Baustein „Regeln (globale FORGE.md/CLAUDE.md/AGENTS.md)“.
- **Zurückspulen bis Nachricht N** (`main/rewind.ts`, IPC `session:rewind-preview` / `session:rewind`, `RewindPreview`, `RewindResult`,
  `ChatMessage.runId`): Die Auftrags-Nachricht trägt die `runId` (geht nie ans Modell). Aufträge ab N = runIds ab N, bei älteren Verläufen
  Sicherungen dieser Unterhaltung ab dem Zeitpunkt von N (nie die eines Auftrags vor N); neuester zuerst: erst „Rückgängig“ der
  Sicherungen, dann der git-Checkpoint für den Rest (Befehle). Konflikte (danach noch einmal geändert) bleiben unangetastet. Dann Verlauf
  0..N-1 (`sessions.truncateSession`, unvollständige Tool-Züge entfernt), auf Wunsch vorher eine Kopie „(vor dem Zurückspulen)“
  (`forkSession` mit Titel). Nur eigene Nutzer-Nachrichten, nie während eines Laufs dieser Unterhaltung; die Oberfläche nennt die
  Nachricht zusätzlich per `createdAt`/Text (Anzeige kann lokale Hinweiszeilen enthalten). Der Text von N kommt ins Eingabefeld.
- **Hunks** (`core/diff/hunks.ts`, `DiffHunk`, `EditPreview.hunks`, `PermissionDecision`, `permission:reply` mit `hunks`, IPC
  `run:file-diff` / `run:revert-hunks`, `RunFileDiff`): Blöcke = Änderungen mit 3 Zeilen Umgebung (Abstand ≤ 6 gleiche Zeilen = ein Block),
  dieselbe Rechnung in Agent, Hauptprozess und Oberfläche. Berechtigungskarte: ab 2 Blöcken je Block ein Haken; „Ausgewählte übernehmen“
  schickt die IDs, der Agent schreibt nur diese (`partialEditArgs`, prüft, dass die Blöcke noch dieselben sind – sonst nichts schreiben
  und Meldung), hängt `HARNESS_PARTIAL_PREFIX` mit den abgelehnten Blöcken an die Tool-Ausgabe, verwirft den Lesespeicher der Datei
  (nächstes edit_file erst nach read_file) und meldet `loop_guard` `partial`. Leere Auswahl = Ablehnen. Änderungspanel: je geänderter Datei
  mit Sicherung „Blöcke …“ (Sicherung → jetzt), abgewählte Blöcke verwerfen (Prüfsumme muss stimmen, Dateirechte bleiben); danach gilt der
  neue Inhalt als Nachher-Stand (Rückgängig bleibt möglich). Nicht für neue Dateien, Konflikte, aktive Läufe, Binär-/große Dateien und Dateien, die nicht in UTF-8 gespeichert sind. Bei edit_file
  rechnen Vorschau und Teilannahme mit genau den Zeilen, die edit_file ersetzt bzw. schreibt (Leerzeilen am Ende bleiben). Zurückspulen
  schreibt git-Pfade relativ zum Projektordner (wie die Sicherungen) und kürzt den Verlauf nicht, wenn inzwischen ein Auftrag läuft.
- **QoL Eingabefeld/Fertig-Karte**: `@` schlägt Dateien/Ordner vor (`files:suggest`, Breitensuche bis 20 000 Einträge, ohne
  node_modules/.git/Build-Ordner, forge.json `ignore` und `.gitignore` inkl. verschachtelter – `core/gitignore.ts`; Liste 10 s
  zwischengespeichert, nach `file_changed`/Laufende neu) und Symbole der schon gebauten Repo-Karte (`FileSuggestion.symbol`, setzt
  „`name` @pfad“ ein – angehängt wird die Datei wie bei @datei). Eingefügter Text ab 25 Zeilen bzw. über 2000 Zeichen steht als
  Platzhalter „[Eingefügt #n: …]“ mit Chip im Feld; beim Senden wird er unverändert eingesetzt (`renderer/lib/pastechips.ts`).
  Unter der Fertig-Karte „Geänderte Dateien (N)“: Diff je Datei (`run:file-compare` → `RunFileCompare`, Sicherung bzw. '' → jetzt) und
  „Nur diese Datei zurücksetzen“ (`run:restore-file`, neu angelegte werden gelöscht, nur nach Rückfrage; Konflikt nur mit `force`,
  Pfad muss im Projekt liegen; beide Kanäle nicht über Fernzugriff).

### 3.20 Dateien ziehen, Volltextsuche, HTML-Vorschau, Hooks (Welle 14 Teil 3)

- **Dateien ziehen/einfügen** (`renderer/lib/dropfiles.ts`, `Composer.tsx`, Preload `files2.pathFor` = `webUtils.getPathForFile`):
  Dateien irgendwo ins Fenster ziehen bzw. mit Strg+V einfügen. Mit Pfad → Anhang wie 📎 (max. `ATTACHMENT_MAX_FILES`, Main liest den Text,
  Binärdateien abgelehnt); ohne Pfad (z. B. aus dem Browser) → Textblock `Datei <name>:` mit Code-Zaun an der Cursorposition. Ordner, Bilder
  (kein Bild-Modell) und Binärdateien werden mit Meldung abgelehnt. Linux-Dateimanager: `text/uri-list` bzw. `x-special/nautilus-clipboard`
  mit `file://`-Adressen → Pfade. Main: `will-navigate` nur innerhalb der App-Seite (`main/nav-guard.ts`), eine gezogene Datei öffnet nie
  als Seite.
- **Volltextsuche über Chats** (`main/chat-search.ts`, `core/search-terms.ts`, IPC `session:search`, `ChatSearchHit`): nur Oberfläche
  (Seitenleiste ab `CHAT_SEARCH_MIN_CHARS` Zeichen, 250 ms verzögert). Durchsucht Titel/Tags und den sichtbaren Text von Nutzer- und
  Assistenten-Nachrichten (ohne Harness-Blöcke/-Nachrichten, Anhänge, Tool-Ausgaben, Nachdenken); alle Wörter bzw. „Phrasen“ in derselben
  Nachricht, neueste Unterhaltung zuerst, je Unterhaltung `CHAT_SEARCH_MAX_MATCHES` Ausschnitte. Index je Datei (mtime/Größe) im Speicher.
  Klick → `openSessionAt` (Sprung zur Nachricht, kurz hervorgehoben). **Der Agent hat keinen Zugriff** (kein Tool, nichts in RunOptions,
  kein Kern-Modul; Regel 5a); der Kanal ist nicht im Fernzugriff.
- **HTML-Live-Vorschau** (`renderer/lib/htmlpreview.ts`, `PreviewPane.tsx`): `.html/.htm` öffnen als Seite in einem iframe mit
  `sandbox=""` (keine Skripte, Formulare, Popups, kein Zugriff auf Forge) und `srcdoc`; vorne im head eine CSP (`PREVIEW_CSP`: kein Netz,
  nur eingebettete Styles und data:-Bilder/-Schriften) und `<base target="_blank">` (Links öffnen nichts); `<base>`/Meta-Weiterleitungen
  entfernt; lokale Stylesheets (`<link rel=stylesheet>` relativ zur Seite, im Projekt) eingebettet. Umschalter Vorschau/Code, ↻; ändert ein
  Lauf der Unterhaltung die Datei oder ein CSS, lädt die Vorschau neu (`file_changed`). Skripte laufen bewusst nicht (für JS: ↗ extern).
- **Hooks** (`core/hooks.ts`, `main/hooks.ts`, forge.json `hooks`, `ForgeHooksSchema`, `RunOptions.hooks`, `RunEvent` `hook`, IPC
  `hooks:state|decide|list|revoke`, Einstellung `agent.hooks`): `afterEdit` (nach erfolgreichem write_file/edit_file, `match` = Dateimuster,
  `{file}` = Pfad in Anführungszeichen, nur sichere Zeichen; Ergebnis mit `HARNESS_HOOK_PREFIX` an der Tool-Ausgabe; ändert der Hook die
  Datei, wird der Lesespeicher verworfen – edit_file erst nach read_file; vor der Syntaxprüfung), `beforeCommand` (vor run_command,
  run_background, verify mit Ziel; `match` = Befehlsmuster, greift auch in verketteten Befehlen; Exit ≠ 0, Zeitlimit oder Startfehler sperren:
  `HARNESS_HOOK_BLOCKED`, keine Rückfrage, nichts ausgeführt), `onFinish` (nach erfolgreichem Abschluss mit Änderungen, vor `done`; nur
  Anzeige). Umgebung: `FORGE_HOOK_EVENT`, `FORGE_PROJECT`, `FORGE_FILE`/`FORGE_FILE_REL`, `FORGE_COMMAND`, `FORGE_CHANGED_FILES`;
  Zeitlimit je Hook `timeoutSec` (Standard 60, max. 600). **Nur nach Freigabe:** `<Datenordner>/hook-approvals.json` merkt je Projekt die
  Entscheidung für genau eine Prüfsumme (`hooksHash`, sha256 über die normalisierten Hooks); jede Änderung an den Hooks (auch durch das
  Modell) → Status `changed`, sie laufen erst nach neuer Freigabe (Karte im Chat). Main übergibt dem Lauf nur exakt freigegebene Hooks
  (Stand bei Laufbeginn). Fehlerhafte Hooks reißen den Prüfbefehl in forge.json nicht mit. Plan-Modus/ohne Tools: keine Hooks. Nichts davon
  steht im Prompt (KV-Cache unberührt). Freigeben/Ablehnen nur am PC (Kanäle nicht im Fernzugriff).
  **Welle 89:** Ändert ein Aufruf mehrere Dateien (`find_symbol` mit `new_name`, `ToolResult.changedPaths`), laufen `afterEdit`-Hook und
  Syntaxprüfung je Datei – höchstens `NACHLAUF_MAX_DATEIEN` = 20 im Hauptordner, Ereignisse `hook`/`syntax_check` je Datei wie sonst – und
  das Ergebnis hängt als EIN Anhang an der Ausgabe („[Harness] Nachlauf für N geänderte Dateien:“, je Hook-Befehl und für die grünen
  Syntaxprüfungen eine Sammelzeile, Fehler mit Dateiname, vom Hook veränderte Dateien verlieren den Lesespeicher). Vorher: nur gemeldet.
- **Prüfung Welle 14 Teil 3:** Ziehen/Einfügen: bekannte Text-Endungen (.ts, .svg …) gelten vor dem MIME-Typ des Systems als Text. HTML-Vorschau:
  `PreviewFile.rev` zählt jedes Neuladen, das eingebettete CSS wird dann neu gelesen (`loadPreviewCss`). onFinish nach Etappen nur, wenn eine
  Etappe etwas geändert hat. forge.json ohne `"hooks"` (auch kaputt) = keine Hooks. Freigabe-Karte zeigt Steuer-/Richtungszeichen als ⟨U+XXXX⟩.
  Sprung aus der Suche: Nachricht über `createdAt` (Index nur Rückfall).

### 3.21 Auto-Update über GitHub-Releases (Welle 15: `main/updater.ts`, `main/updater-wire.ts`, `scripts/release-manifest.mjs`)

- **Nummern** (Welle 81, `build/ausgabe.json`, `scripts/ausgabe.mjs`, `core/ausgabe.ts`): je `{ build, hotfix }` für `windows`, `linux` und `app`. Vor
  jedem Herausgeben zählt man genau einmal hoch und legt die Datei mit in den Commit: `node scripts/ausgabe.mjs hotfix` (nur `hotfix` + 1) oder
  `gross` (`build` + 1, `hotfix` 0), ohne Angabe für Windows und Linux, mit `app` für die Handy-App, mit `alle` für alle drei. Verglichen wird
  überall erst `build`, dann `hotfix` (`vergleicheAusgabe`), fehlt `hotfix`, ist es 0; angezeigt wird „Build 115 - Hotfix 1“, ohne Hotfix „Build 115“
  (`ausgabeText`). In Manifesten steht `hotfix` nur, wenn es größer als 0 ist. Fassungen vor Welle 81 kennen nur `build`: Sie übergehen Hotfixe und
  finden das nächste große Update wie bisher. Die Laufnummer der Actions spielt keine Rolle mehr (die Zählung hängt nicht am Repository).
- **Was die Workflows bauen:** `hotfix` 0 = großes Update, `windows.yml` (Job `portable`), `linux.yml` und `android.yml` bauen voll. `hotfix` > 0 =
  kleiner Patch: nur der Job `patch` in `windows.yml`; Linux baut nicht und bekommt die Änderungen mit dem nächsten großen Update; die App wird auch
  dann ganz gebaut, aber nur mit hochgezählter Nummer. `ausgabe.mjs pruefen <plattform> [--patch]` fragt vor dem Bau und noch einmal vor dem
  Herausgeben, was schon veröffentlicht ist: höhere Nummer = weiter; derselbe Commit = ersetzen; ältere Nummer = nichts; gleiche Nummer mit anderem
  Commit = nichts, und rot („Hochzählen vergessen“), wenn sich am Programm etwas geändert hat. Antwortet GitHub nicht eindeutig: Abbruch.
- **Build-Kennung:** `electron.vite.config.ts` bzw. `mobile/vite.config.ts` setzen `__FORGE_BUILD__` und `__FORGE_HOTFIX__` (Umgebung `FORGE_BUILD`,
  `FORGE_HOTFIX` aus `ausgabe.mjs env`, lokal 0), am PC `__FORGE_HUELLE__` (siehe „Kleine Patches“) und `__FORGE_SHA__` (`FORGE_SHA` = `github.sha`, sonst `git rev-parse HEAD`); `__FORGE_COMMIT__` = erste 7 Zeichen. IPC `app:info`
  liefert zusätzlich `build`/`hotfix`/`sha`.
- **manifest.json** je Release (`forge-windows`, `forge-linux`, `forge-remote`; `UpdateManifestSchema`): `schemaVersion` 1, `platform`, `build`,
  `sha`, `date`, `file`, `size`, `sha256`, `changes` (Commit-Betreffs seit dem vorigen Build dieser Plattform, Desktop ohne `mobile/`, App nur
  `mobile/`; vorheriges Manifest per `gh release download … -p manifest.json`), `history` (letzte 20 Builds), Windows zusätzlich `installer` und
  `huelle`. Workflows: `fetch-depth: 0`, `concurrency` je Release, `gh release create … --target <sha>`.
- **Prüfen** (`Updater.check`): `GET {api}/repos/void-c0de/Forge/releases/tags/forge-{windows|linux}`, mit Token des Benutzers `Authorization: Bearer <Token>`, sonst ohne Anmeldung, dann
  das Asset `manifest.json` mit `Accept: application/octet-stream`. Weiterleitungen (signierte Download-Adresse) werden **ohne Token** verfolgt;
  Asset-Adressen außerhalb der API werden abgelehnt. Neuer Build = höhere Nummer (Build, dann Hotfix) und anderer Commit (`isNewer`). Änderungen aus
  `history` seit dem eigenen Build (`offerChanges`). Ablaufdatum aus `github-authentication-token-expiration`. Automatisch mit
  `updates.autoCheck` in der gepackten App: 20 s nach dem Start, dann stündlich (`UPDATE_CHECK_INTERVAL_MS`), läuft ein Auftrag: 5 min
  später. Schalter aus: von selbst keine Anfrage, nur auf Klick. Hinaus geht nur `User-Agent: Forge-Updater` (und der Token), nichts über
  Benutzer oder Gerät.
- **Ohne Token** (`Updater.anfrage`/`apiFehler`, `core/update-pause.ts`, gilt auch für die App 3.22): Ist das Projekt öffentlich, geht alles wie mit Token
  (Suchen, Versionsliste, Laden über `releases/assets/<id>` mit `Accept: application/octet-stream`); `UpdateStatus.ohneZugang` = GitHub hat
  zuletzt ohne Anmeldung geantwortet.
  - **404 (Projekt privat):** `lastResult: 'ohne-token'`, ruhig „Für Updates braucht Forge gerade noch deinen Zugang zu GitHub“, kein Fehler, keine
    Meldung, die aufspringt. Pause `zugang`: automatisch erst wieder nach 24 h; endet mit einer gelungenen Suche oder einem neuen Token.
  - **403/429 (60 Anfragen je Stunde und Anschluss):** `lastResult: 'warten'`, Satz mit Uhrzeit. Pause `limit` bis `retry-after`, sonst
    `x-ratelimit-reset` (mit GitHubs Uhr aus `Date` gerechnet), sonst eine Stunde; bis dahin auch auf Klick keine Anfrage. Ein Token umgeht sie.
  - **404, aber GitHub hat schon einmal ohne Token geantwortet:** Das Release fehlt bei jedem Build ein paar Sekunden (die Aktion löscht es und legt es neu
    an). `lastResult: 'warten'`, „Das Release wird vielleicht gerade erneuert …“, das Angebot bleibt, keine Pause. Erst wenn es 24 h lang fehlt,
    gilt das Projekt wieder als privat.
  - Pausen und das Wissen „öffentlich“ überleben einen Neustart: `<Standard-Datenordner>/update-pause.json` `{ v: 1, grund, seit, bis, offen?, fehltSeit? }`
    (`grund: 'keine'` = nur die Notiz), App `forge.updatePause`.
  - **401 mit Token:** dieselbe Anfrage einmal ohne ihn, der Rest des Vorgangs ebenso. Gelingt das, bleibt alles ruhig (die Zeile am Feld sagt, dass
    der Token nicht mehr gebraucht wird). Kommt auch dann 404/401: `token.invalid`, „Der Zugang für Updates ist abgelaufen oder ungültig – neuen eintragen“.
- **Installieren** (`Updater.install({ whenIdle })`): Download mit Fortschritt (Leerlauf 60 s = Abbruch), Größe + sha256 aus dem Manifest
  (falsch → nichts ersetzt). Läuft ein Auftrag: ohne `whenIdle` Fehler (Oberfläche fragt „Nach dem Auftrag aktualisieren?“), mit `whenIdle`
  Phase `waiting` bis kein Auftrag mehr läuft. Linux (`$APPIMAGE`): `.<Name>.update-<zufall>` im selben Ordner, `chmod 755`, `rename` über das
  AppImage, `app.relaunch({ execPath: AppImage })`, beenden. Windows (`PORTABLE_EXECUTABLE_FILE`): `<Name>.new.exe` daneben, `.cmd` in %TEMP%
  (`windowsReplaceScript`: wartet per PID, `move /y` mit Wiederholung, `start`, löscht sich; Pfade über `FORGE_UPD_SRC/DST/PID/SCRIPT`),
  gestartet mit `helperSpawnOptions` (`cmd.exe /d /v:off /s /c ""…""`, **nicht** losgelöst, unsichtbare Konsole, cwd = Ordner der exe). Das
  Skript hat zwei Stufen: Stufe 1 startet sich per `start "" /b` in derselben unsichtbaren Konsole als Stufe 2 und endet; Stufe 2 gehört
  nicht mehr zum Job-Objekt von Forge (überlebt das Beenden), tasklist/ping öffnen kein Konsolenfenster. Forge beendet sich erst nach dem
  Ende von Stufe 1 (Exit-Code ≠ 0 bzw. Startfehler = Meldung, kein Beenden). Nicht gepackt (npm run dev), deb/tar.gz/Ordner: `canInstall`
  false mit Hinweis.
- **Kleine Patches (Welle 81, nur fest installiertes Windows):** Das Programm steckt vollständig in `resources/app.asar`, ein Hotfix tauscht nur
  diese Datei.
  - **Hülle** (`scripts/huelle.mjs`): Kennung über alles andere – Fassung von Electron und electron-builder aus `package-lock.json`,
    `electron-builder.yml` ohne Kommentare, `build/**` ohne `ausgabe.json`, die Angaben aus `package.json`, die in der exe landen. Unter Windows und
    Linux gleich. Hat sie sich seit dem großen Bau geändert, bricht der Job ab: „braucht ein großes Update“.
  - **Release `forge-windows-patch`** (`scripts/patch.mjs`, immer nur der neueste): die mit brotli gepackte app.asar (1,5 statt 94 MB) und als eine
    Zeile JSON im Text des Releases alle Angaben (`UpdatePatchSchema`: Manifest + `hotfix`, `huelle`, `asar` = Größe und sha256 entpackt). Ersetzt
    wird ohne Lücke: neue Datei, dann Text, dann alte Datei weg. `patch.mjs probe` startet die gebaute App vorher wirklich.
  - **Prüfen** (`Updater.fetchBeste`): Liegt im großen Release nichts Neueres, eine weitere Anfrage an das Patch-Release. Angeboten wird der Patch nur
    bei gleichem `build`, höherem `hotfix` und gleicher `huelle` (`patchPasst`). Fehlt etwas, ist etwas kaputt oder greift das Abfragelimit, bleibt
    das Ergebnis der normalen Suche stehen. Die einzelne Forge.exe bekommt nur den Hinweis (`umzug.patch`) neben „Fest installieren“.
  - **Einspielen:** nach %TEMP% laden, Größe + sha256, entpacken (nie mehr als angekündigt), noch einmal Größe + sha256, als `app.asar.neu` ablegen,
    die laufende Datei als `app.asar.alt` sichern (`asarSichern`, mit `process.noAsar`), beenden. `windowsPatchScript` (liegt als
    `app.asar.probe.cmd` daneben): wartet auf das Ende, sichert noch einmal, falls `.alt` inzwischen fehlt (Forge von Hand neu gestartet), schiebt
    `.neu` über `app.asar` (ein Schritt: eine der beiden liegt immer da, auch bei Stromausfall), startet Forge mit `FORGE_UPD_PROBE=1`.
  - **Probe** (`installation.ts` `probeBeginnen`/`probeBestanden`): Fragt das Fenster zum ersten Mal `update:status`, löscht Forge `app.asar.alt` –
    daran sieht das Skript den Erfolg (ist die Datei gerade gesperrt, versucht Forge es weiter). Ein Fehler beim Start, auch erst beim Aufbau des
    Fensters, beendet Forge in dieser Zeit, statt ein Fehlerfenster zu zeigen oder unsichtbar weiterzulaufen. Endet Forge vorher
    (dreimal kein Prozess), kommt `.alt` zurück und Forge startet mit der Meldung aus `update-fehler.txt`. Solange es läuft, wartet das Skript nur
    (höchstens rund 30 min, dann ohne Rückfall); ein laufendes Forge hält die Datei ohnehin offen. Schließt der Benutzer Forge gleich wieder, zählt
    das als bestanden, außer die Seite steht schon über 3 s und hat sich nie gemeldet (weißes Fenster) oder nach 60 s steht noch keine.
  - **PC während der Probe aus:** Liegen `.alt` und das Skript beim nächsten Start noch da, gilt er wieder als Probe, und `start.ts` startet das Skript
    noch einmal, nur zum Aufpassen (`FORGE_UPD_WACHE=1`, ohne Tausch). Eine Fassung, die nicht startet, bleibt so nie liegen.
  - Electron prüft die app.asar nicht gegen eine Prüfsumme in der exe (Fuse `EnableEmbeddedAsarIntegrityValidation` ist aus). Der Zwischenspeicher
    für übersetzten Code (`start.ts`) nimmt nie alten Code zu neuer Datei: Node vergleicht Länge und Prüfsumme des Quelltexts.
  - **„Andere Version“** listet nur große Updates. Wer mit laufendem Hotfix denselben Build wählt, bekommt ihn ohne Hotfix und bleibt darauf
    festgehalten. `update-pin.json` kennt weiter nur `build`.
- **Prüfung Welle 15 (Robustheit):** Vor dem Download wird das Release **frisch** abgefragt (es wird bei jedem Push mit neuen Asset-Adressen
  ersetzt; ist es nicht mehr neuer → Phase `idle`, `lastResult` `aktuell`, Hinweis). Geschrieben wird über ein FileHandle (Datei nicht
  anlegbar/Platte voll = Meldung statt Absturz/Hängen), mit `fsync` vor dem Umbenennen; Zeitlimit bis die Download-Antwort beginnt
  (`requestTimeoutMs`, Standard 30 s), vorzeitiges Verbindungsende = „Download unvollständig“; Zeitlimits immer als deutsche Meldung
  (`TIMEOUT_MESSAGE`). `start()` löscht Reste abgebrochener Updates (`leftoverFiles`: `<Name>.new.exe` bzw. `.<AppImage>.update-*`, älter als
  10 min). `releaseUrl` nur `https://github.com/…`. Neuer Token während einer laufenden Prüfung: erst deren Ende abwarten, dann neu prüfen.
  Windows-Test, der das Hilfsskript echt ausführt (Pfad mit Leerzeichen/Umlauten/&/()/%/!): `test/welle15-win-replace.test.ts`, läuft in
  der Windows-Action vor dem Bau.
- **Token** (`updater-wire.ts`): nur druckbare ASCII-Zeichen (unsichtbare Zeichen aus dem Kopieren = klare Meldung);
  `<Standard-Datenordner>/update-token.json` (`{ v: 1, mode: 'safeStorage'|'plain', data }`, schon die tmp-Datei 0600) – nicht in
  settings.json, nie über IPC zurück, an die App nur auf Klick („An Handy senden“, 3.22). Linux ohne Schlüsselbund (`basic_text`) = `encrypted: false` (Hinweis).
- **IPC** (nur lokale Fenster, nicht im Fernzugriff): `update:status|check|install|cancel|setToken`, Ereignis `update:statusChanged`
  (`UpdateStatus`). Einstellung `updates.autoCheck` (Standard an; alte Absender ohne Abschnitt ändern ihn nicht, die App nie).
- **Oberfläche:** Knopf oben rechts (`UpdateButton.tsx`, nur mit Update; Lila-Blau-Verlauf, GSAP-Glanz `lib/shine.ts`, pausiert per
  `isModelBusy`/verstecktem Fenster/Animationen aus), Karte „Update Build N“ (Änderungen, Fortschritt, Prüfen, Warten, Fehler, Frage bei
  laufendem Auftrag), Warnknopf „Zugang für Updates“ bei `token.invalid`. Einstellungen → Updates (`UpdateSettings.tsx`): Version/Build/Commit, „Jetzt
  suchen“ (geht immer; braucht es gerade den Zugang, steht „Zugang eintragen“ daneben), Token-Feld „GitHub für Updates (optional)“ mit
  Anleitung, „Automatisch nach Updates suchen“.

### 3.22 Auto-Update der Android-App (Welle 15 Punkt 5/6: `mobile/src/lib/updater.ts`, `update-native.ts`, `ForgeUpdatePlugin.java`)

- **Prüfen** (`AppUpdater.check`): wie am PC gegen `GET {api}/repos/void-c0de/Forge/releases/tags/forge-remote`, dann `manifest.json`
  (`platform: 'android'`, `file` muss `*.apk` ohne Pfad sein). Neuer Build = höhere Nummer (Build, dann Hotfix) und anderer Commit; eigene Version aus
  `__FORGE_BUILD__`/`__FORGE_HOTFIX__`/`__FORGE_SHA__` (mobile/vite.config.ts). `versionCode` = `build` · 100 + `hotfix` (höchstens 99 Hotfixe je Build). Mit „Von selbst nach Updates suchen“ aus geht von selbst **keine Anfrage** hinaus, im
  Browser (kein natives Plugin) nie eine. Automatisch 15 s nach dem Start, dann alle 6 h und beim Zurückkehren in die App, wenn fällig.
  Ohne Token, bei 404, beim Abfragelimit und bei abgelehntem Token (401) wie am PC (3.21 „Ohne Token“), auch die Pausen.
- **Native Seite** (Capacitor-Plugin `ForgeUpdate`, in `MainActivity` registriert): `request` (GET, Token nur an die erste Adresse und
  nur, wenn sie `https://api.github.com` ist – sonst `INSECURE_URL`, auch nativ erzwungen; ohne Token ohne Anmeldung; Weiterleitungen selbst
  verfolgt **ohne Token**, nur https, Body begrenzt; liefert Status, Ablaufdatum und die Angaben zum Limit; `User-Agent: Forge-Updater`), `download` (erst nach `cacheDir/updates/<file>.part`, nach vollständigem Lesen umbenannt – eine
  halbe Datei trägt nie den Endnamen, eine vorhandene fertige APK bleibt bei Fehlern unberührt; sha256 mitgerechnet, Ereignis
  `progress`, mehr als `size` Bytes = Abbruch, höchstens 200 MB, Lese-Zeitgrenze 60 s, `cancel`; Antwort erst nach dem Aufräumen),
  `cleanup(keep)` (kanonischer Vergleich – `getCacheDir()` liegt oft hinter dem Symlink `/data/user/0`), `discard`,
  `canInstall` (`canRequestPackageInstalls`), `openInstallSettings` (`ACTION_MANAGE_UNKNOWN_APP_SOURCES` für `package:de.forge.remote`),
  `install` (sha256 erneut, `FileProvider` `${applicationId}.fileprovider` + `ACTION_VIEW` `application/vnd.android.package-archive`,
  ab Android 7). Fehlercodes (`NETWORK`, `TIMEOUT`, `STALLED`, `CANCELLED`, `TOO_LARGE`, `NO_SPACE`, `INSECURE_URL`, `HTTP_<n>` (Antwort der API),
  `DL_<n>` (Antwort des Download-Servers nach der Weiterleitung), `NO_PERMISSION`, `HASH_MISMATCH`, `NOT_FOUND`, `UNSUPPORTED`, `BAD_NAME`, `IO`) → deutsche Meldungen (`nativeMessage`).
  Manifest: `REQUEST_INSTALL_PACKAGES`, `file_paths.xml` `cache-path updates/`.
- **Installieren** (`AppUpdater.install`): Release frisch abfragen, laden (Fortschritt), Größe + sha256 prüfen (falsch → verworfen),
  dann Phase `ready` → Erlaubnis prüfen: fehlt sie → `needsPermission` + „Einstellung öffnen“; beim Zurückkehren (`resume`) mit
  Erlaubnis geht es sofort weiter (Android meldet die Rückkehr doppelt – `resume` wertet sie nur einmal aus; Doppeltipp öffnet nur einen
  Dialog). Phase `installing` = Android-Dialog offen; zurück ohne Installation → wieder `ready` („Installieren“
  ohne neuen Download). „Erneut versuchen“ braucht nur das Angebot (fragt ohnehin frisch ab) – auch nach einer wiederhergestellten und
  dann verschwundenen APK. manifest.json mit mehr als 200 MB (`APK_MAX_BYTES`) wird abgelehnt. JVM-Test des Plugins:
  `mobile/test-native/run.sh` (Attrappen der Android-/Capacitor-Klassen, HTTPS-Testserver; auch in der Action Android-APK). Die geprüfte APK wird gemerkt (`forge.updatePending`): beendet Android die App (z. B. beim Erteilen der
  Erlaubnis), stellt `start()` den Zustand wieder her; ist der Build inzwischen installiert, räumt `start()` den Cache auf.
- **Speicher**: Capacitor Preferences `forge.updateToken`, `forge.updateAuto` (Standard an), `forge.updatePending`, `forge.updatePause`. Der Token steht nie im
  Zustand der Oberfläche (`AppUpdateStatus.token` nur `set`/`invalid`/`expiresAt`). Entkoppeln behält den Update-Zustand.
- **Oberfläche**: `UpdatePill` oben rechts in Sitzungen/Status/Galaxie (Chat kompakt), Lila-Blau-Verlauf mit GSAP-Glanz
  (`lib/shine.ts`, pausiert im Hintergrund, während eines Auftrags und bei reduzierter Bewegung); `UpdateSheet` „Update Build N“
  (Änderungen, Fortschritt, Abbrechen, Erlaubnis-Hinweis, Fehler); Karte „Updates“ im Status (`UpdatesCard`: Version, Token-Feld mit
  Anleitung, Schalter, „Jetzt prüfen“). Mock: `?mock=1&update=1[&updphase=downloading|perm|ready|error]`.
- **Token vom PC** (optional): Einstellungen → Updates → „Token an die Handy-App geben“ listet die verbundenen Geräte; „An Handy senden“
  (mit Rückfrage) → IPC `update:sendToken({ clientId })` (nur lokales Fenster, **nicht** in `ALLOWED_CALLS`) → `sendTokenToDevice` →
  `RemoteServer.pushToDevice(id, 'update:tokenPush', { token, pc })`: nur an genau diese angemeldete Verbindung, nur bei privater
  Adresse (Heimnetz/VPN; `ws://` über das Internet wird abgelehnt), nie über `forward`/`FORWARD_EVENTS`, Protokoll ohne Inhalt. Die
  App prüft den Token (`normalizeToken`), speichert ihn, meldet „Update-Token vom PC „…“ übernommen“ und prüft sofort.

### 3.23 Plattform-Neutralität (Welle 15 Punkt 8: `main/models.ts`, `core/model-fallback.ts`, `renderer/lib/ctxsource.ts`)

- **Modell-ID-Rückfall**: `getModelsInfo` liefert `ModelsInfo.fallback = { wanted, used }`, wenn die eingestellte ID weder in
  `/v1/models` steht noch in `llama-swap.yaml` als Modell (auch `unlisted`) oder Alias (`aliases:` als Liste oder `[a, b]`) bekannt ist.
  Wahl (`pickAvailableModel`): exakt → Alias/unlisted → gleiche ID bis auf Groß/Klein → geladenes Modell (`/running`) → einziges →
  erstes. Leere/nicht abrufbare Liste → ID unverändert (der Request meldet den echten Fehler). `resolveModelId` fragt bei einem Treffer
  aus dem Zwischenspeicher einmal frisch nach und wirft nie. Genutzt von Auftrag (`runs.ts execute`, danach `RunEvent`
  `{ type: 'model_fallback'; runId; wanted; used; text }`, Sitzung merkt sich das Modell, die Einstellung bleibt), Vorwärmen (still,
  dasselbe Modell wie der nächste Auftrag), Zusammenfassen (`CONTEXT_COMPRESS summarize`) und Lernen aus Dateien. Oberfläche: Toast
  einmal je Paar, Titelleiste zeigt das genutzte Modell, Chip mit gelbem Rahmen + Hinweis in der Liste; App: Toast, Status-Karte
  „Modell … (statt …)“. Texte: `modelFallbackText` (deutsch).
- **Kontextfenster mit Quelle**: `ContextStats.contextWindowSource?: 'server' | 'settings' | 'estimated'` (`ContextWindowSource`).
  `estimated` = der Server meldet n_ctx nicht (`/upstream/<id>/props`, `/props`), Rückfall `DEFAULT_CONTEXT_WINDOW` → Anzeige
  „geschätzt“ im Ring, im Kontext-Dialog (mit Erklärung) und in der App. „Verbindung testen“ (`MODEL_PROBE`) liefert zusätzlich
  `source` und `modelFallback { wanted, used, text }` (`probeWindow` in `main/models.ts`).
- **Plattformwerte**: Windows-Systemprogramme mit vollem Pfad (`windowsSystemTool`: `%SystemRoot%\System32\<name>.exe`) für
  taskkill/tasklist/netstat und im Update-Hilfsskript (tasklist/find/PING, Stufe 2 über `%FORGE_SYS%\cmd.exe`); Stufe 1 über einen
  absoluten `%ComSpec%`, sonst System32. Programme, die mit dem Projektordner als `cwd` starten, nie ohne Pfad (Node/libuv durchsucht
  unter Windows zuerst den Arbeitsordner): Befehle/Prüfbefehl/Hooks/Hintergrund-Prozesse über `windowsCmdExe()`
  (`%SystemRoot%\System32\cmd.exe`), git-Checkpoints über `gitExecutable()` (nur absolute PATH-Einträge, `.com` vor `.exe`; kein git
  → Checkpoint entfällt). iGPU-Wahl/`DRI_PRIME` und der
  Schalter „Oberfläche auf iGPU rendern“ nur unter Linux. FORGE.md in Unterordnern (`subfolderRules(cwd, target, isDir, platform)`):
  Windows/macOS ohne Groß/Klein, `rel` in der Schreibweise der Platte, Kette ab dem Projektordner; „schon im Kontext?“ per
  `hasSubRulesMarker`. Echte Windows-Prüfung: `test/welle15-platform-win.test.ts` in der Windows-Action.
- **Befehls-Ausgabe unter Windows lesen (Welle 91, `core/tools/ausgabe-kodierung.ts`, `test/w91-ausgabe-kodierung.test.ts`):** In eine
  Leitung schreiben Programme dort in drei Kodierungen: UTF-8 (node, git), OEM der Konsole (cmd selbst: `dir`, `echo`, Meldungen;
  deutsch 850, englisch 437) und die Windows-Kodierung (ältere Programme; 1252). Forge las alles als UTF-8, Umlaute kamen als
  Ersatzzeichen an. Jetzt entscheidet `dekodiere(bytes, seiten)` (reine Funktion) je Zeile: gültiges UTF-8 bleibt; eine Zeile, die
  überwiegend UTF-8 ist, bleibt UTF-8 (ein Ersatzzeichen statt Müll); sonst wird sie mit OEM und mit der Windows-Kodierung gelesen, und es
  gewinnt die Lesart, die Wörter ergibt (Buchstaben in Wörtern üblicher Schreibung zählen, häufige wie äöüß mehr; wild geschriebene
  Wörter zählen dagegen; Gleichstand: zuletzt gewählte Kodierung, sonst OEM). Gegenprobe (`test/w91-ausgabe-gegenprobe.test.ts`): Ein
  nicht belegtes Byte schließt die Lesart aus (0x81 ist bei cmd „ü“, in 1252 gibt es das Byte nicht), Rahmenlinien aus mindestens zwei
  Zeichen zählen für OEM („└───SRC“ kam sonst als „ÀÄÄÄSRC“ an), ein Sonderzeichen mitten im Wort zählt dagegen („gr÷▀e“ statt „größe“
  hinter „ in 1252), ° ± § zählen leicht, ein einzelner Buchstabe für sich zählt kaum. Eingebaut: 437, 850, 858, 1252;
  andere OEM-Seiten zählen wie 850, andere Windows-Seiten wie 1252; steht der Rechner ganz auf UTF-8 (65001), wird nichts umgedeutet.
  `systemSeiten()` liest OEMCP/ACP einmal aus der Registry (`reg query`, voller Pfad, nur lesen) und erst dann, wenn eine Ausgabe kein
  gültiges UTF-8 ist – kein Aufruf beim Start eines Auftrags. Linux/macOS: unverändert UTF-8. Gilt überall, wo Forge Befehls-Ausgaben
  liest: `runShell` (run_command, Prüfbefehl, gestufte Prüfung, Hooks, Syntaxprüfung), die Live-Anzeige (`liveOutput`) und
  Hintergrund-Befehle (`BackgroundRegistry`). Blöcke: `ausgabeLeser` hält den Anfang eines UTF-8-Zeichens zurück, bis sein Rest da ist
  (höchstens 3 Bytes; `ende()` gibt ihn am Schluss aus); die Kürzung auf Anfang und Ende schneidet kein Zeichen mehr durch.
  **Bewusst kein `chcp 65001`:** Es wäre ein zweites Programm vor jedem Befehl (Zeit), stellt die Kodierung für alle Kindprozesse um
  (fremde Programme schrieben anders als im Terminal des Benutzers) und ändert, wie cmd Stapeldateien liest; Befehlszeile, Exit-Code,
  Anführungszeichen und Stopp bleiben so Byte für Byte wie bisher. **Python:** `pythonUmgebung` setzt unter Windows
  `PYTHONIOENCODING=utf-8` (nur Ein-/Ausgabe; verhindert den Abbruch bei € oder ✓), aber nur, wenn weder `PYTHONIOENCODING` noch
  `PYTHONUTF8` noch `PYTHONLEGACYWINDOWSSTDIO` gesetzt ist – eine Vorgabe des Benutzers hat Vorrang. `PYTHONUTF8=1` setzt Forge nicht:
  es änderte auch, wie Skripte ihre eigenen Dateien lesen.
- **Fernzugriff**: `IPC.REMOTE_PING = 'remote:ping'` (in `ALLOWED_CALLS`, antwortet `{ t }` ohne Handler). Die App schickt es beim
  Zurückkehren (`ForgeClient.retryNow` bei bestehender Verbindung, Frist `resumePingMs`, Standard 4 s); ohne Antwort wird der Socket
  ersetzt (alte PCs antworten mit „nicht erlaubt“ – zählt als lebendig). `REMOTE_SNAPSHOT` liest den Live-Puffer erst nach dem Warten
  auf die Laufliste und sendet im selben Takt; die App übernimmt den Snapshot sofort (`applySnapshot`) und überschreibt den Live-Stand
  beim folgenden `SESSION_GET` nicht mehr.

### 3.24 Bedienung (Welle 18 Paket B: `renderer/lib/shortcuts.ts`, `lib/palette.ts`, `lib/appearance.ts`, `main/session-extras.ts`)

- **Tastenkürzel**: eine Liste `SHORTCUTS` (Aktion, Gruppe, Standard, Hilfetext) für Übersicht (Strg+/), Einstellungen → Tastenkürzel
  und Ausführung (App.tsx → `runShortcut`, `state/actions.ts`). Gespeichert nur Abweichungen: `settings.ui.shortcuts: Record<Aktion,
  "Ctrl+Alt+Shift+Meta+Taste">` (`''` = aus). Zeichen-Tasten ohne Umschalt (deutsch Strg+Umschalt+7 = `Ctrl+/`), AltGr löst nie aus.
  Gesperrt: Textbearbeitung (Strg+C/V/X/A/Z/Y …), Strg+Enter, fester Zoom; Warnung bei Strg+R, Strg+W, F11 …; doppelte Belegung wird
  gemeldet, die Aktion weiter oben gewinnt. Strg+. (Abbrechen) gehört jetzt dazu (nicht mehr im Composer).
- **Befehls-Palette** (Strg+K): Chats, Aktionen, Projekte, Einstellungen-Tabs (`TABS` aus SettingsDialog), Vorlagen
  (`getApi().templates.list()`, tolerant gelesen über `toPaletteTemplates`). Suche mit Umlaut-Faltung, alle Wörter müssen passen,
  „>“ = nur Aktionen. Erweiterungen: `registerPaletteItems(() => PaletteItem[])` (z. B. Forge-Doktor).
- **Zoom**: `ui.zoom` (0,5–2, Stufen `ZOOM_STEPS`, `core/ui-zoom.ts`). Strg +/−/0 fängt der Hauptprozess in `before-input-event` ab
  (auch vor dem eingebauten Menü), Strg+Mausrad über `zoom-changed`; `IPC.WINDOW_SET_ZOOM = 'window:setZoom'` (invoke(factor) → number,
  nur lokale Fenster). Angewandt bei `dom-ready`/`did-finish-load`, gespeichert über `saveSettings`, Meldung an die Fenster mit
  `settings:changed`. **Schrift**: `ui.chatFontSize`, `ui.codeFontSize` (px, 0 = Standard) → CSS `--chat-fs`, `--code-fs`;
  **kompakt**: `ui.compact` → `html[data-density=compact]`.
- **Archiv**: `Session.archived` / `SessionSummary.archived`, gesetzt über `session:set-meta { archived }` (PC und App). Seitenleiste
  und App zeigen archivierte Chats nur im Bereich „Archiv“ (zugeklappt, bei Suche offen); Inhalt und Wissen bleiben unberührt.
- **Löschen mit „Rückgängig“**: `IPC.SESSION_TRASH = 'session:trash'` (invoke(id) → `{ id, purgeAt }`) legt die Datei nach
  `<Daten>/sessions/papierkorb/` (sofort aus allen Listen, auch App/Volltextsuche); `IPC.SESSION_RESTORE = 'session:restore'`
  (invoke(id) → SessionSummary) holt sie zurück. Endgültig gelöscht nach 30 Tagen (Welle 83, dort steht alles Weitere), ohne diese Einstellung nach
  `TRASH_UNDO_MS` (10 s) + `TRASH_PURGE_GRACE_MS`, spätestens beim Beenden (`will-quit`). Mit laufendem Auftrag abgelehnt. Beide auch für die App
  (`ALLOWED_CALLS`, Welle 79). Oberfläche: Hinweis mit Knopf „Rückgängig“ (`toast(text, kind, { action, ms, key })`).
- **Diff-Zähler und Status je Chat**: beim Laufende (`done` bzw. fataler `error`, Senke am Bus) merkt `recordRunOutcome` je Lauf
  `SessionRunRecord { status, endedAt, added, removed, telemetry?, serverStand?, denkstufe?, forgeBuild?, commit? }` (Messwerte: Welle 72; Kennungen: Welle 88, 3.15) in `Session.runRecords` (höchstens `SESSION_RUN_RECORDS_MAX`, Rest in
  `diffCarry`); Zeilen aus den Sicherungen (`BackupStore.runDiffStat`, Sicherung → Stand beim Laufende, nur write_file/edit_file,
  Binär/zu groß zählt nicht). Rückgängig/verworfene Blöcke/Zurückspulen → `onRunFilesChanged` → `updateRunDiff`. `SessionSummary.diff`
  (Summe) und `lastRun` (Status-Punkt auch nach Neustart: rot bis zum nächsten Lauf; seit Welle 74 voller grauer Punkt für „fertig, noch nicht angesehen“, siehe „Welle 74 – Zusammenbau“). Neuer Status „wartet auf Freigabe“
  (offene Berechtigungsfrage des Laufs).

### 3.25 Unabhängiger Prüfer (Welle 19: `core/verify/project-profile.ts`, `blind-tester.ts`, `pruefer-run.ts`, `referee.ts`, `main/pruefer*.ts`)
- Ablauf: Profil → Blind-Tester (frischer Kontext, nur Aufgabe + öffentliche Schnittstellen) → Tests in `.forge/pruefer/` (für den
  Entwickler-Agenten gesperrt, Prüfsummen-Manifest) → echte Ausführung (nur Exit-Code/Ausgabe) → bei Rot Schiedsrichter (dritter
  frischer Kontext: Aufgabe, Test, Fehlermeldung, umschließender Code-Block) mit JSON-Urteil `code_falsch | test_falsch | mehrdeutig`.
  `code_falsch` → normaler Fix-Lauf im Chat, danach alle Prüftests erneut; `test_falsch` → Test verworfen (Manifest `discarded`);
  `mehrdeutig` → Frage an den Benutzer (`PrueferQuestion`, Antwort `code | test | skip`). Höchstens `PRUEFER_MAX_ROUNDS` = 3 Runden,
  Schleifen-Bremse bei gleicher Fehlerausgabe nach einem Fix. Ergebnis: `TrustReport` (Einstufung `belegt | teilweise | kompiliert |
  ungeprueft | pruefer_fehler`, Kennzahlen, „nicht geprüft“ mit Installationsbefehl, Checkliste).
- Welle 22: Profil erkennt header-only C++ (Inhalt der `.h` oder „C++“ in Aufgabe/Spezifikation), `ProjectProfile.cxxStd` aus
  Aufgabe → Spezifikationsdatei (sonst compile_commands/CMake/C++17); Blind-Tester bekommt den ersten Benutzerauftrag und alle
  Spezifikationsdateien im vollen Wortlaut (`SPEC_MAX_CHARS` = 40 000). Technisch gescheiterte Tests (Bau-Schritt, Fehler in der
  Testdatei) werden vor dem Schiedsrichter repariert (`core/verify/test-repair.ts`, höchstens `PRUEFER_MAX_REPAIRS` = 2, danach
  „nicht ausgeführt (technisch)“). Kein einziger Test gelaufen (ein reiner Kompilierfehler zählt nicht, `PrueferStep.build`) und kein
  Befund → `pruefer_fehler` mit `TrustReport.cause`; `TrustReport.repaired` listet Reparaturen.
- Regressionsschutz: Jedes volle `verify` führt die gespeicherten Prüftests mit aus (`runPrueferRegression`); rot/Zeitlimit/
  manipuliert → seit der Gegenprüfung (F4) nur ein Hinweis, kein Rot (Karte für den Benutzer). `ToolContext.prueferRegression: false`
  (Einstellung `agent.prueferRegression`, Standard an) schaltet es ab. Ergebnisse je Testdatei werden zwischengespeichert
  (Schlüssel: Prüfsumme des Tests + Fingerabdruck der Projektdateien, `.forge/pruefer/build/ergebnisse.json`, `.gitignore` = `*`).
- Gegenprüfung F3/F5/F8: Ausgangsstand der strengen Projekt-Prüfungen im Manifest (`baseline`, nur neue Meldungen sind Befunde,
  `TrustReport.preexisting`); Plan-Modus = `stopped: 'nur_bericht'` ohne Fix-Lauf; Modus manuell = Freigabe-Karte
  (`PrueferQuestion.kind: 'freigabe'`, Antwort `erlauben`/`ablehnen`); Prüfsummen-Kopie unter `<Daten>/pruefer-pruefsummen/<hash>.json`
  ist maßgeblich. Veränderte Tests: Karte `kind: 'manipuliert'` (Antwort `uebernehmen`/`verwerfen`/`skip`).
- IPC (nur PC): `pruefer:tests` ({ sessionId }) → { cwd, tests: PrueferTestInfo[] } | null, `pruefer:testsAction`
  ({ sessionId, action: 'discard' | 'accept' | 'reset', file? }) → boolean („Prüftests verwalten“).
- Auslöser: Stichwort-Regel `pruefer` (Regeltabelle), Knopf „Unabhängig prüfen“ unter jeder Fertig-Karte (PC) bzw. unter dem letzten
  grünen Auftrag (App), automatisch nach Läufen mit ≥ 3 Etappen oder ≥ 3 geänderten Dateien (`agent.autoPruefer`, Standard an).
- IPC (auch App): `pruefer:start` ({ sessionId, runId? }), `pruefer:state`, `pruefer:answer` ({ sessionId, questionId, choice, note? }),
  `pruefer:stop`; Ereignis `pruefer:changed` (`PrueferState`, gespeichert unter `<Daten>/pruefer/<sessionId>.json`).
- Modellaufrufe (Blind-Tester, Schiedsrichter) halten die GPU-Slot-Sperre; danach wird die aktive Unterhaltung nachgewärmt.
  Systemprompt und Tool-Liste bleiben unverändert (KV-Präfix stabil).
- web_search (Punkt 6): bei 0 Treffern oder ohne Antwort eine Wiederholung nach 3 s; `unresponsive_engines` von SearXNG stehen als
  „Blockierte bzw. stumme Suchmaschinen: …“ in der Tool-Ausgabe.

## 4. Modell-Anbindung

### 4.1 Request
`POST {baseUrl}/v1/chat/completions`, Header `Authorization: Bearer {apiKey}`, `Content-Type: application/json`. Body: `{ model, messages, tools, tool_choice: 'auto', stream: true, stream_options: { include_usage: true }, return_progress: true, max_tokens }` (Welle 13b: `temperature` nur, wenn gesetzt; `reasoning_budget` nur, wenn > 0). `messages` im OpenAI-Format: Assistant-Nachrichten mit `tool_calls: [{ id, type:'function', function:{ name, arguments: JSON-String } }]`, Tool-Ergebnisse als `{ role:'tool', tool_call_id, content }`. `reasoning` **nicht** zurücksenden.

SSE parsen: Zeilen `data: {...}`, `data: [DONE]`. Deltas: `choices[0].delta.content`, `.reasoning_content` (llama.cpp), `.tool_calls[i]` (index, id, function.name, function.arguments-Fragmente konkatenieren). Letztes Chunk ggf. `usage`. `finish_reason: 'tool_calls' | 'stop' | 'length'`.

**Welle 13b – Watchdog und Neuversuche** (`core/llm/openai-client.ts`): eigener undici-Dispatcher ohne 300-s-Header-/Body-Timeout, kein
Gesamt-Timeout. Einlesephase (vor dem ersten Token): Abbruch erst nach `LLM_WATCHDOG.promptStallMs` (300 s) ohne jeden Fortschritt
(`prompt_progress`-Chunks `{ total, cache, processed }` halten sie am Leben, Anzeige „Liest Kontext ein … 42 %“). Generierphase: Leerlauf
`idleMs` (120 s) ohne neues Token. Fehler-Chunks (`data: {"error":…}`, llama.cpp `error: {…}`) und ein Stream ohne `finish_reason`/`[DONE]`
werden erkannt (`LlmStreamError` mit `kind`, `promptIngested`). `chatCompletionWithRetry`: 2 Neuversuche mit Backoff bei Netzwerkfehler,
5xx, Fehler-Chunk, Watchdog und Stream ohne Ende – **nie**, wenn der Prompt schon eingelesen war (Fortschritt 100 % oder erstes Token);
dann fataler `error` mit `canContinue` (Knopf „Weitermachen“). `RunSummary.startedAt` ist der echte Anfang der Arbeit: die Zeit in der Warteschlange zählt nicht mit.

**Welle 31 – Denkstufe je Modellfamilie** (`core/llm/model-caps.ts`): `modelFamily(id, arch?, setting)` → `qwen4 | default`
(Regex `qwen[\s._-]?4` auf die Modell-ID bzw. Architektur aus `/props`; Einstellung `model.family` hat Vorrang, außer `auto`).
`wireEffort(family, effort, off)`: **default** unverändert `{ top: effort, kwargs: effort }` (Qwen 3.8: Body byte-gleich wie bisher, inkl.
`enable_thinking: false` bei `noThinking`/`thinking 'off'`). **qwen4**: low→low, **medium→high**, xhigh→xhigh (llama.cpp lehnt „medium“
ab); Denken aus = `reasoning_effort: "none"` oben, **kein** `chat_template_kwargs.reasoning_effort`, kein `enable_thinking`. Der gesendete
Wert ist im ganzen Chat gleich (KV-Cache): nur `thinking: 'off'` schaltet für den ganzen Chat ab; `noThinking` je Runde (adaptiv, Neben-
aufrufe) wirkt bei Qwen 4 nur mit `effortSwitchOk` (Template-Selbsttest: Stufe steht nicht vorne). `templateKey`/KV-Hash nutzen den
gesendeten Wert. Der Template-Selbsttest prüft die Stufen der Familie (Qwen 4: low/high/xhigh/none); 4xx auf eine Stufe = Befund
`rejected` („Vom Server abgelehnt: Stufe X“), kein Absturz. `EngineReport.model` (Doktor, Kontext-Dialog): erkannte Familie und
gesendete Stufe. Seit Welle 78 gilt dieser Absatz nur noch für Qwen 3.x und Qwen 4 (`istQwen`).

**Welle 78 – Modell-Profil** (`core/llm/modell-profil.ts`, `core/llm/vorlage.ts`, `main/modell-profile.ts`): Forge schickt ein Feld nur, wenn
belegt ist, dass dieses Modell es versteht; sonst nichts, und die Vorgabe des Servers gilt.
- **Lesen:** `fetchEngineInfo` nimmt aus `/props` zusätzlich `chat_template` (bzw. `chat_template_tool_use`), `default_generation_settings.params`
  und `build_info` (Strata oder llama-server, auch ohne llama-swap). `profilAusVorlage` rendert die Vorlage mit `@huggingface/jinja` (genau 0.5.13)
  und erfundenen Nachrichten in einem eigenen Thread: höchstens 4 s, 400 MB, 256 KB Vorlage. Jeder Fehler heißt „unbekannt“, Forge steht nie still.
- **`ModellProfil`:** `denkt`, `stufen` (ohne doppelte Namen), `vorgabe`, `aus` (Stufe, die abschaltet), `vorgabeAus`
  (ohne Angabe denkt es nicht nach, z. B. Mistral Small 4: das Menü zeigt „none“ als gewählt), `abgelehnt`, `stufeVorne`, `schalter` /
  `schalterHinten` (bei welchen Stufen `enable_thinking=false` geht bzw. nur das Ende ändert), `anhaengen`, `anhaengenDenktext`, `preserveHilft`,
  `zeigtDenktext`. `reicht` = die Vorlage schreibt jede Stufe ungeprüft in den Prompt, ohne zu sagen, welche es gibt (NemoChonk, gpt-oss): dann
  behauptet Forge nur ihre Vorgabe, die Stufen stehen in der Modell-Liste (Welle 81). `ohneStufe` = bei Stufe null fehlt der Stufen-Block ganz.
  Gemerkt je Plattform und Modell in `engine-info.json` (`profile`, samt `arch`, `llama`, `strata`); neu gelesen bei anderer Vorlage oder anderer
  `PROFIL_FASSUNG` (das ältere gilt so lange weiter, und Stufen, die es zu derselben Vorlage kannte, bleiben). War das Modell beim Start des ersten Auftrags noch nicht geladen, liest `profilNachholen` es nach, sobald es läuft.
- **Senden (`sendeplan`, alle Modelle außer Qwen):** Stufe des Benutzers oder die nächstliegende bekannte (`stufeFuer`); `medium` ohne eigene
  solche Stufe = keine Stufe schicken. `enable_thinking=false` je Runde nur, wenn sich bloß das Ende ändert, sonst begrenzt das Denk-Budget
  (`DENKEN_WENIGER` 2048, Nebenaufrufe `DENKEN_NEBENBEI` 512 mit entsprechend größerem `max_tokens`). Budget 0 nur bei llama-server, bei Strata
  hieße 0 „keine Grenze“. Hinter llama-swap laufen beide Engines nebeneinander: `engineOf` nimmt die gelesenen Werte nur für das Modell, zu
  dem sie gehören (auch für `tool_choice: "none"`). Wählt der Benutzer bei einem Modell mit bloßem An/Aus ausdrücklich „An“, geht
  `enable_thinking=true` mit. Temperatur 0 der Lernaufrufe nur bei Qwen (`ruhig`).
- **Je Chat fest:** `Session.modellVorn` hält fest, was vorne im Prompt stand. Ein Chat, der vor dem Kennenlernen begann, bleibt so; nur eine
  ausdrückliche neue Wahl im Modell-Menü (`effortPick`, `modellVorn.wahl`) ändert es. Steht die Stufe nur am Ende, darf sie jederzeit wechseln.
- **Unbekanntes Modell:** nichts Eigenes; Nebenaufrufe bekommen trotzdem Platz fürs Nachdenken. Qwen bleibt Byte für Byte wie bisher.
- **Auswahl:** `effortCaps.angebot` (`AufwandAngebot`; `null` = noch nicht gelesen) und `effortMenu` (`core/effort.ts`) für PC und App: nur bekannte
  Stufen, Abschalten nur, wenn es das gibt, sonst ein Satz.
- Der Selbsttest über `apply-template` läuft nur noch für Qwen und für Server, die keine Vorlage nennen; sonst liefert `testAusProfil` dasselbe Ergebnis.

**Welle 81 – Werte aus Modell und Server werden nie umbenannt.** Denkstufen und Modellnamen stehen überall (PC, App, Doktor, Kontext-Dialog,
Meldungen, Einstellungen) wörtlich so da, wie sie vom Modell bzw. vom Server kommen. Kurze deutsche Erklärungen daneben sind erlaubt, ebenso die
alten deutschen Wörter als Suchwörter. Im Code stehen keine Stufen je Modell, außer dem Rückfall für Qwen (`model-caps.ts`).
- **Modell-Liste:** Der Benutzer pflegt sie in der llama-swap-Konfiguration, Forge liest sie nur. llama-swap reicht `metadata` in `GET /v1/models`
  unter `meta.llamaswap` durch; gelesen wird sie an genau einer Stelle (`leseDenkstufen`, `core/llm/modell-liste.ts`):
  ```yaml
  models:
    "mein-modell":
      name: "Mein Modell"
      metadata:
        denkstufen: ["none", "low", "high", "max"]  # Reihenfolge = Anzeige; geht wörtlich als reasoning_effort hinaus; [] = keine Stufen
        denkstufe_vorgabe: "high"                   # gilt ohne Angabe
        denkstufe_aus: "none"                       # optional: welcher der Werte „nicht nachdenken“ heißt
  ```
  Erlaubt sind Wörter aus Buchstaben, Ziffern, `-`, `_` und `.` (höchstens 24 Zeichen, höchstens 12 Stufen); Unsinn wird übergangen. Fehlt
  `denkstufen`, zählt `meta.llamaswap.reasoning.efforts`.
- **Rangfolge** (`denkbild`, `denkbildOf`): Liste vor Chat-Vorlage vor „unbekannt“, Schlüssel für Schlüssel. *Wie* etwas geschickt wird (vorne im
  Prompt, Schalter, Denktext), sagt weiter die Vorlage. Mit Liste stehen die Stufen auch da, wenn das Modell nicht geladen ist. Weicht
  `denkstufe_vorgabe` von der Vorgabe der Vorlage ab, schickt Forge sie in neuen Chats mit. Beim Öffnen des Modell-Menüs wird die Liste frisch geholt.
- **Wahl:** `effortPick` und `model.reasoningEffort` sind das Wort selbst; `off` ist Forges eigenes Zeichen fürs Abschalten, angezeigt wird das Wort des
  Modells (`AufwandAngebot.namen`; ein reiner Schalter bleibt „An“/„Aus“). Kennt ein Modell das Wort nicht, gilt die nächstliegende bekannte Stufe
  bzw. seine Vorgabe, und genau die steht im Menü. Lässt es sich nicht abschalten, zeigt das Menü bei „nie nachdenken“ die Stufe dahinter, denn die
  geht hinaus. „Vorgabe“ als eigener Punkt erscheint nur, wenn niemand sagt, was ohne Angabe gilt. `test/w81-stufen.test.ts` vergleicht Menü und Anfrage.
- **Laufende Chats** behalten, was vorne steht (`vornGilt`), auch wenn sich Liste oder Einstellung ändern: `modellVorn.wahl` ist `offen`, solange eine
  neue Wahl aus dem Menü noch nicht gesendet ist, danach `fest`. Das Menü zeigt, was vorne steht. Bei Stufen, die nur die Liste nennt, weiß Forge nicht,
  wo sie im Prompt stehen: Sie kommen in einen laufenden Chat erst durch eine Wahl.
- **Abschalten auf Strata:** Sagt die Liste nichts dazu, bietet Forge `none` nur bei Vorlagen an, die ohne Stufe den Stufen-Block weglassen
  (`ohneStufe`, NemoChonk): Dort lässt Strata den Block bei `none` weg und schließt das Denken selbst. Bei Muse macht Strata aus `none` die Stufe
  `low`, also gibt es dort kein `none`; andere Familien haben ein eigenes Wort oder einen Schalter in der Vorlage. Geschickt wird `none` für den
  ganzen Chat gleich, nie je Runde.
- **Modellnamen:** `ModelInfo.name`, sonst die ID, ohne Kürzen oder Umschreiben; auch in der App (`modellName`), in „Nutzung“, beim Laden („Wechsel von …“) und
  in der Meldung beim Ersatz-Modell (`modelFallbackText`) und im Markdown-Export. Zweitnamen (`aliases`) bekommen Name und Stufen ihres Modells.

**Welle 31 – Bilder (nur bei Modellen mit Bildverständnis):** `ModelConfig.vision` (Einstellung auto/on/off, Standard auto) und
Laufzeit-Feld `visionOk` (auto = `/props modalities.vision` bzw. `--mmproj` im `cmd` von `/running`; Qwen 3.8 ohne mmproj = nein).
Speichern (`main/images.ts`): Magic-Bytes (png/jpg/gif/webp), höchstens 10 MB, png/jpg über 1568 px Kante per Electron `nativeImage`
verkleinert, Datei `<data>/attachments/<sha256>.<ext>`; Aufräumen beim Löschen einer Sitzung bzw. Leeren des Papierkorbs (Bilder ohne
Verweis); Daten-Export nimmt `attachments/` mit. Anhängen: Pfade wie bisher (`readAttachments(paths, { visionOk, dataDir })` →
`Attachment.image`), Zwischenablage über `attachments:saveImage` ({ name, base64 } → { image, path }), Fähigkeit `attachments:vision`,
Vorschau `attachments:imageUrl`. Request (`toOpenAiMessages(messages, { vision, noImages, hashOnly })`): Nutzer-Nachricht mit `images`
bei fähigem Modell → `content: [{ type:'text', text }, { type:'image_url', image_url:{ url:'data:<mime>;base64,…' } }…]` (Lader mit
Speicher-Cache, `core/llm/images.ts`), sonst String mit „[Bild: name – nicht gesendet, Modell ohne Bildverständnis]“. Lernen, Prüfer und
Kritiker: `noImages` (Text-Platzhalter). KV-Hash nimmt `forge-image:<sha>` statt base64. Tokens: `ChatImage.tokens` zählt zur Schwelle.
Kompression (`dropToolOutputs`): Bilder in Nutzer-Nachrichten vor den letzten 4 Modellrunden → „[Bild: name – beim Komprimieren
entfernt]“ + `imagesDropped` (Datei und Anzeige bleiben). Die Android-App zeigt nur einen Chip „Bild: name“.

**Welle 32 – Qwen 4 ohne Neu-Einlesen je Runde:** `ModelConfig.keepReasoning` (Einstellung auto/on/off, Standard auto) und Laufzeit-Feld
`reasoningKept`. auto = an nur bei Familie qwen4, wenn `/props` `chat_template_caps.supports_preserve_reasoning` meldet (`EngineInfo.
preserveReasoning`, je Modell in `engine-info.json` gemerkt); Qwen 3.8 bleibt aus (Body byte-gleich). Bei auto je Chat fest
(`Session.keepReasoning`). Wenn an: `toOpenAiMessages(…, { keepReasoning })` schickt bei jeder assistant-Nachricht `reasoning_content`
genau wie erzeugt (`ChatMessage.reasoning`) – Hauptrunden, Vorwärmen, Kritiker; `dropToolOutputs` entfernt ihn weiter. KV-Hash und
Token-Schätzung (`estimateMessagesTokens(…, { reasoning })`) zählen ihn mit. n_ctx: ist es gemerkt, rechnet der Lauf sofort damit und
prüft `/props` im Hintergrund (nach der ersten Antwort abgeholt); nur ohne gemerkten Wert blockiert die props-Probe. Nebenaufrufe ohne
eigene Sitzung (Lernen, Prüfer, Zusammenfassen, Engine-Werte, Modell-Health) nutzen `currentModelId()` (Lauf → zuletzt aktiver Chat →
Einstellung), der Prüfer das Modell seiner Sitzung; `startRun` ohne Modell nimmt das Modell des Chats. `wait_progress model_loading`
trägt in `detail` den Grund („Wechsel von X“, „war entladen – ttl …“). Prognose: Hybrid-Modell (`isHybridModel`: Qwen 4, Architektur
qwen35 u. a.) + Denktext der letzten Antwort nicht mitgeschickt → `checkpointRollback` (`--checkpoint-min-step`, sonst 512) wird von der
Wiederverwendung abgezogen, Grund „Checkpoint-Rücksprung ~N Tokens“ (`checkpointReason`).

### 4.2 Text-Fallback-Parser (`core/llm/toolcall-parser.ts`)
Das Chat-Template des Modells (`chat_template_lokal_agentic.jinja`, Qwen3-Format) rendert Tool-Calls als:
```
<tool_call>
<function=NAME>
<parameter=KEY>
WERT (mehrzeilig moeglich)
</parameter>
</function>
</tool_call>
```
Liefert der Server keine `message.tool_calls`, muss der Core den fertigen `content` darauf prüfen:

```ts
export function parseToolCallsFromText(content: string): { calls: ToolCall[]; cleanedContent: string }
```
- Mehrere Blöcke möglich. Parameterwerte: `trim()` nur der umgebenden Zeilenumbrüche (ein führendes und ein abschließendes `\n`), **nicht** innerer Whitespace. Werte, die gültiges JSON (Zahl, `true/false`, Objekt/Array) sind **und** laut Tool-Schema nicht `string` sind, werden geparst; sonst bleiben sie String (Zahlen für `start_line` etc. parsen).
- `cleanedContent` = Inhalt ohne die Blöcke. Unvollständige Blöcke (kein `</tool_call>`) → nicht parsen, als Text behalten, `error`-Event (nicht fatal) „Unvollständiger Tool-Call".
- Zusätzlich zulassen: `<tool_call>{"name":"…","arguments":{…}}</tool_call>` (JSON-Variante).
- IDs: `call_<laufende Nummer>`.

### 4.3 Tool-Rückgabe an das Modell
Immer als `role: 'tool'`-Nachricht (der Server rendert daraus `<tool_response>`). Ausgabe maximal 12 000 Zeichen (3.4).

---

## 5. Kontextverwaltung

- **Token-Schätzung:** `estimateTokens(text) = ceil(len/3.5)`. Für Nachrichten: Summe über content + JSON der toolCalls + 4 Overhead-Token (Welle 13b: `reasoning` zählt nicht, es wird nie zurückgesendet; die Tool-Definitionen zählen mit). Welle 13b: `usedTokens` = `usage.prompt_tokens` der letzten Antwort + Schätzung der seither angehängten Nachrichten; nur ohne Server-Zählung (Laufbeginn, nach Kompression) gilt die kalibrierte Schätzung. Sobald eine Antwort `usage.prompt_tokens` liefert, wird `usedTokens` darauf kalibriert (Verhältnis `usage/schätzung` als Faktor für die folgenden Schätzungen, geklemmt auf 0,5–2). Der Faktor bleibt je Sitzung im Speicher und gilt ab dem ersten Request des nächsten Laufs (sonst löste eine überschätzende Schätzung mit Faktor 1 gleich zu Beginn der nächsten Nachricht eine unnötige Kompression aus).
- **Kontextgrenze:** `probeContextWindow` (Welle 13b): zuerst `GET {baseUrl}/upstream/{model}/props` (`n_ctx` bzw. `default_generation_settings.n_ctx`), dann `GET {baseUrl}/props`; sonst `settings.model.contextWindow`; sonst 77824 (`DEFAULT_CONTEXT_WINDOW`). Kaltstart: nach der ersten Antwort einmal mit Geduld nachfragen.
- **Schwellen aus n_ctx** (`contextLimits`, Welle 13b): Reserve 20 000 Tokens für Denken (bis 16k) und Antwort → Kompression ab `n_ctx − 20000` (≈ 57k bei 77824, nie unter der Hälfte), Warnung (Ring gelb + Hinweis) 7000 davor (≈ 50k), Banner „Neuen Chat beginnen“ ≈ 60k. `compressThresholdPct` gilt nur als ausdrückliche Überschreibung (% des Fensters).
- **Automatische Kompression** vor einem Request, wenn `usedTokens >= compressAt`:
  1. `drop_tool_outputs`: Tool-Nachrichten, die älter als die letzten 4 Tool-Runden sind, auf `"[Ausgabe entfernt – N Zeilen, ok/Fehler]"` kürzen. Assistant-`reasoning` älterer Nachrichten entfernen.
  2. Reicht das nicht (immer noch ≥ Schwelle): `summarize`: Alle Nachrichten außer Systemprompt und den letzten 6 durch eine Modell-Zusammenfassung ersetzen (Prompt: „Fasse den bisherigen Verlauf für die Fortsetzung der Aufgabe zusammen: Ziel, geänderte Dateien, offene Fehler, letztes verify-Ergebnis. Max 300 Wörter."). Ergebnis als `user`-Nachricht `"[Zusammenfassung des bisherigen Verlaufs]\n…"`.
  3. **Selten und tief (KV-Cache, Welle 72):** jede Kompression ändert den Verlauf vorne (alles ab dort neu einlesen). Ziel ist daher
     `compressAt × COMPRESS_TARGET_FACTOR` (0,45) in EINEM Schritt: `dropToolOutputs` mit 4, 2, 1 behaltenen Tool-Runden, dann
     `compactHistory` (alte reine Lese-Runden werden zu einer Zeile je Datei, `READ_LOG_PREFIX`; etwa `COMPRESS_KEEP_SHARE` des Verlaufs
     bleibt wörtlich). `summarize` nur, wenn danach noch über `COMPRESS_SUMMARIZE_ABOVE` (0,7) und der alte Verlauf groß genug ist.
     Auftrag, Entscheidungen, Änderungen und die Namen aller gelesenen Dateien bleiben. Nach `summarize` stehen Modus und geänderte
     Angaben erneut in der nächsten Nachricht. Werkzeug-Ausgaben werden vor dem ersten Senden begrenzt, nie nachträglich umgeschrieben.
  4. **Stand über Läufe (KV-Cache):** der Agent merkt sich je Sitzung (nur im Speicher) den komprimierten Stand
     (`covered` = Schlüssel `messageKey` der dargestellten gespeicherten Nachrichten, `replacement` = komprimierte Nachrichten). Beginnt der
     Verlauf des nächsten Laufs mit genau diesen Nachrichten, wird `replacement` statt der Originale gesendet → derselbe Prompt-Anfang wie
     im letzten Request, keine erneute Kompression. Nicht in Etappen; nach einem Neustart oder geändertem Verlauf (Bearbeiten, manuelle
     Kompression) gilt der alte Weg.
- Manuell aus der UI über `CONTEXT_COMPRESS` mit gleicher Logik; antwortet mit neuen Stats. Welle 13b: gesperrt, solange ein Auftrag läuft; Zusammenfassen nimmt den GPU-Slot (`main/gpu-slot.ts`, gemeinsam mit Aufträgen, Lernen und Vorwärmen), danach wird nachgewärmt; inzwischen angehängte Nachrichten bleiben erhalten (`mergeCompressed`).
  Welle 87 (`main/kompression.ts` `verlaufKuerzen`, derselbe Weg für PC und Handy-App): Beide Methoden setzen nur noch den Stand fürs
  Modell (`ForgeAgent.setView`, wie Punkt 4) - der gespeicherte Chat, sein Titel und sein Platz in der Liste bleiben unverändert
  (`setSessionStats` speichert nur die Zahlen). Gekürzt wird, was das Modell zuletzt bekam (`sentHistory`); später angehängte Nachrichten
  stehen hinter dem Stand, ein vorne geänderter Chat benutzt ihn nicht (Schlüsselprüfung). Chats, die früher im gespeicherten Verlauf
  zusammengefasst wurden, laufen unverändert weiter. `fokus` („/komprimieren <Text>“): wörtlich, höchstens `SUMMARY_FOKUS_MAX` (300)
  Zeichen, als Satz „Achte besonders auf: …“ hinter der Anweisung; ohne Text bleibt die Anweisung Byte für Byte gleich.
  **Welle 91: Die Zeile im Chat** (`core/kuerzung.ts`, PC `schritte/Hinweise.tsx` `KuerzungZeile`, App `lib/stuecke.ts`). Vorher verschwand
  „/komprimieren“ einfach aus dem Eingabefeld; niemand sah, dass Forge zusammenfasst und wie viel es brachte.
  - Sofort nach dem Befehl (auch Knopf, Befehlsliste, Kontext-Fenster, App – alle rufen `compress` bzw. `verkleinern`) steht unten im Chat
    eine Zeile im Stil der Schritt-Zeilen: „Fasst den Verlauf zusammen“ (bzw. „Entfernt alte Ausgaben“) mit drehendem Zeichen und laufender
    Zeit. Das Eingabefeld ist dabei frei. Einen Fortschritt in Prozent zeigt sie **nicht**: `summarize` gibt keine Einlese- oder Token-Zahlen
    heraus, und erfunden wird keiner.
  - Danach steht an derselben Stelle das Ergebnis: „Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer“ (`kuerzungZahlen`), bei
    „Alte Ausgaben entfernen“ „Alte Ausgaben entfernt: …“. Sonst ein klarer Satz mit Grund: „Nichts gekürzt: Der Verlauf ist noch kurz, es gab
    nichts zusammenzufassen“, „Zusammenfassen ging nicht: <Meldung>“ (rot), „Zusammenfassen abgebrochen: Der Verlauf ist unverändert“. Kein
    Toast obendrauf. Aufgeklappt: vorher/nachher, Dauer und die Zusammenfassung, wie das Modell sie bekommt.
  - `verlaufKuerzen` antwortet zusätzlich mit `before`, `after` (Token, die das Modell für den Verlauf bekommt) und `text` (Zusammenfassung ohne
    `SUMMARY_PREFIX`); `o.id` = Kennung der Zeile aus Fenster bzw. App. Fehlen die Zahlen (älterer Hauptprozess), rechnet das Fenster aus dem
    Stand davor.
  - **Keine Nachricht.** Die Zeile liegt als `Session.kuerzungen` (`Kuerzung`: `id, method, at, endAt, nach, stand, before, after, text`,
    höchstens `KUERZUNGEN_MAX`) **neben** den Nachrichten – sie geht nie ans Modell, ändert weder Titel noch Reihenfolge der Chats und steht
    nach einem Neustart wieder da. `nach` = Zahl der Nachrichten beim Befehl: Die Zeile steht hinter der letzten davon und bleibt dort, wenn es
    weitergeht (`kuerzungenJeItem`); nach dem Zurückspulen vor diese Stelle fällt sie weg (`sessions.ts` `kuerzen`). Gespeichert werden
    `fertig` und `nichts`; Fehlschlag und Abbruch zeigt nur das Fenster, das den Befehl gab (`State.kuerzend`), bis es neu lädt.
  - **Abbrechen:** `IPC.CONTEXT_COMPRESS_ABORT` (`context:compress-abort`, `{ sessionId }` → `boolean`, `kuerzenAbbrechen`) beendet den
    Modellaufruf; der Verlauf bleibt, wie er war (`KUERZEN_ABGEBROCHEN`). Am PC „Abbrechen“ an der Zeile und Esc im Eingabefeld. Die App kann
    nicht abbrechen (der Kanal ist für den Fernzugriff nicht freigegeben).
  - **Läuft ein Auftrag:** nichts beginnt; ein Hinweis sagt warum (`kuerzenGesperrt`: „… geht erst, wenn kein Auftrag mehr läuft. Forge kürzt
    während eines Auftrags von selbst, sobald es nötig wird.“), und der getippte Befehl samt Text bleibt im Eingabefeld stehen (PC und App).
  - **Gegenprobe (Welle 91, `test/w91-komprimieren-gegenprobe.test.ts`, `test/w91-komprimieren-gegenprobe-pc.test.tsx`,
    `mobile/test/w91-komprimieren-gegenprobe.test.ts`):** (a) Der Aufruf `context:compress` wartet in der App bis zu 20 Minuten statt der
    üblichen 20 Sekunden (`mobile/src/lib/client.ts` `LANGER_AUFRUF`): Das Zusammenfassen antwortet erst, wenn das Modell fertig ist. Sonst
    stand am Handy nach 20 Sekunden „Zusammenfassen ging nicht“, während der PC weiterarbeitete und fertig wurde. (b) Steht das Ergebnis
    schon im gespeicherten Chat, gilt es vor der eigenen, nicht fertigen Zeile derselben Kennung (`kuerzungenVon`) – etwa wenn die Antwort
    nicht ankam (Verbindung weg) oder „Abbrechen“ zu spät kam. (c) Sobald die Zeile im gespeicherten Chat steht, vergessen Fenster und App
    ihre eigene (`kuerzend`); sonst kam sie nach dem Zurückspulen wieder zum Vorschein, sobald der Chat erneut so lang war. (d) Geprüft am
    Ein-Platz-Server: leerer Chat (kein Modellaufruf, „Nichts gekürzt“), zweimal hintereinander (die zweite beginnt beim `after` der ersten),
    Serverfehler (nichts gespeichert, Verlauf und Stand unverändert, Platz frei), Abbrechen noch beim Warten auf den Platz, Neustart (Zeile
    und Zusammenfassung von der Platte), und dass die nächste Anfrage die vorige Byte für Byte fortsetzt und kein Wort der Zeile enthält.
  - Kürzt Forge während eines Auftrags von selbst (`extra.compressed`, Zeile „Verlauf zusammengefasst“), nennt sie jetzt dieselben Zahlen
    (`kuerzungZahlen`, vorher „52,3 Tsd. → 18,9 Tsd.“ bzw. in der App „… auf … Token“).
  - Bewegung nur über `transform`: das gemeinsame Laderad `.spinner` (Vierteldrehungen im Takt von `lib/ruhe.ts`, `brauchtPuls` kennt das
    Zusammenfassen; keine endlose CSS-Animation); die Uhr schreibt am React-Baum vorbei (`LaufUhr`, `langsamAn` – kein eigener Zeitgeber,
    steht still, solange das Fenster nicht zu sehen ist). App: Beginn („Fasst den Verlauf zusammen …“) und Ergebnis als Zeile im Chat, ohne Uhr.
  - `State.compressMarks` (die alte Zeile oben im Chat nach „Alte Ausgaben entfernen“) ist entfernt.

### 5.1 KV-Cache-Diagnose (`core/llm/kvcache.ts`)

llama.cpp läuft mit `--parallel 1` (ein Cache-Platz). Ziel: sichtbar machen, warum „Kontext verarbeiten“ zwischendurch lange dauert.

- **Messen:** der Client liest `timings` (`cache_n`, `prompt_n`, `prompt_ms`, `predicted_n`, `predicted_ms`; im Stream im Schlusschunk) und
  `usage.prompt_tokens_details.cached_tokens` (Ersatz: `promptEval = prompt_tokens − cached`); timings haben Vorrang, fehlt beides →
  keine Messwerte. `CompletionResult.timings/segments/prevSlot/firstTokenMs`, `UsageStats.cacheTokens/promptEvalTokens/promptEvalMs/firstTokenMs`.
- **Register:** jeder Request wird als Segmente gespeichert (`promptSegments`: Modell, Template-Schalter `reasoning_effort`, System,
  Tools, je Nachricht; Hash + Token-Schätzung): zuletzt je Server (Cache-Platz) und je Absender (`ChatRequest.cacheTag`: Agent
  `main:<sessionId>`, `Kritiker`, `Lernen`, `Lernen aus Datei`, `Zusammenfassung`, sonst `Nebenaufruf`). `enable_thinking` gehört nicht
  dazu (hängt nur einen leeren Denkblock ans Ende).
- **Prognose vor jedem Agenten-Request:** `ContextStats.pendingCache` (`reuseTokensEst`, `newTokensEst`, `reason?`) per `context_stats`
  (main zählt dieses Ereignis nicht als Nutzung).
- **Nach der Antwort:** `judgeCache` → `cacheTokens`, `promptEvalTokens`, `promptEvalMs`, `cacheHitPct`; Fehltreffer = mehr als
  `max(1024, 10 %)` Tokens über dem nach dem eigenen letzten Prompt erwarteten Neuanteil bzw. Präfix vorne geändert (≥ 1024 Tokens neu).
  Grund (Reihenfolge): Etappe / Kompression (gewollt, `miss=false`, Grund nur in der Liste) → Modell gewechselt → Denkaufwand-Einstellung
  → `Systemprompt geändert (<Bausteine>)` (Modus, Prüfbefehl, FORGE.md, Wissensquellen/Skills, Lese-Budget, Etappen, Projektordner,
  Plattform) → Tool-Liste geändert → `Verlauf vorne geändert (Kompression/Ersetzung bei Nachricht N)` → `Forge-Zwischenaufruf (<Name>) hat den
  einzigen Cache-Platz … belegt` bzw. anderer Chat (nur wenn er unser Präfix nicht teilt; Kritiker und Lernen teilen es) →
  `Forge-Zwischenaufruf (<Name>) wurde abgebrochen` (letzter Slot-Request abgebrochen/fehlgeschlagen, z. B. Vorwärmen beim Laufstart;
  `SentPrompt.aborted`, Name = `label` z. B. „Vorwärmen“ sonst Absender) → Modell neu geladen (erstes Token > 5 s später als das
  Einlesen, `cache_n = 0`) → Engine hat den Cache verworfen (nur noch, wenn der letzte Request auf dem Platz dasselbe Präfix hatte und
  vollständig lief). Bei Fehltreffer `lastCacheMissReason` + `cacheTip`.
  `cacheHistory` = letzte `CACHE_HISTORY_MAX` (20) Runden der Sitzung (`RunOptions.cacheHistory` aus `session.stats`).
- **Bewusste Neuaufbauten:** Etappe (frischer Kontext), Kompression (seit Welle 72 nicht mehr: Moduswechsel, Einstellungen, FORGE.md),
  erster Request nach einem Lauf mit Etappen (`REASON_AFTER_STAGES`: wieder der volle Verlauf; nur wenn der Platz nicht schon vorgewärmt
  ist, `CacheHint 'after_stages'`, `miss=false`).
  *(Welle 85: Lernen nach rot→grün und Auto-Lernen sind entfallen; geblieben ist „Aus Dateien lernen“.)* Lernen nach rot→grün und Auto-Lernen am Laufende liefen als **Fortsetzung der Unterhaltung** (`LearnConversation`): Präfix des
  nächsten Requests (Systemprompt + `historyFor` mit den Nachrichten des Laufs) + Harness-Nachricht `LEARN_HARNESS_PREFIX`, dieselbe
  Tool-Liste mit `tool_choice: "none"` (antwortet das Modell trotzdem mit Tool-Call, wird er ignoriert; nur der Text zählt). Sie
  verlängern den Cache statt ihn zu ersetzen. Zusammenfassung und Lernen aus Datei haben eigene Prompts und belegen den Platz; nach
  Lernen aus Datei wärmt `rewarmActiveSession` (main) die zuletzt vorgewärmte Unterhaltung nach. Lernen nach rot→grün (`learnFromFix`) läuft deshalb
  erst nach der Rundenschleife (vor Auto-Lernen bzw. vor der nächsten Etappe), nie zwischen zwei Agenten-Runden; Reflexions-Lernen
  (ohne Modellaufruf) bleibt sofort. Das Vorwärmen nach dem Lauf holt den Verlauf danach zurück.
- **Prüfung (test/kv-langlauf.test.ts):** langer Lauf gegen den Mock (> 10 Runden, rot→grün, Reflexion, Kritiker, Notizblock, Lernen,
  Kompression, Folgenachrichten, Vorwärmen): jedes Request-Paar auf dem Platz ist exaktes Präfix, sonst mit angezeigtem Grund;
  `chat_template_kwargs` je Request gleich (nur `enable_thinking` darf bei adaptivem Denken wechseln).
- **Stabiler Prompt-Anfang:** Etappen nutzen denselben Systemprompt und dieselbe Tool-Liste wie die set_tasks-Runde (`set_tasks` meldet
  dort „nicht verfügbar“). Der ganze Anfang ist je Chat eingefroren, siehe „Welle 72“ am Ende.
- **Welle 20 – Chat-Vorlage rendert neu:** Vorlagen mit Denkblöcken (Qwen) rendern Assistent-Schritte nach der letzten
  Benutzer-Nachricht mit `<think>`-Block, davor ohne. Eine neue Nachricht in Benutzer-Rolle hinter Werkzeugschritten ändert deshalb den
  gerenderten Prompt mitten im Verlauf (JSON gleich). Abhilfe in Forge: `toOpenAiMessages` hängt reine Harness-Nachrichten
  (`[Harness] …`) direkt hinter einem Tool-Ergebnis an dessen Text (`\n\n[Harness] …`); ausgenommen Kritiker-Runde, Notizblock und
  Lernspeicher (`foldsIntoToolResult`). Verlauf und Anzeige behalten die eigene Nachricht. Diagnose: `templateRerender` (neue
  Benutzer-Nachricht, vorher Schritte nach der letzten, Server hat etwa bis zur vorigen Benutzer-Nachricht wiederverwendet) →
  Grund `REASON_TEMPLATE_PREFIX …`, vor „Modell neu geladen“/„Engine“. Kein Tipp nennt Server-Flags mehr: jeder `cacheTip` lautet
  „Server-Einstellungen nicht ändern; Ursache: …“ (`causeTip`). Nachgestellt im Mock mit `MockTurn.thinkTemplate`.
- **Anzeige:** Wartezeile (Welle 83: kurz, Zahlen und Gründe im Hilfetext); Kontext-Ring gelber Punkt bei Fehltreffer (Panel: Grund + Tipp); Kontext-Dialog Liste der letzten 20
  Runden; Nutzungsübersicht „Cache-Quote (Ø)“ (`UsageEvent.cacheTokens/promptEvalTokens`, `UsageOverview.cacheHitPct/cacheRounds`).

---

### 5.2 Welle 20: Schleifen-Anzeige, Testprogramme, Eigentest-Lernen

- **Anzeige „N× derselbe Befehl (rot)“** fasst nur wirklich identische Aufrufe zusammen (`exactCallKey`: Tool + Text, nur Leerraum
  vereinheitlicht; PC und App). Die Schleifen-Bremse zählt einen ähnlichen Schritt nur mit gleichem Fehler-Fingerabdruck
  (`loopErrorKey`); ein anderer Fehler ist Fortschritt.
- **Testprogramme im Projekt:** Systemprompt-Regel 6b (Test-/Probeprogramme nach /tmp bzw. %TEMP% oder `.forge/tmp/`). Vor/nach jedem
  ändernden `run_command` vergleicht der Agent den Projektordner (`core/tools/stray-binaries.ts`, ohne build/, node_modules/, .git/,
  .forge/ …, git-ignorierte Dateien zählen nicht): neue a.out/*.o/*.obj/*.exe bzw. ELF/PE/Mach-O-Dateien → Hinweis
  `[Harness] Testprogramm im Projekt` an der Tool-Ausgabe und Ereignis `stray_files { runId, paths }`. Die Fertig-Karte zeigt die
  Liste mit „Aufräumen“ → IPC `run:clean-stray` (runId) → `{ removed, kept }`; main löscht nur gemeldete, noch binäre Dateien im
  Projektordner (`main/stray-files.ts`), nie automatisch, nicht über den Fernzugriff.
- **Eigentest-Lernen** *(Welle 85: entfallen - Forge lernt nicht mehr von selbst, siehe „Arbeitsstand statt selbsttätigem Lernen“)* (`core/memory/own-test-learn.ts`, Einstellung `reflectionLearn`): ein Testbefehl (`run_command` bzw. `verify`
  mit target), der mindestens zweimal rot war, wird nach einer Änderung grün → Wissenspunkt im Format des Gewinner-Gedankens
  (Gewinner = Gedanke der Runde mit der letzten Änderung, „Nicht die Ursache war“ = Gedanken der gescheiterten Versuche; Tags
  `reflexion`, `fingerprint:<key>`, `eigentest`), ohne Modellaufruf, für den ganzen Lauf über Etappen hinweg.

## 6. Systemprompt (Entwurf, `core/prompts/system.ts`; `{{cwd}}`, `{{verify}}`, `{{mode}}`, `{{platform}}` werden ersetzt)

```
Du bist Forge, ein Coding-Agent im Projekt {{cwd}} ({{platform}}). Modus: {{mode}}.
Du bist ein lokales Modell. Dein Urteil "das ist jetzt behoben" ist NICHT verlässlich – vertraue nur ausgeführten Befehlen.

Regeln:
1. Verstehen vor Ändern: Lies betroffene Dateien (read_file mit Zeilenbereich, grep, list_files). Rate keine Pfade, Funktionen oder APIs. Unsicher? Nachsehen.
2. Kleine Schritte: Eine Änderung pro Schritt, möglichst eine Datei. Für edit_file lies genau die Zeilen, die du ersetzen willst, und übernimm den hash(...) aus read_file als expected_hash.
3. Prüfen: Nach JEDER Code-Änderung rufe das Tool verify auf (Prüfbefehl: {{verify}}). Lies die Ausgabe wörtlich.
4. Fix-Loop: Ist verify rot, lies die Fehlermeldung wörtlich, behebe die URSACHE, rufe verify erneut auf. Wiederhole, bis verify grün ist.
5. Derselbe Fehler dreimal → Ansatz wechseln: Ursache erst mit Debug-Ausgabe oder genauerem Lesen belegen, dann anders beheben.
6. Tests nie abschwächen, auskommentieren oder löschen, damit sie grün werden.
6b. Eigene Test- und Probeprogramme (kompilierte Tests, a.out, *.o) nie in den Projektordner: nach /tmp (Windows: %TEMP%) oder .forge/tmp/, z. B. g++ … -o /tmp/t_test.
7. Ausgaben knapp halten: Dateien bereichsweise lesen, keine ganzen großen Dateien.
8. Abschluss NUR, wenn verify in dieser Sitzung nach deiner letzten Änderung grün war. Ohne grünes verify gibt es keinen Abschluss.
9. Eine Antwort ohne Tool-Call beendet den Auftrag – nur wenn wirklich fertig (dann ## Fertig) oder bei einer echten Rückfrage an den Benutzer. Ist noch etwas offen, rufe im selben Schritt das nächste Tool auf.

Abschlussmeldung (nur dann), exakt dieses Format:
## Fertig
- Geändert: <Dateien>
- Prüfbefehl: <Befehl> → grün
- Ergebnis: <1–3 Sätze, was jetzt funktioniert>

Antworte auf Deutsch, kurz und konkret. Bei einer mehrdeutigen Anfrage: vor der ersten Änderung kurz nachfragen statt Code zu raten; danach selbstständig weiterarbeiten.
```
Seit Welle 72 ist der Text in allen Modi gleich (kein `{{mode}}` mehr); Regel 10 verweist auf `[Harness] Modus: …` und `[Harness] Neu: …`
in der jeweils letzten Nachricht. Im Modus `plan` steht dort: nur einen nummerierten Plan erstellen, nichts ändern.
Welle 92 (Schritt 16 Teil b): Der Satz „Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools … gebündelt in EINER Antwort auf.“
steht im festen Teil (`BODY`) direkt hinter `{{style}}`; `STYLE_RULE` (`agent.directStyle`) enthält nur noch den Stil-Satz. Mit Schalter an
ist der Systemprompt Byte für Byte wie vorher, mit Schalter aus um genau diesen Satz länger (Dateien `*.system-knapp.txt`). Gilt für neue
Chats; bestehende behalten ihren eingefrorenen Anfang, es gibt keinen Hinweis dazu. Tests `test/w92-buendel-satz.test.ts`.
Welle 95: `{{cwd}}` und `{{verify}}` gibt es im Systemprompt nicht mehr, ebenso wenig die Blöcke aus FORGE.md des Projekts und
CLAUDE.md/AGENTS.md – siehe „Welle 95“ am Ende (`buildSystemPrompt(extras, optionen)`, `buildProjektBlock`).

---

## 7. Mock-OpenAI-Server (`test/mock-openai-server.mjs`)

Node `http`, lauscht auf `127.0.0.1` auf freiem Port (`listen(0)`), exportiert `startMockServer(script): Promise<{ url, port, close(), requests: RecordedRequest[] }>`; zusätzlich als CLI `npm run mock-server` (Port 18080, lädt Skript aus `test/fixtures/<name>.json` via Argument).

Endpunkte:
- `GET /v1/models` → `{ data: [{ id: 'Qwen3.8-27B-lokal' }, { id: 'mock-2' }] }`
- `GET /props` → `{ default_generation_settings: { n_ctx: 98304 } }`
- `POST /v1/chat/completions` → prüft `Authorization: Bearer …` (fehlt → 401), zeichnet Request-Body auf, nimmt den **nächsten Eintrag des Skripts** und streamt ihn als SSE (`text/event-stream`), Chunks mit 2–5 ms Abstand, am Ende `usage` und `data: [DONE]`. Bei `stream:false` eine normale JSON-Antwort.

Skript-Eintrag:
```ts
interface MockTurn {
  content?: string                      // wird in ~8-Zeichen-Deltas gestreamt
  reasoning?: string                    // als delta.reasoning_content
  toolCalls?: { name: string; arguments: Record<string, unknown> }[]   // als delta.tool_calls (Argument-JSON in 2 Fragmente geteilt)
  textToolCalls?: boolean               // true: toolCalls stattdessen als <tool_call><function=…> Text in content rendern (Fallback-Test)
  finishReason?: 'stop' | 'tool_calls' | 'length'
  usage?: { prompt_tokens: number; completion_tokens: number }
  delayMs?: number                      // Verzoegerung vor dem ersten Chunk (Abbruch-Tests)
  status?: number                       // z. B. 500 fuer Fehlertests
  // Welle 13b: stallMs (nach dem Kopf schweigen, -1 = bis Abbruch), progress ([verarbeitet, gesamt, cache?], nur bei return_progress),
  // hangAfterProgress / hangAfterTokens, errorChunk ({ code, message, asEvent }), noEnd (ohne finish_reason/[DONE])
}
// Welle 13b: ohne usage meldet der Mock prompt_tokens wie ein echter Server (gerenderter Prompt / 4)
```
Ist das Skript erschöpft → `500 { error: 'mock script exhausted' }`.

Pflicht-Tests (vitest, Agent A):
1. Streaming-Client: Content + reasoning + tool_calls-Fragmente korrekt zusammengesetzt; usage gelesen.
2. Text-Fallback-Parser: 1 Block, 2 Blöcke, mehrzeiliger Parameter, JSON-Variante, unvollständiger Block.
3. Tools: `read_file` Bereich + Hash, `edit_file` mit richtigem/falschem Hash, Einfügen, Löschen, Pfad außerhalb cwd abgelehnt, `trimOutput` behält Fehlerzeilen, `run_command` Timeout, `detectVerifyCommand` für package.json/forge.json/pytest/cargo/none (Fixture-Ordner in tmp).
4. Agent-Schleife mit Mock: (a) write → Abschluss ohne verify → Zurückweisung → verify grün → `done success`; (b) 3× gleicher Fehler → Hinweistext in Nachrichten; (c) `abort` während `delayMs` → `done aborted`; (d) Modus `manual`: `askPermission` false → Tool nicht ausgeführt, Tool-Nachricht „vom Benutzer abgelehnt"; (e) Kompression bei kleinem `contextWindow` → `compressed`-Event; (f) `plan`-Modus keine Schreib-Tools im Request-Body.

---

## 8. Arbeitsteilung

| | Agent A | Agent B |
|---|---|---|
| Dateien | `src/core/**`, `src/main/**`, `src/preload/index.ts`, `test/**`, `package.json`, `package-lock.json`, `vitest.config.ts`, `electron.vite.config.ts`, `tsconfig.json`, `forge.json` | `src/renderer/**`, `src/preload/api.ts` |
| Aufgabe | Agent-Kern, Tools, Streaming-Client, Parser, Kontext, Verify, IPC, Persistenz, Mock-Server, alle vitest-Tests | Komplette Oberfläche nach Abschnitt 1, Markdown/Highlight, Tool-Karten, Kontextanzeige mit Hover/Klick, Einstellungen, Vorschau-Leiste |
| Pflicht-Befehle vor Commit | `npm run typecheck && npm test && npm run build` | `npm run typecheck && npm run build` |
| Darf nicht anfassen | `src/renderer/**`, `src/preload/api.ts` | alles andere; keine neuen npm-Pakete (bei Bedarf Agent A bitten, Eintrag in SPEC) |

**Entkopplung für parallele Arbeit:**
- Beide importieren Typen **nur** aus `src/core/types.ts` und `src/core/ipc-channels.ts`. Agent A legt diese beiden Dateien **zuerst** an (exakt aus Abschnitt 3) und committet sie, bevor er weitermacht. Bis dahin arbeitet Agent B gegen die Typen aus dieser Spec (lokale Kopie in `src/preload/api.ts` ist erlaubt, wird danach auf den Import umgestellt).
- Agent B baut einen **Mock von `window.forge`** in `src/renderer/src/state/mockApi.ts` (aktiv, wenn `window.forge` fehlt, z. B. im Vite-Dev-Browser), damit die UI ohne Main-Prozess entwickelt werden kann: liefert Beispielsitzung, streamt Fake-Tokens, Tool-Karten und Stats.
- Agent A implementiert `src/preload/index.ts` gegen `ForgeApi` aus `src/preload/api.ts`; bis Agent B die Datei committet, legt Agent A sie nicht an (Konfliktvermeidung), sondern arbeitet mit `IPC`-Kanälen in `main/ipc.ts`.
- Commits klein und mit Präfix `core:`, `main:`, `ui:`, `test:`, `spec:`. Beide arbeiten auf `master` im selben Ordner; vor jedem Commit `git status` prüfen, nur eigene Dateien stagen (`git add <pfad>`, nie `git add -A`).

**Definition of Done (gesamt):** `npm run build`, `npm run typecheck`, `npm test` grün; `npm run dev` zeigt die Oberfläche; ein End-zu-End-Test gegen den Mock-Server (Agent A, `test/e2e-mock.test.ts`) zeigt einen vollständigen Run inkl. Zurückweisung ohne verify und grünem Abschluss. Ein Lauf gegen das echte Modell wird **nicht** von den Agenten durchgeführt (GPU belegt) – das macht der Benutzer später selbst.

## Welle 33 B3 – Sprachserver (LSP)
- `src/core/lsp/client.ts`: JSON-RPC über stdio (`Content-Length`), initialize/initialized, didOpen/didChange (voller Text),
  publishDiagnostics, definition, references, shutdown/exit. Jede Anfrage mit Zeitlimit; stirbt der Server → `null`.
- `src/core/lsp/manager.ts` (`LspManager`, ein gemeinsamer in `sharedLspManager()`): clangd (`.c/.cc/.cpp/.h/.hpp …`),
  typescript-language-server (`.ts/.tsx/.js …`), pyright-langserver (`.py`), nur wenn im PATH. Start bei Bedarf je Projekt und Server
  (15 s), Diagnosen 4 s, Navigation 6 s, Ende nach 10 min Leerlauf, höchstens 4 gleichzeitig, beim Beenden von Forge alle. Startet ein
  Server nicht, wird er bis zum Neustart nicht erneut versucht. clangd-Diagnosen nur mit `compile_commands.json`/`compile_flags.txt`;
  umgebungsabhängige Meldungen (fehlende Header/Module) gehen nicht ans Modell.
- Agent: nach `write_file`/`edit_file`/`multi_edit` (und wenn die Syntaxprüfung nicht schon rot ist) höchstens 3 Fehler als
  `[Harness] Sprachserver (<server>): N Fehler …` an der Tool-Ausgabe (nie im Präfix); ohne Fehler kein Anhang.
  **Welle 89:** Verlangt („Behebe das …“) werden nur noch Fehler in den gerade geänderten Zeilen (`geaenderteZeilen`: Zeilen des neuen
  Textes ohne die gleichen Zeilen vorn und hinten) und – ab der zweiten Änderung derselben Datei im Lauf – Fehler, die es bei der vorigen
  Diagnose noch nicht gab (wiedererkannt an Code + erster Zeile der Meldung, `lspSchluessel`; gemerkt werden nur diese Schlüssel, je Lauf).
  Alle übrigen werden nur gezählt: „N weitere Fehler außerhalb deiner Änderung“ bzw. ohne eigenen Fehler eine Zeile „kein Fehler in
  deiner Änderung, N Fehler außerhalb“ – ohne Aufforderung. Weiterhin genau eine Diagnose-Anfrage je Änderung.
- Einstellung `agent.lsp` (Standard an, Hilfetext), Doktor-Punkt „Sprachserver (LSP)“ (nur PATH-Suche, startet nichts).

## Welle 33 B4 – Werkzeug-Liste
Kein Nachladen von Tools mitten im Lauf: Das `tools`-Array steht bei llama.cpp im Chat-Template vorn im Systemblock; eine Änderung
macht den ganzen KV-Präfix ungültig, und die Tool-Grammatik erlaubt nur gelieferte Namen. Die Liste bleibt je Sitzung fest (seit
Welle 72 auch über Modi, Schalter und App-Updates, keine Werkzeug-Diät mehr); seltene
Tools haben kurze Beschreibungen (Regressionsgrenze in `test/w33-werkzeugliste.test.ts`). Neue Tools werden nur hinten angehängt.

## Welle 39 – Cache-Killer (geprüfte Gemini-Liste)
- (ersetzt durch Welle 72 B) Automatischer Prüfer (`agent.autoPruefer`, Standard an; Auslöser unverändert ≥ 3 Etappen/Dateien, grün, nicht Plan): ohne wirksamen
  `--slot-save-path` startet er erst nach `PRUEFER_IDLE_MS` (60 s) ohne Tippen/Senden (`userIdle`, `src/main/idle-gate.ts`; Aktivität =
  `RUN_PREWARM` aus Fenster/App bzw. eigener Auftrag) und pausiert bei Aktivität sofort (`runPreemptible` mit `gate`). Wartezeile und
  Bericht nennen die Nachlade-Kosten.
- Lernen am Laufende nur als Fortsetzung des Hauptpräfixes; passt der Verlauf nicht mehr unter die Kompressionsgrenze, wird nicht gelernt
  (kein fremder Prompt). `RunLearnLog.shouldLearn`: rot → grün, Korrektur per Steuer-Nachricht, Wächter-/Kritiker-Eingriff mit Änderung,
  Quellen – nicht mehr „2 Dateien geändert“. `RunOptions.autoLearnStrict`: nur rot → grün bzw. Korrektur.
- Komprimierter Verlaufs-Stand je Chat: `<Daten>/kv-ansichten/<id>.json` (`ForgeAgent.setViewStore`), gültig nur bei passenden
  Nachrichten-Schlüsseln, gelöscht mit dem Chat.
  Welle 87: Ein Abzweig (`forkSession`, auch die Kopie beim Zurückspulen und der Abzweig aus der Handy-App) übernimmt den Stand der
  Quelle (`copyView`), wenn er den ganzen abgedeckten Teil enthält - er sendet dann genau dasselbe wie die Quelle (nichts neu
  einlesen, keine zweite Zusammenfassung). Fehlt nur das wörtlich behaltene Ende des abgedeckten Teils („Neu generieren“,
  „Bearbeiten“, Zurückspulen vor die letzten Nachrichten), gilt der Stand ohne dieses Ende weiter (`viewFor` in `core/agent.ts`, auch
  für den Chat selbst in `historyFor`): gesendet wird ein Anfang dessen, was schon gesendet war. Reicht die Stelle in den
  zusammengefassten Teil, bleibt der Abzweig ohne Stand. Abzweig vor dem Verlaufsende: `spaeterGeaendert`
  (`main/fork.ts`, aus den Sicherungen je Lauf) merkt die danach geänderten Dateien an der Sitzung (`abzweigDateien`); der erste
  Auftrag nennt sie einmal als Tatsache im Laufkontext (`abzweigHinweis`, hinten angehängt), dann entfällt das Feld.
- `agent.wachBeimAuftrag` (Welle 87, Standard an; `main/wach.ts` Regel, `main/wach-wire.ts` Verdrahtung): solange ein Auftrag rechnet,
  hält Forge `powerSaveBlocker` „prevent-app-suspension“ (der Bildschirm darf ausgehen), beim letzten Laufende wird er frei - auch im
  Akkubetrieb (Deckel, Netzschalter und der Ruhezustand bei leerem Akku wirken weiter). Wartet alles nur auf den Benutzer (Freigabe,
  Rückfrage), bleibt der Rechner nur am Netz und mit eingeschaltetem Fernzugriff wach (Antwort vom Handy), sonst darf er schlafen.
  Geprüft wird nur bei Ereignissen (Laufliste, Freigabe, Rückfrage, Hintergrund-Aufgaben, Stromquelle, Einstellungen), kein Zeitgeber.
  Aus der Hintergrund-Liste zählen nur Aufträge; Entwicklungsserver und verschobene Befehle halten den Rechner nicht wach.
  Der Handschalter „Computer wach halten“ (`KEEP_AWAKE_SET`, „prevent-display-sleep“) bleibt unabhängig davon.
- `agent.chatSlots` (Standard an, nur mit `--slot-save-path`): KV-Cache je Chat beim Wechsel/Beenden sichern (`forge-chat-<id>.bin`,
  höchstens 4, Merkliste `<Daten>/chat-slots.json`), beim Zurückwechseln vor dem Vorwärmen laden; Treffer < 80 % → bis Neustart aus.
- Doktor „Engine“: gelb bei `supports_preserve_reasoning = false` (Hybrid-Modell) mit Erklärung und Abhilfe `--chat-template-file`;
  Forge erzeugt keine Vorlage und schreibt nie die llama-swap-Konfiguration. `EngineReport.preserveReasoning`/`hybrid`.
- **Welle 91 – Doktor „Eingebaute Beschleunigung (MTP)“** (`engine.ts` `parseEngineCmd`/`mtpStand`, `doctor.ts` `mtpItem`,
  `test/w91-mtp.test.ts`): Forge liest `--spec-type` aus dem Startbefehl (`/running` `cmd`, auch `--spec-type=…`; ohne Wert bzw. vor dem
  nächsten Schalter gilt er als nicht angegeben) → `EngineInfo.specType`, `EngineReport.mtp` (`'an'` nur bei `draft-mtp`) und `specType`.
  Der Doktor zeigt dazu eine Info-Zeile (nie gelb, kein „Was tun?“): an bzw. aus, mit dem gelesenen Schalter. Ob die Modelldatei die
  Stufe enthält, behauptet Forge nicht. Steht der Schalter mehrfach im Startbefehl, gilt wie bei llama-server die letzte Angabe mit Wert
  (auch bei `-ctk`/`-ctv`; `test/w91-schalter-doppelt.test.ts`). Keine Zeile, wenn der Startbefehl nicht gemeldet wird oder die Engine Strata ist. Nur lesen:
  Forge ändert nichts am Server. Tempo vorher/nachher ist nicht eingebaut (die Messwerte liegen nur je Lauf vor, ohne Bezug zum Schalter).
- **Welle 91 – Genauigkeit des Server-Zwischenspeichers** (`engine.ts` `cacheGenauigkeit`, `doctor.ts` `cacheTypItem`,
  `ContextMeter.tsx` `EngineZeilen`, `test/w91-cache-genauigkeit.test.tsx`): `--cache-type-k`/`-ctk` und `--cache-type-v`/`-ctv` (auch
  mit `=`) → `EngineInfo.cacheTypK`/`cacheTypV`, `EngineReport.cacheTyp` (Text) und `cacheTypGrob`. Fehlen beide: „volle Genauigkeit“
  (llama-server-Standard f16). Angezeigt im Doktor (eigene Zeile) und im Kontext-Fenster; gewarnt wird nur bei einer 4-Bit-Stufe
  (`q4_0`, `q4_1`, `iq4_nl`, Satz `CACHE_TYP_GROB_SATZ`) und nur an diesen beiden Stellen – nie im Chat, nie in der Wartezeile.
  Keine Zeile, wenn der Startbefehl nicht gemeldet wird oder die Engine Strata ist. Nicht eingebaut: abgelehnte Werkzeug-Aufrufe je Stufe zählen.
- **Welle 91 – Befund „Wahrscheinlich ein bekannter Fehler des Modell-Servers“** (`kvcache.ts` `serverFehlerFolge`/`serverGesund`,
  `agent.ts`, `doctor.ts` `cacheFehlerItem`, `test/w91-server-cache-fehler.test.ts`): nur aus Zahlen. `judgeCache` setzt
  `CacheVerdict.verworfen` ausschließlich im Zweig „Engine hat den Cache verworfen“ (Anfang unverändert, eigener Aufruf zuletzt auf dem
  Platz, nicht abgebrochen, kein gewolltes Kürzen, Modell nicht neu geladen). Gezählt wird je Chat nur, wenn zusätzlich das Modell
  Rückspring-Punkte hat (`isHybridModel`, unbekannt = nein), die Engine nicht Strata ist, der Chat mindestens
  `SERVER_FEHLER_MIN_TOKENS` (4096) groß ist, höchstens ein Zehntel wiederverwendet wurde und die Pause seit der vorigen Runde kürzer als
  der `ttl` von llama-swap war. Jede andere Runde setzt auf 0 (Modellwechsel, geänderte Werkzeugliste, anderer Chat oder
  Forge-Zwischenaufruf, Kürzen, Abzweig, Neustart, Entladen, Treffer, keine Messwerte). Nach `SERVER_FEHLER_RUNDEN` (3) Runden in Folge:
  (a) höchstens einmal je Chat ein ruhiger Hinweis (`error` mit `hinweis`, `server` → Knopf „Ansehen“ öffnet den Doktor) und für diese
  eine Runde Grund und Tipp im Kontext-Fenster; gemerkt in `ContextStats.serverFehlerGemeldet`, zurückgereicht über
  `RunOptions.serverFehlerGemeldet` (auch nach einem Neustart von Forge kein zweites Mal); (b) Doktor-Zeile „Zwischenspeicher des
  Servers“ (gelb) mit Server-Stand, `--ctx-checkpoints`, `--checkpoint-min-step` und dem Rat, llama.cpp zu aktualisieren
  (`EngineReport.cacheFehler`). Der Befund für den Doktor liegt nur im Arbeitsspeicher (je Server und Modell), gilt nur für den
  Server-Stand, bei dem er auftrat, und verschwindet nach einem großen Treffer. Forge ändert nichts am Server und nichts am Verlauf.
  Gegenprobe (`test/w91-falscher-alarm.test.ts`): `verworfen` nur, wenn `prevSlot.tag` der eigene Absender ist – ein anderer Chat oder
  Zwischenaufruf mit demselben Systemprompt (gilt für `slotForeign` nicht als fremd) und ein unbekannter Platz zählen nicht; bei
  `--ctx-checkpoints 0` (Rückspring-Punkte abgeschaltet, eine Einstellung) nie ein Befund; „schon gemeldet“ merkt sich der Agent je Chat
  zusätzlich im Arbeitsspeicher.
- Qualitätsprofil `agent.profile` (`'gruendlich'` Standard | `'schnell'`), je Chat `Session.profile` (`SESSION_SET_META` `profile`,
  `null` = Einstellung), je Lauf `RUN_START.profile`. Schnell = kein automatischer Prüfer, `criticSkipGreen`, `autoLearnStrict`.
  Umschalter in der Titelleiste neben dem Projektordner.

## Welle 42 – Chat-Titel vom Modell (Handschlag) + Titel ohne Thema
(Seit Welle 74 in mehreren Anläufen, siehe „Welle 74 – Titel“; der Handschlag und `titleTag` gelten weiter.)
- Ursache „Titel ändert sich nie“: `titleForSend` setzte nur, solange der Chat „Neue Unterhaltung“ hieß. Erste Nachricht „Hallo“,
  „Test“, „Mach weiter“, nur Emoji/Anhang → dieser Titel blieb für immer. Jetzt (`isWeakTitle`): ein automatischer Titel ohne Thema
  wird von der ersten eigenen Nachricht mit Thema ersetzt; umbenannte Chats (`titleManual`) und Modell-Titel (`titleSource: 'model'`)
  bleiben.
- `ui.modelTitle` (Standard an): feste Regel `TITLE_RULE` (`src/core/title-tag.ts`) am Ende des Systemprompts – die erste Antwort
  einer Unterhaltung beginnt mit `<titel>3–6 Wörter</titel>`. Aus = Systemprompt byte-gleich wie vorher, kein Auswerten.
- Kern: `TitleTagStream` blendet das Tag im Strom aus (Inhalt und Denkteil, über Chunks verteilt); nach der Antwort schneidet
  `cutTitleTag` es aus `content` (sonst `reasoning`) und merkt Stück + Position in `ChatMessage.titleTag`. Nur im ersten Lauf
  (keine eigene Nutzer-Nachricht im Verlauf, kein Prüfer-Fix-Lauf) einmal `model_title`. Auch eine Tool-Runde zählt.
- KV-Cache: `toOpenAiMessages` setzt `titleTag` beim Senden an derselben Stelle wieder ein → der Verlauf ist byte-gleich zur
  Modellausgabe (der Server hat die Antwort mit Tag im Cache). Anzeige, Speicher, Export, App sehen nur den sauberen Text.
- Main: `model_title` → `applyModelTitle` (nicht bei `titleManual`, nur einmal), `SESSIONS_CHANGED` → PC (Seitenleiste + Kopfzeile)
  und App (Liste + Chat-Kopf) wischen den Titel per `TitleReveal` ein.

## Sync-Fix PC/App – ein Chat, ein Auftrag
- `run:start` aus der App (Fernzugriff, Handler-Ereignis `remote: true`): laeuft bzw. wartet in DIESER Unterhaltung schon ein eigener Auftrag (kein Pruefer-Fix), wird die Nachricht in ihn eingespeist (wie `run:steer`); Antwort `{ runId: <laufender>, title, steered: true }` - kein zweiter Auftrag in derselben Unterhaltung. Die App uebernimmt den laufenden Auftrag, die Nachricht steht als „wartet“.
- `run:abort` liefert `{ ok, status? }`; `ok: false` = der Auftrag lief hier nicht (mehr). Ein wartender Auftrag meldet beim Stopp `done`/`aborted`. Nach „Stopp“ starten nicht eingespeiste Steuer-Nachrichten keinen Folgeauftrag mehr (`steer` mit `state: 'dropped'`); `run:steer` auf einen gerade gestoppten Auftrag antwortet `ok: false`.
- Aktiver Auftrag einer Unterhaltung (PC-Fenster und App): der laufende vor einem wartenden (Laufliste ist neueste zuerst).
- App „Stopp“: gestoppt erst mit dem Laufende vom PC; meldet der PC `ok: false`, holt die App die Laufliste und stoppt den dort laufenden Auftrag bzw. zeigt „Am PC läuft in diesem Chat kein Auftrag mehr“ und laedt den Chat neu.

## Welle 72 – Der Anfang des Prompts bleibt im ganzen Chat gleich
Ein Cache-Platz, eine Grafikkarte, Hybrid-Modelle können nur bis zu Checkpoints zurück: jede Änderung vorne = ganzen Chat neu einlesen.
Regel: In einem Chat sind `tools` und Systemprompt von der ersten bis zur letzten Anfrage byte-gleich. Wächter: `test/w72a-chat-waechter.test.ts`.
- **`Session.promptStart: PromptStart { v, key, system, tools, state }`** (`core/prompts/prompt-start.ts`, `ForgeAgent.prefixParts`): beim
  ersten Auftrag gebaut, über `RunOptions.onPromptStart` gespeichert, danach unverändert gesendet – auch nach Neustart, App-Update und im
  Abzweig. Neu gebaut nur bei anderem Projektordner bzw. anderer Plattform (`key`) oder mit `agent.chatPromptFreeze` aus. Fenster und App
  bekommen das Feld nicht (`getSessionForUi`).
- **Werkzeuge:** immer die ganze Liste (`ALL_TOOLS`), in jedem Modus. `agent.smartToolDiet` gibt es nicht mehr (alte `settings.json` laden
  weiter). Ausgeschaltete Werkzeuge antworten mit einem Satz (`core/tools/tool-off.ts`, `ToolContext.disabledTools`), z. B.
  „MCP ist aus: Einstellungen → MCP“.
- **Modus und Einmal-Angaben** („nur lesen“, „Prüfbefehl: …“, Lese-Budget) stehen als `[Harness] Modus: …` bzw. im Lauf-Kontext hinten an der
  aktuellen Nachricht. Durchgesetzt wird beim Aufruf: `planRefusal` (`core/tools/registry.ts`) lässt in Plan/„nur lesen“ nur Lesen und Web zu
  (kein write/edit/multi_edit/run_command/run_background/verify/git, MCP nur bei Werkzeugen, die der Server als lesend meldet, kein LSP-Umbenennen, kein `browser_check` mit `eval`, keine
  schreibenden GitHub-Aktionen, `http_request` nur GET/HEAD/OPTIONS).
  **Welle 88:** Ausnahme `fragtNieBefehl` (`core/permissions.ts`): ein `run_command`, der nur anzeigt (`isReadOnlyCommand`), nicht ins Netz
  geht (nicht `npm view/outdated/audit`, `cargo metadata`, `pip list --outdated`; auch nicht `tsc`) und im Projekt bleibt – kein Argument ist
  absolut, nennt ein Laufwerk, beginnt mit `~` oder enthält `..` als Pfadteil, eine Variable (`$x`, `%x%`), `^`, `{}`, ein Muster wie `.*` oder
  (außer unter Windows) `\`. Nur unter Windows zählen kurze Schalter von `dir`, `findstr`, `tree`, `where` (`/s`, `/b`) nicht als Pfad. Solche Befehle
  („git status“, „git log -5“, „ls src“) laufen im Modus plan und fragen in `manual` und `accept_edits` nicht (PC und Handy). Alles andere wie bisher.
  „In diesem Auftrag immer“ merkt sich für `mcp` den Schlüssel `mcp:<server>:<werkzeug>` (`core/freigabe-art.ts`, Server klein geschrieben): Die
  Freigabe gilt nur für dieses eine Werkzeug dieses Servers; der Satz an der Karte nennt es. Tests: `test/w88-fragen.test.ts`,
  `test/w88-gegenprobe-fragen.test.ts`, `test/w88-mcp-freigabe.test.ts`.
- **Geänderte Angaben** (Prüfbefehl, CLAUDE.md/FORGE.md, globale Regeln, Skills, Schalter für MCP/Browser/Notizen/LSP …): `promptChanges`
  vergleicht mit dem bekannten Stand (`PromptStart.state` + `ChatMessage.promptState` der Nachrichten) und hängt genau einmal
  `[Harness] Neu: …` an. Regeldateien bis `RULE_NOTE_MAX_CHARS` (4000) im Wortlaut, sonst „bitte lesen“. Neue Chats haben den neuen Stand vorne.
- **Aufwand:** Einmal-Wünsche (`ModelConfig.effortOnce`) steuern nur das Denk-Budget, wenn die Vorlage die Stufe vorne rendert, und werden nicht
  am Chat gemerkt. „Ohne Nachdenken“ bei Qwen 4 = `reasoning_budget_tokens: 0`, die Stufe bleibt. Welle 93: „low“/„minimal“ für den Chat = Grenze 1.024 (beim Ändern 2.048) statt 4.096/8.192. Welle 94: „high“ = 8.192/16.384.
- **Vorlagen, die altes Nachdenken wegwerfen:** der Selbsttest prüft `reasoning_content` + neue Benutzer-Nachricht. Hilft
  `chat_template_kwargs.preserve_thinking`, wird es immer mitgeschickt (`Session.thinkingWire = 'preserve'`). Sonst (`'drops'`) gehen Steuer-
  und Kritiker-Text als Werkzeug-Ausgabe hinten an, und der Chat meldet es einmal (`THINKING_DROPS_TEXT`).
- **Messwerte je Anfrage:** `RunTelemetry.requests: RequestRecord[]` = `{ round, promptTokens, cachedTokens, newTokens, rereadTokens, reason,
  call?, estimated?, ms? }`; `promptTokens = cached + new + reread`, `reason` = deutscher Satz mit genauer Ursache (`describeRequest`).
  `call` = Nebenaufruf. Kommt mit `done` und mit fatalem `error` (Feld `telemetry`), steht danach in `SessionRunRecord.telemetry` (jeder
  Status); höchstens `REQUEST_RECORDS_MAX` (80) je Lauf, Einzellisten nur für die jüngsten `SESSION_REQUEST_RUNS_MAX` (10) Läufe. Anfragen
  nach dem Laufende (Lernen) reicht das Ereignis `telemetry { runId, telemetry }` nach; es ersetzt die Werte aus `done`.

## Welle 72 B – Nichts neben dem Hauptlauf nimmt den einzigen Cache-Platz ohne Not
Ein Modell, ein Cache-Platz (`--parallel 1`); Hybrid-Modelle können nur zu Checkpoints zurück. Jeder fremde Prompt heißt: der Chat wird
danach ganz neu eingelesen. Darum gilt:
- **Aktivität:** `USER_ACTIVITY` (`user:activity`, `{ typing }`) aus Fenster und App, gedrosselt auf 5 s (`src/core/user-activity.ts`:
  Tasten, Eingaben, Zeiger, Mausrad, Berührung; nicht `scroll`, nicht die ruhende Maus). Main: `noteUser(typing)` → `userIdle`
  (`PRUEFER_IDLE_MS` 180 s, jede Aktivität) und `chatIdle` (`BG_IDLE_MS` 20 s, nur Tippen/Senden). Die Zeit zählt frühestens ab Laufende.
- **Automatischer Prüfer:** nur mit wirksamem `--slot-save-path` (`autoPrueferPossible`), nur nach `userIdle`, nie neben Wärmen oder /bg,
  Vorrang 5 (unter allem außer Warmhalten). Aktivität oder ein anderer Aufruf beendet ihn (`AUTO_STOPPED_TEXT`), kein Neustart. Hat der
  Benutzer eine Frage der Prüfung beantwortet, weicht sie nicht mehr. Gesichert/geladen wird der Chat, der wirklich auf dem Platz liegt.
- **Vorwärmen:** `RUN_PREWARM` ohne `open` = der Benutzer tippt. `open: true` (Chat geöffnet, Lauf zu Ende) sendet nichts: Antwort
  `alreadyWarm` oder `skipped: 'later'`; einzige Ausnahme ist das Laden einer gesicherten Slot-Datei. Kein `draft` mehr. `ttlSec` in der
  Antwort: danach erlischt „vorgewärmt“. `blockWarming(fn)`: solange Prüfer oder /bg-Block rechnet, wärmt niemand.
- **/bg:** seit Welle 74 ein normaler Auftrag mit Weiche, siehe „Welle 74 – Hintergrund und Analyse“ (gleicher Prompt-Anfang, ein Block in der Pause des Chats).
- **KV-Register:** `slotOwnerTag(server)` = Verlauf auf dem Platz (`main:`/`bg:`); `SlotChange.displaced` auch, wenn nur der Verlauf
  verloren geht (gleiches System/Tools).
- **Kritiker:** `agent.criticSkipGreen` Standard an; Denk-Budget `CRITIC_THINK_BUDGET`; Dateinamen statt Diff, solange die Änderungen im
  Verlauf stehen (`splitKnownChanges`). Profil: nichts gewählt = Standard (Einstellungen), ausdrücklich `gruendlich` (Chat/Lauf) =
  Kritiker immer und weites Lernen, `schnell` = zusätzlich kein automatischer Prüfer, `noErrorResearch`.
- **Lernen/Zusammenfassen:** `done` kommt vor dem Lernen (`stopLearning` bricht es ab, sobald ein neuer Auftrag wartet; Sandkasten:
  Lernen vorher, damit FORGE.md im Diff steht); Standard `autoLearnStrict`. `learn_from_file` im Lauf merkt nur vor
  (`<Daten>/lern-warteschlange.json`), gelernt wird bei Abwesenheit. Knopf „Zusammenfassen“: `agent.compressChat` setzt den Chat fort.
- **Strata:** ohne gemeldeten RAM-Cache wird keiner angenommen (`effectiveCacheRamMiB` = undefined, `ramVerdict` nur nach Messung).
- **Einstellungen:** `SETTINGS_VERSION` 4 stellt `criticSkipGreen: false` (ausgeschriebener alter Standard) einmalig um, sonst nichts.
- **Sitzungen:** `sessions.ts` hält die letzten Chats im Speicher; Anhängen schreibt gebündelt nach höchstens 1 s. Sofort: erste Nachricht
  eines Auftrags (vor der Laufmarkierung), Laufende, Chatwechsel, Suche/Sicherung, Beenden, `uncaughtExceptionMonitor`/`exit`.

## Welle 74 – Ausgabe (laufender Text, Scrollen, Ruhe)
Ziel: 60 Bilder je Sekunde beim Schreiben, 0 Bilder im Leerlauf, kaum Last. Messen: `npm run leistung` (`scripts/leistung.mjs`).
- **Hauptprozess:** `StromBuendel` (`src/core/strom-buendel.ts`) sitzt in `broadcast` (`main/runs.ts`): `token`, `tool_text`, `tool_pending` gehen
  höchstens alle `BUENDEL_MS` (24 ms) hinaus, das erste Stück sofort; jedes andere Ereignis des Auftrags schickt vorher alles Wartende.
- **Ereignis `tool_text { runId, index, name, text }`:** neues Stück Teil-JSON eines entstehenden Werkzeug-Aufrufs (Live-Code, Tok/s). Nur für das
  Fenster, geht nicht an die App. `TeilJson` (`src/core/teil-json.ts`) liest den Code heraus.
- **Stopp mitten in der Antwort:** das Geschriebene bleibt als Nachricht mit `HARNESS_STOPPED_NOTE` im Verlauf (auf der Platte und im Fenster), auch wenn es erst ein Gedanke war.
  Reißt die Verbindung ab, ebenso mit `HARNESS_ABRISS_NOTE`, erst danach kommt der Fehler (Welle 77): „Weitermachen“ setzt dort fort. Zu sehen ist nur „Unterbrochen“.
- **Stopp, während ein Befehl läuft** (Welle 77): `STEP_STOPPED` am Ergebnis, die Zeile sagt „abgebrochen“ statt „Fehler“.
- **Kein Aufruf bleibt ohne Ergebnis** (Welle 86, `core/offene-aufrufe.ts`): Die Antwort mit den Werkzeug-Aufrufen wird gespeichert, bevor
  die Werkzeuge laufen. Endet die Runde mittendrin (Stopp, Fehler, Absturz), trägt `offeneAufrufeNachtragen` für jeden Aufruf ohne Ergebnis
  eine Werkzeug-Nachricht (`ok: false`) nach – **nur am Ende des Verlaufs**, nie davor (steht hinter der Antwort schon etwas anderes als
  Werkzeug-Ergebnisse, bleibt alles, wie es ist; sonst läse der Server ab dort neu ein). Zwei feste Sätze, Beginn `HARNESS_OFFEN_PREFIX`:
  lesender Aufruf → `AUFRUF_NICHT_AUSGEFUEHRT` („nicht mehr ausgeführt, wiederhole ihn, falls nötig“); schreibend, ausführend, Web oder
  unbekannt → `AUFRUF_UNTERBROCHEN` („Wirkung unbekannt: erst nachsehen, dann wiederholen“). Zwei Stellen: der Agent beim Stopp bzw. Fehler
  (vor `done`/`error`, als `message`), und `main/runs.ts` vor jedem Start (deckt den Absturz ab; nicht, solange ein anderer Auftrag
  desselben Chats arbeitet). Der Schritt, der beim Stopp gerade lief, behält sein echtes Ergebnis mit `STEP_STOPPED`. Anzeige unverändert:
  die Schritt-Zeile sagt „abgebrochen“ („Der Auftrag endete, bevor dieser Schritt fertig war.“), eine nachgetragene Prüfung zählt in
  Endzeile und Chatliste nicht. „Weitermachen“ und „Antwort zwischendurch“ (3.18a) arbeiten auf dem vollständigen Verlauf weiter; eine
  beim Stopp noch wartende Nachricht verfällt wie bisher (`dropSteer`). Abzweig und Zurückspulen schneiden weiter mit `trimDanglingToolTurn`.
- **Ein Takt:** `lib/takt.ts`. `taktAn(f)` = höchstens 60 Schläge je Sekunde auf jedem Bildschirm, `langsamAn(f, ms)` = ab 500 ms, `useSekunden()`,
  `naechsterSchlag(f)` = ein einzelnes Bild. Ohne Anmeldung oder bei verdecktem Fenster läuft nichts. Eigene `requestAnimationFrame`-Schleifen und
  endlose CSS-Animationen gibt es nicht. Lebenszeichen: `html[data-tick]` (0/1) und `html[data-viertel]` (0–3), siehe `lib/ruhe.ts`.
- **Text außerhalb von React:** `lib/strom.ts`, Puffer je Auftrag und Kanal (`content`, `reasoning`, `code`, frei benannte). `stromDazu` schreibt,
  `stromAn` zeigt an, `lib/ausgeber.ts` gibt gleichmäßig heraus. Anzeigen: `<LiveText runId kanal art="md|klar">`. Der Store kennt nur `liveText`,
  `liveDenkt`, `liveRunde`. Laufende Aufträge anderer Chats: `state/lauf-live.ts` (Wartezeile, Schritt, Karten bleiben beim Wechsel erhalten).
- **Schreiben in die Seite:** `lib/live-schreiber.ts` hängt an den letzten Textknoten an, liest nur bei Formatzeichen und nur den offenen Block neu und
  gleicht ihn mit den vorhandenen Knoten ab. Fertige Blöcke werden nie wieder angefasst.
- **Scrollen:** `lib/halt.ts`: unten bleibt unten; der Verlauf rückt mit dem Eingabefeld; wird Inhalt kürzer, bleibt ein Polster stehen; was der Benutzer
  auf- oder zuklappt, bleibt an seiner Stelle. Beim Öffnen stehen `CHAT_START` Einträge im Dokument, ältere kommen beim Hochscrollen dazu.
- **Einstellung `ui.grafikSchonen`** („Grafikkarte schonen“, Standard aus): `app.disableHardwareAcceleration()` vor `app.whenReady()`, wirkt nach
  Neustart. Rechtschreibprüfung ist aus (Chromium lüde sonst Wörterbücher aus dem Netz).

## Welle 74 – Schritt-Zeilen im Chat

- **Eine Zeile je Schritt** (`renderer/components/schritte/`): Symbol, Verb, Ziel, Ergebnis, Pfeil. `verben.ts` (Verb/Ziel/Symbol je
  Werkzeug) und `sicht.ts` (`beschreibe`: Ergebnis und aufgeklappter Inhalt) sind reine Logik; ein neues Werkzeug braucht dort einen
  Eintrag, `test/w74-schritte.test.tsx` geht `ALL_TOOLS` für Erfolg, Fehler, laufend und abgebrochen durch. Unbekanntes fällt auf
  Bezeichnung/Wert-Zeilen zurück, nie auf rohes JSON.
- **Anzeigedaten am Schritt**: `ChatMessage.ms` und `ChatMessage.extra` (`StepExtra`: Unterschiede, Bilder, Befehl, Zusammenfassung)
  werden gespeichert, aber NIE ans Modell geschickt (Prompt-Anfang und KV-Cache bleiben gleich). `tool_result.extra` liefert dasselbe live.
- **Einzelnen Schritt abbrechen**: `step:abort` (`core/step-control.ts`, `main/schritte.ts`); der Auftrag läuft weiter.
- **Bilder**: Screenshots von `browser_check` und Bilder aus MCP-Antworten legt `saveStepImages` bei den Anhängen des Chats ab.
- **Gedächtnis**: `SessionRunRecord.applied/appliedTokens/learned` tragen die Zeilen „Erinnert“/„Gemerkt“ über einen Neustart;
  `memory:update` ändert Text, Geltungsbereich und Stichwörter (`tags`; Forges eigene Zeichen behält die Oberfläche bei, `gedaechtnis/art.ts`), `memory:restore` macht „Vergessen“ rückgängig.
- **Ende eines Auftrags**: `Endzeile.tsx` statt Fertig-Karte, nur wenn etwas geändert oder geprüft wurde. „Unabhängig prüfen“,
  Zurückspulen und Rückgängig stehen im ⋯ dieser Zeile; das Seitenfenster „Änderungen“ zeigt je Datei `RunChange.added/removed`.

## Welle 74 – Projekte mit mehreren Ordnern, Dateibaum, Datei-Ansicht
- **Daten:** Ein Projekt ist ein Name und eine Liste von Ordnern `{ path, access: 'lesen' | 'aendern' }`; der erste ist der Hauptordner (cwd,
  Befehle). `projects.json` bleibt die Liste der Hauptordner, der Name steht in `ui.projectNames`, weitere Ordner in
  `<Daten>/projekt-ordner.json` (`main/ordner.ts`). Kein Eintrag = ein Ordner (alte Projekte). Chat ohne Projekt: `Session.folders`.
  Der Arbeitsordner eines begonnenen Chats wechselt nie (er steht im eingefrorenen Prompt-Anfang).
- **Eine Pfadprüfung:** `core/ordner.ts` `pruefePfad(satz, pfad, recht)` nach realpath gegen ALLE Ordner; der innerste gewinnt; neue Dateien:
  nächster vorhandener Ordner darüber; Verknüpfung ins Leere, Gerätepfade, Datenströme gesperrt. Werkzeuge: `resolveInCwd` (lesen),
  `resolveForWrite` (ändern, auch `cwd` von Befehlen), `toRel` (Anzeige `name/pfad`), jeweils mit `orte(ctx)`. Menüs, Vorschau, Editor,
  Sicherungen, Zurücksetzen und `FILE_READ` benutzen denselben `OrdnerSatz` (`satzFuer(sessionId, cwd)`). `ordnerSperre`: Laufwerke,
  Systemordner, Benutzerordner, Forges Datenordner. Sandkasten: weitere Ordner nur lesen. Ein Shell-Befehl kann technisch überall hin –
  dafür gelten die Befehls-Regeln und Freigaben wie bisher.
- **Frage statt Fehler:** `core/tools/ordner-frage.ts` (vor Freigabe und Sicherung) stellt über den Weg von `ask_user` eine Frage mit
  `AskQuestion.folder = { name, path }`; Antworten 0 = nur lesen, 1 = auch ändern, sonst Nein. Nach dem Ja `RunOptions.addFolder`, derselbe
  Aufruf läuft weiter. Ein Nein gilt für den Lauf, gleichzeitige Aufrufe teilen sich die Frage.
- **Prompt:** `PromptFacts.folders` (`ordnerStand`: Name, Pfad, Recht je Zeile). Neuer Chat: Block im festen Anfang (nur bei mehreren
  Ordnern). Laufender Chat: `[Harness] Neu: der Ordner … gehört jetzt dazu` an der nächsten Tool-Ausgabe bzw. Nachricht, `promptState.folders`.
- **IPC:** `PROJECTS_INFO`, `PROJECT_SAVE`, `FOLDERS_GET/SET/CHECK/RECENT/PICK`, `FOLDER_REVEAL`, `FOLDERS_CHANGED`, `TREE_LIST/SEARCH/WATCH`,
  `TREE_CHANGED`, `FILE_VIEW` (Typen: `core/ordner-types.ts`). Fernzugriff: `PROJECTS_INFO`, `FOLDERS_GET`, `FOLDERS_CHANGED`,
  `FOLDERS_RECENT`, `FOLDERS_SET` (Recht ändern, herausnehmen, dazunehmen nur aus `FOLDERS_RECENT`: `checkRemoteOrdner`), `TREE_LIST` (nur Chat oder bekanntes
  Projekt). Neuer Chat, Hintergrund-Auftrag und Vorwärmen vom Handy nehmen nur bekannte Ordner (`nurBekannteVomHandy`): Neue wählt man am PC.
- **Nur lesen und Befehle** (`core/tools/nur-lesen.ts`, `befehl-teile.ts`): Schreibt ein Befehl erkennbar in einen Nur-lesen-Ordner, läuft er nicht; nennt er ihn und zeigt
  der Teil nicht sicher nur etwas an, fragt Forge in jedem Modus. Ausgepackt werden `bash -c`, `cmd /c`, `powershell -Command`, `eval`, Klammern und `$( … )`; Platzhalter und
  übergeordnete Ordner zählen. Unter Windows wird der Befehl als cmd und als PowerShell gelesen; sind sich beide uneins: fragen.
  Als reine Anzeige gelten (Welle 77) auch `git -C <Ordner> …`, `sed -n 'N,Mp'`, `jq`, `sort` ohne Ausgabedatei, `du`, `Get-Item`, `Test-Path`, `Get-FileHash` u. a.
- **Befehle, die außerhalb des Projekts löschen oder überschreiben** (Welle 88, `core/tools/befehl-aussen.ts`, `ordner-frage.ts`): Vor jedem
  `run_command`, `run_background` und `verify` mit eigenem Befehl zerlegt `befehlAussen` den Text mit demselben Zerleger (sh; unter Windows als
  cmd und als PowerShell, es zählt, was eine der Lesarten findet). Löscht (`rm`, `del`, `rd`, `Remove-Item` …), verschiebt (`mv`, `move`,
  `Move-Item`, `ren`), überschreibt (Ziel von `cp`/`copy`/`xcopy`/`robocopy`/`rsync`, `tee`, `Set-Content`, `Out-File`, `sed -i`, `truncate`)
  oder leitet der Befehl um (`>`, `>>`) auf ein Ziel außerhalb aller Projektordner, fragt Forge **in jedem Modus, auch in `auto`** – vor der
  Freigabe-Frage, über den Weg der Ordner-Frage (PC, App, niemand da: wie dort). Die Karte (`befehlFrageKarte`) zeigt immer den Befehl und das
  echte Ziel, nie „in den Ordner schauen“. Dasselbe gilt für rohe Zugriffe auf ein Laufwerk (`mkfs*`, `fdisk`, `parted`, `wipefs`,
  `diskpart`, `format X:`, `Format-Volume`, `Clear-Disk`, `dd of=/dev/…`, Umleitung auf ein Gerät)
  („Dieser Befehl … Darf er laufen?“, Ja/Nein); ein Ja gilt im Auftrag für diese Stelle, es kommt kein Ordner dazu. Mehrere Ziele: ein
  Nein genügt. **Frei bleiben:** alle Projektordner, die Temp-Ordner (`os.tmpdir()`, `TMPDIR`/`TEMP`/`TMP`, `/tmp`, `/var/tmp`, `/dev/shm`,
  `%SystemRoot%\Temp`; `OrdnerSatz.temp` ersetzt sie), Forges eigener Bereich (Kopien), `/dev/null`, `nul`. **Keine Frage** bei Pfaden, die
  sich nicht auflösen lassen (`$X`, `%X%`, `$( … )`, nach `cd $X`) – außer der Text nennt wörtlich Wurzel oder Heimordner (`/`, `C:\`, `~`,
  `$HOME`, `%USERPROFILE%`, `$env:USERPROFILE`). Anlegen (`mkdir`, `touch`, `New-Item`), Rechte (`chmod`) und Lesen fragen nicht. **Verknüpfungen:**
  Zeigt ein Eintrag im Projekt über Symlink oder Junction nach außen, zählt beim Löschen/Verschieben durch ihn hindurch (`link/`, `link/*`,
  `link/x`) und beim Schreiben das Ziel; die Verknüpfung selbst entfernen (`rm link`, `rd link`) fragt nicht. Ausgepackt werden `bash -c`,
  `cmd /c`, `powershell -Command`, `eval`, Klammern, `sudo`/`env`/`timeout`, `if exist … `, `find … -delete`, `… | xargs rm`, `dir X | Remove-Item`.
  Was ein Skript oder Programm von sich aus tut (`npm run …`, `python …`, `git clean`), ist von außen nicht zu sehen. Kein Modellaufruf, keine
  Wortsuche am Text des Benutzers; Systemprompt und Werkzeugbeschreibungen unverändert. Ohne `RunOptions.folders` (reine Kern-Tests) gibt es
  die Prüfung nicht. Tests: `test/w88-aussen-befehle.test.ts` (je Shell 20 von 20 fragen, 0 von 40 nicht), `test/w88-aussen-lauf.test.ts`,
  `test/w88-gegenprobe-aussen.test.ts` (je Shell über 100 übliche Befehle, 0 Fragen).
  **Zweite Gegenprobe:** Ein Befehl mit vielen Zielen fragt nicht mehr je Ziel: Nach einem Nein oder ohne Antwort wird nach keinem weiteren
  Ziel gefragt; ein Ja auf `befehlFrageKarte` gilt für alle Stellen, die genau dieser Befehl nennt (vorher: eine Frage je Ziel). Geschweifte
  Klammern (`{a,b}`) löst ein Befehl höchstens 64-mal einzeln auf, darüber zählt der feste Anfang des Pfads (vorher: Stillstand bei vielen
  Klammern). Zusätzlich erkannt: `bash <<EOF … EOF`, `cd` ohne Ziel (sh: Heimordner), `rm {../a,../b}`, `sed --in-place`; unter Windows
  `rd/s/q x`, `del/q x`, `@del x`, `if /i …`/`if defined …`/`if 1 equ 1 …`/`for … do` vor dem Befehl, `format E:/q`, `\\.\C:\…`,
  Freigaben wie `\\rechner\c$\…`, `${env:USERPROFILE}`, und `del link` (leert den Ordner hinter der Verknüpfung; `rd link` bleibt frei).
  Keine Frage mehr bei `… | xargs grep rm` (es zählt das Programm, das xargs startet), `fdisk -l`, `parted -l`, `diskutil list`,
  `diskpart /?`, `sed -i '' …` (macOS), `perl -Ilib …`/`perl -MFile::… …`. Schritt 11: `findstr /d:C:/x` fragt weiter.
  Test: `test/w88-gegenprobe-luecken.test.ts` (dazu 178 sh- und 225 Windows-Befehle aus dem Alltag, 0 Fragen).
- **Daten nie stumm verlieren** (Welle 77, `main/sichere-datei.ts`, `main/projekt-liste.ts`): `settings.json`, `projects.json`, `projekt-ordner.json` und
  `entwuerfe.json` kommen beschädigt als `<Name>.kaputt-<Zeit>.json` zur Seite, mit einem Hinweis im Fenster (`folders:notice`). Gerade gesperrt: bis 2 s
  warten; bis die Datei einmal gelesen ist, wird sie nie geschrieben. Ein falscher Wert in den Einstellungen kostet nur diesen Wert. Chats, deren
  Datei nicht lesbar ist, nennt Forge einmal je Start.
- **Zuletzt offener Chat** (`main/gemerkt.ts`, `window:gemerkt`): eine Sekunde nach dem Wechsel auf der Platte; nach einem Absturz mitten im Auftrag
  beginnt Forge in dem Chat mit „Weitermachen“.
- **Wer ruft:** `captureHandlers` (`main/bus.ts`) weist jeden Aufruf ab, der nicht aus dem Forge-Fenster kommt (Vorschau-Seite, unsichtbare Fenster, Rahmen).
- **Oberfläche:** `state/ordner.ts` (`useBereich`, `dazu`, `setzeRecht`, `hauptordner`, `raus`, `projektFenster`), `components/ordner/*`,
  `components/panel/{Dateibaum,Datei}.tsx`. Beobachtet wird mit `fs.watch`, nur Sichtbares und nur bei sichtbarem Fenster (`lib/baumwacht.ts`).

## Welle 74 – Das Handy findet seinen PC selbst
- **Feste Kennung:** `settings.remote.pcId` (32 Hex-Zeichen, einmal zufällig erzeugt, bleibt bei neuem Token; im gemeinsamen Datenordner für Windows und Linux dieselbe).
  Sie steht als `i=` im Kopplungs-Link und in der Ansage. Die App hält nicht mehr eine Adresse für „den PC“, sondern Token + Kennung + bis zu 8 Wege (`PairInfo.wege`).
- **Ansage** (`main/finden.ts`): mDNS/DNS-SD `_forge._tcp`, TXT `v`, `id`, `n` (Name), nur bei lauschendem Fernzugriff, nur private IPv4, je Anschluss dessen Adresse; beim
  Start, nach dem Aufwachen und bei geänderter Adresse (geprüft im 20-s-Lebenszeichen des Servers, kein eigener Zeitgeber), Abmeldung mit Laufzeit 0. Port 5353 wird geteilt;
  geht er nicht, steht der Grund in `RemoteStatus.finden` und alles andere läuft weiter.
- **Anmeldung** (`core/remote-sicher.ts`): `hi{a}` → `challenge{pcId,b,proof}` → `auth{proof,device,deviceId}` → `hello{…,wege}`; `proof` = HMAC-SHA256(Token, Rolle, Kennung, a, b).
  Danach AES-256-GCM je Richtung (HKDF aus Token, a, b; Zähler als Nonce): wer sich dazwischenschaltet, kann weder lesen noch ändern noch wiederholen. Fehlversuche wie
  bisher (5, dann 10 Minuten Sperre). Nach dem eigenen `auth` nimmt die App im Klartext nur noch `denied` an; alles andere, auch vor `hello`, beendet die Leitung. Die bekannte
  `pcId` ändert sich nie. Kann sich ein PC nicht ausweisen, der nur über eine Ansage gefunden wurde (`nicht_ausgewiesen`), gilt das nicht als „abgelehnt“: es wird weiter gesucht. Protokoll 1 (Token in der ersten Nachricht) nimmt der PC von alten Apps weiter an; die App sendet es nur an die QR-Adresse eines PCs, der sich
  noch nie sicher ausgewiesen hat, und nur im WLAN oder VPN.
- **Vor der Anmeldung** (`main/remote.ts`): fremde Felder zählen nur als Text, höchstens 8 KB je Verbindung, 4 Verbindungen je Adresse, 20 insgesamt, 5 s Frist, dann `terminate`.
  Webseiten kommen nicht hinein (Kopf `Origin` nur leer oder `http(s)://localhost`, sonst 403). `apply()`/`stop()` laufen nacheinander und lesen die Einstellungen nach jedem Warten neu;
  Ausschalten trennt sofort alles, auch halbe Anfragen, danach gilt keine Anmeldung mehr.
- **Nur private Ziele** (`zielErlaubt`/`zielMerkbar` in `core/remote-sicher.ts`): IPv4 aus dem Heimnetz/VPN immer, Namen nur `*.fritz.box` und `*.local` und nur im WLAN oder VPN.
  Gilt für Links, Funde, gelernte und gemerkte Wege.
- **Wege** (`hello.wege`, Ereignis `remote:wege`): Adressen, Port, Namen (`name.fritz.box`, `name.local`), nur über die verschlüsselte Verbindung. `verbinden.ts` `waehle()`:
  letzter guter Weg 400 ms voraus, dann alle anderen im Abstand von 120 ms und jeder Fund mit passender Kennung; es meldet sich immer nur einer gleichzeitig an, der erste gewinnt.
  Anlässe: Start, Vordergrund, Netzwechsel, Fund, „Jetzt suchen“; sonst Pausen von 2 s bis 1 min. Im Hintergrund ohne laufenden Auftrag wird nicht gesucht;
  mit Auftrag höchstens 10 Minuten ohne Verbindung, dann enden Suche und Hintergrunddienst. App vorn und verbunden: nach 25 s Stille ein `remote:ping`, ohne Antwort in 4 s wird neu
  verbunden. Nach einer Lücke meldet die App nach, was sie verpasst hat (`verpasst()`: Auftrag beendet, Freigabe, Frage), je Kennung einmal.
- **Gleiche Nachricht nie doppelt:** `run:start` trägt aus der App `sendeId`; der PC merkt sie 10 Minuten (`main/sende-merker.ts`) und antwortet bei Wiederholung mit demselben Lauf und
  `wiederholt: true`. „Neu senden“ benutzt dieselbe Kennung. `send()` liefert `false`, wenn kein Chat geladen ist (Text bleibt stehen); `state.wunschChat` = angetippter Chat, der lädt,
  sobald der PC da ist.
- **Koppeln per Antippen:** `koppeln{c}` → `koppeln{pcId,k,n}` → `koppeln2{k,n}` → `gekoppelt{iv,daten}` oder `nein{grund}`. ECDH P-256, Festlegung zuerst, sechsstellige Zahl aus dem
  ganzen Ablauf. Eine Anfrage gleichzeitig, 3 je Minute und Adresse, 15 insgesamt, 2 Minuten gültig, nach jedem Dialog 5 s Ruhe, nach „Ablehnen“
  1 Minute Pause für diese Adresse, nie vom PC selbst (Loopback, eigene Adressen), nie automatisch. „Erlauben“ ist 1,5 s nach dem Erscheinen gesperrt. Das Handy übernimmt den Token erst
  nach `koppelnStimmt(true)`. Viele Versuche einer Adresse stehen in `RemoteStatus.vieleVersuche`. IPC `REMOTE_PAIR_STATE/ASK/REPLY`,
  nur lokale Fenster.
- **Zustand der App** (`state.verbindung`, `mobile/src/state/verbindung.ts`): `art` = `verbunden | sucht | nicht_erreichbar | abgelehnt | nie_gekoppelt`, `pc`, `zuletzt`, `weg`, `versucht`,
  `gefunden`, `koppeln` (`code`, `erlaubt`, `stimmt`), `fehler`, `hinweis` (`firewall | ausweis`); Funktionen `jetztSuchen`, `koppelnMit`, `koppelnStimmt`, `koppelnAbbrechen`, `scannen`, `trennen`, `verbindungsText`. Verbindungsverlust löscht nie die Kopplung und
  wechselt nie den Bildschirm. `lib/chatliste.ts`: höchstens 50 Chats (Titel, Ordner, Zustand), `state.sessionsGemerkt` = noch nicht vom PC bestätigt.
- **App-Updates** hängen an nichts davon: Prüfen, Laden und Installieren gehen in jedem Zustand, auch auf dem Koppel-Bildschirm.
- **Android:** `allowBackup="false"` und `res/xml/keine_sicherung.xml`: Kopplung und Update-Zugang gehen nicht in die Android-Sicherung. `ForgeKeepAliveService.onTimeout` beendet den Dienst
  nach der 6-Stunden-Grenze von Android 15 selbst.

## Welle 74 – Eingabefeld
- **Tasten:** Enter sendet bzw. speist ein (oder beantwortet die offene Frage), Umschalt+Enter neue Zeile, **Strg+Enter = im Hintergrund starten**, während eines
  Auftrags Alt+Enter = einreihen, Umschalt+Strg+Enter = jetzt senden, Strg+U = Dateien. Strg+F sucht im offenen Chat (`eingabe/ChatSuche.tsx`), Strg+Umschalt+F in allen Chats.
- **Textfeld** (`eingabe/Textfeld.tsx`, Regeln `lib/feldhoehe.ts`): Höhe wird an einer unsichtbaren Kopie des Textes gemessen, der Verlauf springt dabei nie. Stichwörter
  sind Bereiche der CSS Custom Highlight API (`lib/stichwort-marken.ts`), gesucht wird in einer Tipp-Pause. Der Entwurf geht erst nach 300 ms in den Store.
- **Karten** (`eingabe/Karte.tsx`, `Karten.tsx`): eine Form für Rückfrage (`AskCard`), Freigabe, Vorrang vor dem Prüfer, Fortsetzen, Schleife, Plan, Hooks. Eine eigene
  Antwort schreibt man ins Eingabefeld: Karten melden sich mit `meldeAntwortZiel` (`state/anfragen.ts`) an. Freigabe + eigener Text = ablehnen und den Text einspeisen.
- **Messwerte:** `RunTelemetry` trägt zusätzlich `outTokens`, `firstTokenMs`, `cachedTokens`, `newTokens`, `rereadTokens` (Summen über alle Anfragen); `ContextStats.parts` =
  Systemanweisung, Werkzeuge, gelesene Dateien, Gespräch (zusammen = `usedTokens`). Nach jeder Modellrunde kommt ein Ereignis `telemetry` mit dem Zwischenstand (samt
  `requests`, für die Balken im Reiter „Analyse“), am Ende die vollen Werte mit `done`. Gerechnet wird in `core/lauf-zahlen.ts`; fehlt ein Wert, zeigt die Oberfläche einen Strich.
- **Einstellung** `ui.tempoZeigen` (Standard an): Token pro Sekunde in der Statuszeile.
- **Rechtsklick auf Text** (`eingabe/Textmenue.tsx`): in Feldern Ausschneiden/Kopieren/Einfügen/Alles auswählen, im Textfeld der Nachricht „Als Vorlage speichern …“; im
  Verlauf Kopieren und Zitieren.

## Welle 74 – Anstoß und Wiederholung
- Antwortet das Modell ohne „## Fertig“, stößt Forge es unsichtbar an (`HARNESS_NUDGE`, höchstens `NUDGE_MAX`). Kommt nach einem Werkzeug darauf im Kern dieselbe Antwort
  (`core/wiederholung.ts`), endet der Lauf mit ihr. Eine Antwort, die nichts Neues sagt, ist nie zu sehen: `hidden: 'wieder'`, Text im `titleTag` (geht unverändert ans Modell), der
  Strom hält sie zurück (`Nachsprechen`). Ein „Nein“ auf die Ordner-Frage zählt wie jede abgelehnte Frage (`userRefused`).
- **Löschen bei laufendem Auftrag:** `session:trash` antwortet `CHAT_LAEUFT`; das Fenster fragt „Stoppen und löschen“ (`stoppeUndLoesche`). Start mit dem zuletzt offenen Chat (`startChat`). Welle 79: `session:trash` und `session:restore` darf auch die App (`ALLOWED_CALLS`), dort mit derselben Frist; ein älterer PC ohne diese Kanäle löscht wie bisher sofort.

## Welle 74 – Leicht (Ablage, Start, Installation)
- **Chat-Ablage** (`main/chat-ablage.ts`, `main/sessions.ts`): `<id>.json` ist die vollständige Fassung. Jede Änderung (Nachricht, Titel,
  Lesebestätigung, Lauf-Werte …) hängt sofort EINE Zeile an `<id>.jsonl` an; erste Zeile `{forge:'chat-zeilen',v:1,n,u,k}` = Stand der `.json`
  (Zahl der Nachrichten, `updatedAt`) und zufällige Kennung dieser Zeilen-Datei, danach je Zeile `{t?,d?,m?,f?,x?,r?,y?}` (kürzen, ersetzen, anhängen, Felder/Läufe setzen/entfernen).
  Abgerissene letzte Zeile = wird übergangen. Zusammengefasst wird 20 s nach der letzten Änderung (nie während eines Auftrags in diesem Chat),
  vor Datensicherung/Kopieren und beim Beenden; danach gibt es nur noch die `.json` – ältere Versionen (Versionswahl) lesen alles.
  Beim Zusammenfassen schreibt die `.json` die Kennung mit (`zeilenDrin`): Bleibt `<id>.jsonl` liegen (Windows: gerade offen; Stromausfall
  davor), gelten ihre Zeilen als enthalten. Bis sie weg oder geleert ist (`zeilenWeg`), wird nie angehängt, nur die ganze `.json` geschrieben.
  Wer Chat-Dateien selbst liest, nimmt `leseChat(path)` oder ruft vorher `flushSessions()`.
- **Merkzettel der Liste** (`main/chat-index.ts`, `<Datenordner>/chat-liste.json`): je Chat der fertige Listeneintrag + Bild-Verweise, gültig,
  solange Größe/Zeit der Dateien stimmen. Entbehrlich, nicht in Datensicherung/gemeinsamem Ordner. Neues Feld im Listeneintrag: nur in
  `zusammenfassung()` ergänzen, der Merkzettel erneuert sich von selbst.
- **Keine Dauerlast:** `serverManager.peek()` (Leiste, Infobereich) fragt nur „antwortet er noch?“; tasklist/netstat laufen erst bei einer Änderung.
  Der genaue Stand (`status()`) gilt vor Starten/Stoppen und im geöffneten Server-Fenster. Verstecktes Fenster: keine Abfragen. Neue Zeitgeber im
  Hauptprozess nur mit Anlass (etwas ist offen) und mit eigenem Ende.
- **Start:** `out/main/index.js` = `main/start.ts` (Weiche, Zwischenspeicher für übersetzten Code), `out/main/haupt.js` = `main/index.ts`. Was das erste
  bedienbare Fenster nicht braucht, gehört in `afterStart()`. undici, ws und zod sind eingebunden (kein `node_modules` im Paket), `import('zod')` holt
  alle Sprachen mit – immer statisch importieren. Beim Start geht keine Anfrage ins Netz (`test/w74-leicht-start-e2e.test.ts`).
- **App-ID** `app.forge.desktop` (`electron-builder.yml`, `open-with.ts` `WIN_MENU_VERB`, `installer.nsh`; Android bleibt `de.forge.remote`). Installationen und Menüeinträge älterer Fassungen werden am Inhalt
  erkannt und übernommen bzw. entfernt, nie am Namen.
- **Windows, zwei Dateien im Release `forge-windows`:** `Forge-Setup.exe` (NSIS, je Benutzer nach `%LOCALAPPDATA%\Programs\forge`, normaler Weg) und
  `Forge.exe` (einzelne Datei, entpackt sich bei jedem Start). `manifest.json`: `file` bleibt für immer `Forge.exe` (Versionen vor Welle 74 kennen nur
  sie), `installer {file,size,sha256}` ist das Setup. Fehlt `installer`, bietet niemand das Setup an.
- **Updater:** fest installiert → Setup laden, prüfen, `windowsSetupScript()` wartet auf das Ende von Forge, installiert still und startet neu; bei
  Misserfolg startet die bisherige Fassung mit Meldung (`update-fehler.txt`). Einzelne Datei → Austausch wie bisher; `UPDATE_UMZUG` installiert sie fest
  (einmal von selbst angeboten, sonst Einstellungen → System). Versionswahl aus der Installation heraus: Version mit Setup → deren Setup; ältere →
  einzelne Datei unter `<Daten>/fruehere-version`, die startet, solange sie festgehalten ist.
- **Weiche beim Start** (`main/installation.ts`): einzelne Datei + gleich neue oder neuere Installation (`installiert.json`) → Installation starten, außer
  sie blieb zweimal ohne Fenster. `FORGE_WEICHE=1` verhindert Kreise.

## Welle 74 – Hintergrund und Analyse
- **Ein Auftrag, zwei Spuren** (`main/hintergrund-spur.ts`): Jeder Auftrag läuft durch `RunOptions.llmGate` = `Weiche.gate`. Vorne hält `pump()` den GPU-Slot, hinten holt ihn die
  Weiche je Modellaufruf (`Hintergrund`, Vorrang 25), am Stück in der Pause des Chats (`chatIdle`), ein Auftrag nach dem anderen. „In den Hintergrund“ (`runToBackground`) und
  „Zurückholen“ (`runToFront`) stellen nur die Weiche um: kein Neustart, gleicher Verlauf, gleicher Prompt-Anfang. Der laufende Aufruf nimmt den Slot mit; wird er verdrängt, wiederholt
  ihn die Weiche in der nächsten Pause (Ereignis `round_restart`: gezeigten Text verwerfen). Weiterschreiben im Chat des Auftrags holt ihn zurück. Ein zweiter Auftrag desselben Chats
  wartet, bis der erste fertig ist (`chatBelegt`). Wartet der Auftrag auf den Benutzer, gibt er die Reihe frei.
- **Direkt starten** (`BG_TASK_START`): eigener Chat im selben Projekt mit dem eingefrorenen Prompt-Anfang des Ausgangs-Chats, in git-Projekten in einer Kopie (Sandkasten). Beginnt
  höchstens `BG_START_MS` nach dem Absenden, wenn nicht weitergetippt wird. `RunSummary.background` = läuft bzw. lief hinten.
- **Einzelner Befehl** (`core/step-background.ts`, `BG_TASK_STEP`): `runShell` gibt seinen Prozess an die Prozessliste des Chats ab, der Schritt endet mit `STEP_MOVED`
  (`extra.background` = `bg1`). Das Ergebnis kommt als `[Harness] Im Hintergrund fertig: …` hinten an den Verlauf, im laufenden Auftrag vor der nächsten Runde, sonst als Ereignis `note`.
  Eine verschobene volle Prüfung zählt wie jede andere; vor dem Abschluss wartet der Auftrag auf sie. Die letzte automatische Prüfung lässt sich nicht einzeln verschieben.
- **Prozesse je Chat** (`main/prozesse.ts`, `BackgroundRegistry`): Entwicklungsserver (lokale Adresse in der Ausgabe) und Verschobenes überleben das Auftragsende, der nächste Auftrag
  erfährt davon im Laufkontext. Beendet werden sie mit Stoppen, `stop_process`, dem Löschen des Chats und dem Beenden von Forge.
- **Liste** (`main/bg-tasks.ts`, `hintergrund.json`, höchstens 30): geschrieben nur bei Beginn, Ende und Ausblenden. Nach einem Neustart steht Laufendes als unterbrochen da.
  Kanäle `BG_TASK_LIST/STOP/DISMISS/MOVE/FRONT/OUTPUT`, Ereignisse `BG_TASKS_CHANGED`, `BG_TASK_OUTPUT_ADDED` (nur für aufgeklappte Einträge, gebündelt); auch für die App.
- **Analyse** (`core/analyse.ts`, `panel/Analyse.tsx`): je Runde aus dem Cache, neu, erneut gelesen und der Grund in Worten (`grundInWorten`); Zeiten, Kontext, Token. Auswahl der Aufträge
  in `state/zahlen.ts` (auch für die Statuszeile), `openAnalyse(runId?)` öffnet einen bestimmten. Weitergeben als Text, CSV, JSON.
- **Nutzung:** ab 500 Einträgen hängt jede Antwort nur eine Zeile an `usage-neu.jsonl` an; beim Start wandert sie in `usage.json`.

## Welle 74 – Einstellungen und Gedächtnis
- **Einstellungen** sind eine Seite in der Mitte (`einstellungen/Einstellungen.tsx`, `settingsOpen`), kein Dialog. Was es gibt, steht in EINER Liste (`einstellungen/felder.ts`: Seite, Abschnitt,
  Name, kurzer Hilfetext, `mehr`, Suchwörter); Seiten, Suche, Befehls-Palette, Zurücksetzen und der Test „keine Einstellung verschwindet“ lesen sie. Neue Einstellung = ein Eintrag dort.
  Mehrteiliges sind Blöcke (`einstellungen/Bloecke.tsx`). `openSettings(true, ziel)` nimmt eine Seite, einen alten Abschnittsnamen (`ZIELE`) oder `feld:<Schlüssel>`.
- **Speichern** (`state/einstellungen.ts`): `setzeWerte({ 'agent.backups': false })` wirkt sofort und schreibt danach der Reihe nach (`speichernInReihe`), jedes Mal auf dem frischen Stand
  des Hauptprozesses. `zuruecksetzen(keys, text)` mit „Rückgängig“. Eigene Listen, Zugänge und die Kopplung setzt „Diese Seite zurücksetzen“ nie zurück.
- **Neue Felder:** `ui.vorschauAuto` (gebaute Webseiten von selbst in der Vorschau öffnen, Standard an), `server.loadOnStart` (Modell beim Start laden, Standard aus, `main/modell-start.ts`;
  nie neben einem anderen Modell-Server). Umzugsliste: `docs/design/einstellungen-umzug.md`.
- **Gedächtnis** (`gedaechtnis/*`, `memoryOpen`, `openMemory(id?)`) ersetzt den 3D-Graphen; `three` und `@react-three/*` sind entfernt. Gliederung rein in `gedaechtnis/daten.ts`, gezeichnet wird nur
  der sichtbare Teil (`gedaechtnis/Liste.tsx`). `Karte` steht auch unter der Zeile „Gemerkt“ im Chat. Die Lernlogik ist unverändert.
- **Additiv im Vertrag:** `MemoryPoint.sessionId` (Chat, in dem der Punkt entstand; `MemoryStore.noteOrigin`), `MEMORY_DELETE` und `MEMORY_RESTORE` nehmen auch Listen, `RULES_PROJECT_GET/SET`
  (FORGE.md eines Projekts, nur bekannte Ordner, `expectCurrent` verhindert Überschreiben), `SkillInfo.tokens` (nur Anzeige).
- **Hinweise auf diesen Seiten** (`SeitenHinweis` in `ui/Toast.tsx`) stehen unten, die Seite endet darüber: Verdeckt wird nichts, und nichts verschiebt sich. Dafür gibt der Leerraum am Seitenende so viel ab, wie
  der Hinweis hoch ist (`--hinweis`); braucht ein langer Fehler mehr, bleibt die Seite danach um den Rest länger. Im DOM steht der Hinweis vor der Seite, Tab-Reihenfolge und Vorleser bleiben wie bisher.
- **Zurück zum Chat:** Kreuz rechts oben auf beiden Seiten (`.seite-zu`, Hilfetext `ZURUECK` in `state/layout.ts`), Esc oder noch ein Klick auf den Eintrag links.
- **Schalter** (`ui/Switch.tsx`): Auf „Aus“ hat der kleine Knopf `--knopf-aus`; gesperrt ist er dunkel wie zuvor und der ganze Schalter blass.
- **Forge-Doktor** (`DoctorDialog.tsx`): nach dem Prüfen oben „Das braucht dich“ mit allen Problemen, dann allen Hinweisen (`offenePunkte`), darunter der Rest nach Gruppen. Jeder Punkt steht einmal da. Texte in
  `main/doctor.ts` („siehe oben“) richten sich nach dieser Reihenfolge. Beim zweiten Prüfen bleibt alles stehen, bis das Ergebnis da ist. Tests zu diesen Punkten: `test/w83-seiten.test.tsx`.
- **Rückfragen** stellt `await fragen({ titel, text, ja })` (`ui/Frage.tsx`) statt `window.confirm`.

  Verlauf Kopieren und Zitieren (siehe „Zitieren“).

## Welle 74 – Titel
Regeln rein in `src/core/title.ts` (Stand, Anlässe, Übernehmen), `title-regeln.ts` (eigene Worte, Güte), `title-woerter.ts` (Wortlisten), `title-tag.ts` (Tag, Nachfrage); Hauptprozess `src/main/titel.ts`.
- **Vier Anläufe:** (1) beim Senden aus den eigenen Worten, `titleSource: 'words'` = vorläufig, nur wenn die Regeln sicher sind, sonst bleibt der Platzhalter (zu lesen als „Neuer Chat“, gespeichert
  `Neue Unterhaltung`, `isDefaultTitle`/`titelAnzeige`); (2) `<titel>…</titel>` in irgendeiner Antwort des Laufs, `titleSource: 'model'`; (3) fehlt er oder taugt er nichts, gleich nach dem gemeldeten
  Laufende die versteckte Nachfrage; (4) passt der Titel klar nicht mehr, einmal schärfen. Höchstens `TITEL_WECHSEL_MAX` (3) automatische Wechsel und `TITEL_FRAGEN_MAX` (3) vergebliche Nachfragen je Chat
  (`Session.titleState`). `titleManual` wird nie angefasst. Alte Chats ohne `titleSource`: besteht der Titel nur aus Wörtern der ersten Nachrichten, gilt er als vorläufig, sonst als eigener Name.
- **Güte** (`titelBrauchbar`): 2–6 Wörter, höchstens 42 Zeichen, kein „…“, nichts Allgemeines („Hilfe beim Projekt“), nicht der Satz des Benutzers, nicht der Platzhalter aus der Regel („Ding und Tätigkeit …“). Gilt für jede Quelle; ohne Titel-Tag zählt ein ganzer Satz
  mit gebeugtem Tuwort nicht (`istAntwortSatz`). Titel aus den eigenen
  Worten lassen lieber „Neuer Chat“ stehen, als ein Ding halb zu nennen („passwort dingsbums“), eine Verneinung, ein Maß oder das, was das Tuwort trifft, zu verlieren.
- **Nachfrage** (`ForgeAgent.titleExchange`, `RunOptions.titleAsk`): eine `[Harness] Gib diesem Chat einen Titel …`-Nachricht und die kurze Antwort, beide `ChatMessage.hidden: 'title'`, für immer im Verlauf, die Antwort
  steht im `titleTag` (content leer). Ohne Nachdenken, höchstens `TITEL_ANTWORT_TOKENS`. Nur, wenn der Platz genau diesen Verlauf hält (`onlyAppends`); vor dem Lernen; nicht beim Plaudern, nach Stopp, in
  Fix-Läufen. Eine neue Nachricht wartet diese Sekunde; im Hintergrund fällt die Nachfrage aus, wenn der Hauptchat rechnet. Ruft das Modell stattdessen ein Werkzeug auf, bleibt nichts im Verlauf.
  Hängt der Server, endet sie nach `TITEL_FRIST_MS` (20 s); wartet schon ein neuer Auftrag, nach `TITEL_WEICHEN_MS` (3 s, `stopLearning`/`yieldLearning`), auch bei „Titel neu finden“. Fehler und Frist
  (`failed`) zählen als Versuch, verbrauchen aber das Schärfen nicht; Stopp und „nicht gefragt“ zählen nicht.
- **Schärfen** (`titelAnlass` = `'thema'`), genau einmal je Chat: erste geänderte Datei nach lauter Fragen (erst nach einer neuen eigenen Nachricht; Arbeit im selben Auftrag meint der Titel schon), oder kein Wort des Titels in den letzten drei eigenen Nachrichten samt Antworten und Dateinamen.
  Abzweige heißen „<Titel> (Abzweig)“, bis diese Regel greift.
- **Verlauf wird kürzer** (`titelNachKuerzen`: Zurückspulen, Bearbeiten, Zusammenfassen): `titleState.at` geht höchstens bis zum neuen Ende. Bleibt nichts übrig, heißt der Chat wieder „Neuer Chat“ und die nächste
  Nachricht benennt ihn; ein eigener Name bleibt.
- **Tag** (`TitleTagStream`, ein Filter für Anzeige und Speicher): ganz vorn `<titel>` und `<title>`, auch ohne Ende (bis Zeilenende); später nur `<titel>` am Zeilenanfang oder hinter einem fertigen Satz; im
  Denktext nur geschlossen und allein in seiner Zeile (dort zitiert das Modell auch die Regel). Nie in Code, eingerückt, nach „…:“ oder neben anderen Tags: Zeilen aus Webseiten und XML gehören zur Antwort.
  Mehrere Tags: der erste brauchbare Titel zählt. Nebenaufgaben mit demselben Systemprompt (Zusammenfassung, Kritiker, Lernen) schneiden es ebenfalls heraus (`ohneTitelTag`).
- **Titelwechsel melden:** ein Ereignis `session:title` (`TitleChanged`: sessionId, from, to, by `'forge' | 'user'`) an alle Fenster und die App; Liste, Kopf, Hintergrund-Liste und spätere Mitteilungen folgen sofort.
- **„Titel neu finden“** (`session:retitle`, auch für die App): fragt sofort, wenn der Server frei ist und den Chat noch im Speicher hat (oder seine Sicherung laden kann), sonst nach der nächsten Antwort in diesem Chat
  (`titleState.want`). Antwort `neu | gleich | spaeter | leer`. Gilt auch für selbst benannte Chats, denn der Benutzer verlangt es ausdrücklich.

## Welle 74 – Zitieren (PC und Handy)
Gestaltung: `docs/design/DESIGN.md` „Zitieren“. Eine markierte Stelle geht mit der eigenen Nachricht ans Modell.
- **Vertrag (`src/core/zitat.ts`, PC und Handy gemeinsam, ohne Node/DOM):** `ChatMessage.zitate = { laenge, liste: Zitat[] }` bei `role 'user'`. Der Text der Zitate steht
  zugleich vorn in `content` („Aus deiner Antwort:\n> …\n\nDazu: Notiz“, danach Leerzeile und eigener Text); `laenge` = Zeichen bis dahin. `content` wird einmal beim
  Senden geschrieben und nie mehr geändert (Cache-Wächter: `test/w74-zitat-lauf.test.ts`). Export, Suche und ältere Versionen lesen einfach den Text. Passen Text und
  Daten nicht zusammen (`zitateGueltig`), wird der ganze Text gezeigt. Lange Zitate bekommt das Modell auf 2.000 Zeichen gekürzt (Anfang und Ende), die Anzeige behält bis
  zu 20.000. Höchstens 20 Zitate je Nachricht.
- **Weg:** `run:start` und `run:steer` nehmen `zitate` (`src/main/zitate.ts` prüft; Unbrauchbares fällt weg, die Nachricht geht trotzdem raus). Bilder der Zitate zählen zu den
  acht Dateien je Nachricht, stehen zuerst in `images` und gehen direkt hinter ihrem Zitat ans Modell. Ereignis `steer` und `RewindResult` (`session:rewind`,
  `run:edit-message`) tragen `zitate`, damit wartende und zurückgeholte Nachrichten ihre Karten behalten. Stichwörter, Titel, Gedächtnis und die Erkennung von Gruß und
  Zwischenfrage sehen nur Notizen und eigenen Text (`eigeneWorte`, leer = nur zitiert), nie das Zitierte; `auftragOhneZitat` (ersatzweise der Anfang des Zitats) ist nur für
  Titel und Anzeige. Wo Forge sich die Aufgabe merkt und kürzt (Kritiker, Zusammenfassung, Etappen, Hinweise im Lauf, Prüfer), stehen die eigenen Worte vorn und das Zitierte kurz
  dahinter (`aufgabeMitZitat`). Der unabhängige Prüfer bekommt zitierten Code (Datei, Änderungen, Schritte, Nachdenken) gar nicht.
- **Nichts geht verloren (`src/core/nachzuegler.ts`, PC und Handy):** Eigene Nachrichten, die noch nicht im Verlauf des Hauptprozesses stehen (nicht zugestellt, unterwegs, eingereiht,
  im Auftrag wartend), stehen als `Entwurf.offen` mit im Entwurf ihres Chats (Handy: `forge.offen`). Nach Chatwechsel und Neustart erscheinen sie als „Nicht zugestellt“ mit „Neu
  senden“ und „Bearbeiten“, von selbst geht nichts hinaus. Nach „Stopp“ (`steer` mit `dropped`) kommt die selbst gesendete wartende Nachricht zurück ins Eingabefeld,
  ebenso die eines Auftrags, der beim Stopp noch selbst in der Warteschlange stand (Welle 77; „Neuer Chat“ nimmt keinen Chat, in dem noch etwas davon liegt: `hatAngefangenes`). Scheitert der
  Start im Hintergrund, ebenso. Die offene Blase steht laufend im Entwurf (`merkeBlase`).
- **Gelöscht:** Endgültig gelöschte Chats verlieren auch ihren Eintrag in `entwuerfe.json` samt Bildern (`vergissEntwuerfe`), am Handy beim Löschen, Trennen und beim nächsten Verbinden (`vergissChats`).
- **Entwürfe:** `drafts:load`/`drafts:save` (`src/main/entwuerfe.ts`, `<Daten>/entwuerfe.json`): angefangener Text und Zitate je Chat überleben den Neustart, bei neuen Chats
  ohne Nachricht auch Projekt, Zeit und gewählte Ordner (`ort`, `at`, `ordner`); große eingefügte Texte stehen darin ganz. Bilder darin verschont das Aufräumen. Handy: `localStorage` der App (`mobile/src/lib/zitat.ts`).
  Geschrieben wird atomar mit `flush`. Beschädigt: die Datei wird `entwuerfe.kaputt-<Zeit>.json`, ein Hinweis kommt einmal (`folders:notice`). Gerade gesperrt: Neues wartet im
  Speicher und wird alle 5 s versucht, nie über eine unlesbare Datei hinweg.
- **Stelle:** `Zitat.stelle` = Nachricht (`createdAt`, Rolle) plus Abstand in Zeichen ohne Leerraum plus Anfang und Ende der Stelle, nie ein DOM-Knoten. `lib/zitatstelle.ts`
  findet sie nach jedem Zeichnen wieder; gemalt wird mit CSS Custom Highlights (`zitat`, kurz: `zitat-blick`). `components/zitat/marken.ts` hört nur mit, solange es
  Zitate am Eingabefeld gibt. Knöpfe, Uhrzeiten und Name der Sprache zählen nie zum Text (`OHNE`, dieselbe Liste mit `user-select: none` in `styles/zitat.css`; Weiteres mit
  `data-kein-text`). Zieht die Maus über den Rand, bleibt die Markierung in ihrem Bereich (`lib/markierzug.ts`). Beim Markieren bleibt der Verlauf stehen (`haltStill` in `lib/halt.ts`), danach läuft er unten weiter.
- **PC:** `components/zitat/` (Host in `App.tsx`): Leiste, Blase, Karten, Block, Sprung. Verlauf, Datei-Ansicht, Änderungen; per Rechtsklick auch die übrigen Fenster.
- **Handy:** `ZitatKnopf`, `ZitatKarten`, `ZitatBlock`. Ein Bildschirm nennt seinen Verlauf mit `data-zitat-raum="chat"`, je Zeile `data-mi` (Nummer in
  `session.messages`), Gedanken/Schritte mit `data-zitat-art` (`data-zitat-name`). Android: `ForgeWebView` (eigenes Layout `capacitor_bridge_layout_main.xml`) setzt „Zitieren“ als
  ersten Eintrag in die Auswahl-Leiste; fehlt er auf einem Gerät, erscheint nach einer halben Sekunde der runde Knopf.
  Fenster (Schritt, Gedanke, Datei, Unterschied): `data-zitat-raum="fenster"` (`components/Zitierbar.tsx`), dazu `data-zitat-n` = Nachricht; Antippen öffnet das Fenster wieder (`blatt/Stelle.tsx`).

## Welle 74 – Vorschau und „Zeigen und ändern“
Vertrag: `core/vorschau-types.ts` (`window.forge.vorschau`), IPC `vorschau:*` nur für lokale Fenster, nie über den Fernzugriff.
- **Seite:** `<webview>` im Reiter „Vorschau“ (`components/vorschau/Rahmen.tsx`), weil nur so Rahmen, Notizfeld und Menüs darüberliegen können.
  Was darin erlaubt ist, bestimmt allein `main/preview-guard.ts`: sandbox, contextIsolation, kein Node, eigene Sitzung nur im Speicher, keine
  Rechte, Downloads oder Fenster; nur Loopback-Adressen und `forge-seite://`. Alles andere wird abgelehnt und als „Im Browser öffnen“
  angeboten. Dazu eine Sperre je Anfrage und ein toter Proxy für alles, was nicht dieser PC ist.
- **Fragen der Seite** (`main/preview-fragen.ts`): `alert`, `confirm`, `prompt` und `print` öffnen nie ein Fenster, sondern eine Zeile im Reiter
  (`components/vorschau/Meldung.tsx`). Ein Hinweis hält die Seite nicht an; bei einer Frage wartet nur ihr Prozess auf OK, Abbrechen oder den Text.
  Dauerfeuer wird in der Seite gebremst, ab der dritten Frage gibt es „Nicht mehr fragen“ (bis zum Neuladen). Neuladen, Wechseln und Schließen
  heißen „Abbrechen“. alert/confirm kommen über Electrons internes Ereignis `-run-dialog` (fehlt es nach einem Electron-Wechsel, bleiben die
  Fenster ganz aus: `disableDialogs`), prompt, print und `execCommand('print')` ersetzt `preload/seite-welt.ts`, auch in eingebetteten Seiten und in
  leeren Rahmen, die die Seite selbst baut (dafür `nodeIntegrationInSubFrames`; Node bekommt auch dort niemand).
- **Hängende Seite** (`main/preview-haenger.ts`): Schweigt ihr Prozess 2 s, nachdem sie neu laden oder wechseln soll, wird er beendet und die Seite neu
  geholt; langsame Server und offene Fragen zählen nicht. Nach dem Laden, nach einer Antwort und wenn Maus oder Tasten 5 s nichts bewirken, wird
  einmal nachgesehen (nie im Takt): Zeile „Die Seite hängt und antwortet nicht.“ mit „Neu laden“ (Ereignis `haengt`). Sieht sie niemand mehr, wird
  sie beendet. Hängt sie, holt Forge sie nach einer Änderung auch bei Servern, die sonst selbst nachladen.
- **Konsole der Seite:** 100 Zeilen je Sekunde und Rahmen, Fehler zählen getrennt; der Rest fällt in der Seite weg. Umgeht sie das (Werker, gemerkte
  Funktion) und kommen über 2000 Zeilen in einer Sekunde an, wird sie beendet.
- **Ruhe** (`main/preview-ruhe.ts`): Reiter nicht zu sehen oder Fenster verdeckt/minimiert → nach 5 s eingefroren (kein Zeitgeber, kein Bild), beim
  Zurückkommen geht die Seite an derselben Stelle weiter; 60 s nach dem Wechsel des Reiters wird sie entladen (`panel/Seitenfenster.tsx`).
  Lädt sie währenddessen neu (Forge hat eine Datei geändert), darf die neue Seite fertig laden und hält dann ebenso still.
- **`forge-seite://<Zufallswort>/<Pfad>`** (`main/preview-seiten.ts`): HTML-Dateien aus den Ordnern des Chats, ohne offenen Port. Kein Ausbruch
  über `..` oder Verknüpfungen, keine versteckten Dateien, auch nicht über eine Verknüpfung oder einen Windows-Kurznamen (Pakete von pnpm gehen).
- **Nichts nach draußen** (`main/fenster-sperre.ts`, gilt für jedes Fenster mit einer fremden Seite, auch `browser_check`): Chromium schlägt außer
  `localhost` keinen Namen nach (`host-resolver-rules`), also gibt es weder dns-prefetch noch Namen in WebRTC; UDP über WebRTC ist zu.
- **Teile aus dem Internet** (Welle 77, `main/preview-netz.ts`): Was die Seite von draußen nachladen wollte (Tailwind, Google Fonts, Bilder, eingebettete
  Karten), wird je geladener Seite gesammelt und als Ereignis `fehltNetz` mit den Namen der Server gemeldet (leer = nichts mehr). Eine Zeile nennt
  sie, mit „Im Browser öffnen“ und „Ins Projekt holen lassen“ (gewöhnliche Nachricht). Am Handy derselbe Hinweis, je Server einmal.
- **Forges eigene Dienste** (`main/eigene-dienste.ts`): Die Seite erreicht den eigenen Entwicklungsserver, aber weder Websuche noch Fernzugriff,
  und vom Modell-Server nur `/v1/`. Tippt der Benutzer die Adresse selbst in die Zeile, geht sie auf.
- **Von selbst** (`ui.vorschauAuto`, Standard an): neue HTML-Datei bzw. Server-Adresse eines Prozesses des Chats (`main/prozesse.ts`), die mit HTML
  antwortet. Nicht bei schmalem Fenster, nicht statt eines anderen Reiters, nicht nach dem Zumachen in diesem Chat. Neu geladen wird über
  Dateiwächter auf die Ordner, aus denen die Seite geladen hat; Server mit eigenem Nachladen (Websocket) laden sich selbst.
- **Zeitleiste** (`main/preview-verlauf.ts`): je Schritt mit geänderten Dateien ein Punkt; Inhalte unter `<Daten>/vorschau/<Chat>/`, „Vorher“ aus den
  Sicherungen des Laufs. Frühere Stände werden nur ausgeliefert, der Arbeitsordner bleibt unberührt. Entwicklungsserver: Bild von damals.
  „Ab hier weiter“ setzt die Dateien zurück (Handarbeit bleibt, „Rückgängig“ stellt genau den Stand davor her); der Chat bleibt, das Modell
  erfährt es einmal im Laufkontext (`main/preview-hinweis.ts`), nie am Prompt-Anfang. Je Chat höchstens 150 Punkte und
  250 MB, danach gehen die ältesten in „Vorher“ auf. Die Zeitleiste gehört zur Datensicherung (zuletzt benutzte Chats zuerst, zusammen höchstens
  500 MB, was fehlt, steht in der Meldung); gesichert wird in kleinen Stücken, ohne die Oberfläche anzuhalten.
- **Befehle in der Zeitleiste** (`main/preview-befehle.ts`, Haken `RunOptions.befehle` im Kern): vor `run_command`, `run_background` und `verify` merkt
  sich Forge Größe und Zeiten der Dateien (bei Webprojekten dazu eine Kopie unter `<Daten>/vorschau-vorher/`, höchstens 64 MB, zwei Chats),
  danach und am Ende des Auftrags sieht es nach: neu, geändert, gelöscht. Ohne `node_modules`, versteckte Ordner, `.env` und Schlüssel; über 6000
  Dateien nur noch die Ordner der offenen Seite. Name: „stil.css geändert“ bzw. „npm create vite: 24 Dateien angelegt“.
- **Zeige-Skript** (`renderer/lib/zeiger.ts`, gebaut nach `out/preload/seite.cjs`): läuft abgeschirmt in der Seite, beantwortet feste Fragen (Element an
  einem Punkt, Bereich, Angaben, Lage der Marken) und zeichnet nichts. `lib/bruecke.ts` prüft jede Antwort. Eingebettete Seiten (iframe) derselben
  Adresse gehören dazu: Der Selektor nennt erst den Rahmen (`iframe.karte >>> h2`), Lage und Rollen gehen durch die Rahmen hindurch. Seiten von
  woanders oder mit `sandbox` bleiben eine „Eingebettete Seite“.
- **Quelldatei der Stelle** (`main/preview-quelle.ts`): React bis 18 und Svelte nennen Datei und Zeile, React ab 19.1 die Stelle im ausgelieferten Skript
  (zurückgerechnet über dessen Zuordnung, Anfrage nur an den Server der Vorschau), React 19.0 den Namen des Bausteins, Vue die Datei; dann die
  HTML-Datei der Seite bzw. des Rahmens, zuletzt die Suche nach Text, id oder Klasse. Es zählen nur vorhandene Dateien in den Ordnern des Chats,
  aus denen eine Seite werden kann (`main/preview-geheim.ts`): nichts Verstecktes (`.env`, `.git/…`), keine Schlüssel, keine Daten - auch wenn die Seite sie nennt.
- **Notizen** (`core/notizen.ts`, `main/preview-notizen.ts`): gehören zur Sitzung (`session.vorschau.notizen`). Jede wird eine gewöhnliche Nachricht: der
  Wunsch als Text, die Angaben zur Stelle als Anhang „Notiz 1 – Überschrift.txt“, in dem jede Zeile von der Webseite mit „|“ beginnt, dazu der
  Ausschnitt als Bild, wenn das Modell Bilder versteht. Mehrere laufen nacheinander; läuft schon ein Auftrag, wird eingespeist.
- **Screenshot in den Chat:** Zeile im Verlauf; das Modell bekommt das Bild mit dem nächsten Auftrag (`SCREENSHOT_TAG`).
- Tests: `test/w74-vorschau-kern.test.ts`, `-befehle`, `-fragen`, `-sicherung`, `-ui`; im echten Electron (braucht eine Anzeige) `-e2e`, `-rest-e2e` und `-server-e2e`
  (echter Vite-Server mit React 19; React 18, Vue und Svelte mit `FORGE_SEITEN=<Ordner>`). Leistung: `npm run leistung -- --echt`. Bilder: `npm run ui-shots -- <Ordner> --nur=vorschau,…`.

## Welle 74 – Zusammenbau
Was zwischen den Teilen liegt. Prüfung: `test/w74-ganz.test.tsx`, `test/w74-ganz-sicherheit.test.ts`; ganzer Auftrag in der gebauten App: `npm run ganzer-lauf` (`scripts/ganzer-lauf.mjs`, Skript-Server statt Modell).
- **Chatzeile:** `itemStatus(sessionId, runs, neu, waiting?, lastRun?)`. Punkt in Signalfarbe = läuft oder wartet, voll grau = fertig und noch nicht angesehen (`core/gesehen.ts`, Zeitpunkte je Gerät im
  `localStorage`, PC und App benutzen dasselbe), `--bad` = letzter Auftrag fehlgeschlagen (bis zum nächsten), sonst nichts. Stichwörter stehen grau hinter dem Titel, nur ganze Wörter und nur, wo Platz ist.
- **Leiste eingefahren:** Meldet der Modell-Server etwas oder gibt es ein Update, trägt der Leisten-Knopf links oben einen Punkt mit dem Text im Tooltip (`leistenZeichen` in `TitleBar.tsx`).
- **Breite von Chat und Eingabefeld:** `ui.panelSizes.composerWidth` (480 bis 1400, Standard 720), beide benutzen `--col`. Griffe links und rechts am Eingabefeld, Doppelklick = Standard. Die Höhe wird nicht gemerkt.
- **Dateien am Eingabefeld** (`state/anhaenge.ts`) gehören wie Text und Zitate zum Entwurf ihres Chats: `Entwurf.dateien` (Pfade) und `Entwurf.erwaehnt` („@“ → Pfad) in `entwuerfe.json`. Nur Dateien, kein Text: Forge
  schreibt den Satz dazu („Sieh dir das Bild an.“).
- **Ordner im Verlauf:** Kommt ein Ordner dazu, geht einer weg oder ändert sich sein Recht, steht eine Schritt-Zeile da, wo das Modell es erfährt (Text aus `ordnerNeuigkeiten`, gelesen von `ordnerZeilen`). Solange es das
  noch nicht weiß, liefert `folders:get` die Sätze in `ChatFolders.neu`, und die Zeile steht schon am Ende des Verlaufs.
- **Fenster neu geladen, während ein Auftrag läuft:** `run:live` → `LaufendStand` (`core/lauf-puffer.ts`): Text, Gedanke, angefangener Werkzeug-Aufruf, laufende Schritte, Etappen, Notizblock. Der Puffer sieht genau die
  Ereignisse, die hinausgingen; `zusammen()` fügt inzwischen Eingelaufenes ohne Doppeltes an. Der Fernzugriff benutzt dieselbe Klasse für `remote:snapshot`.
- **Analyse:** Ohne offenen Chat steht „Insgesamt“ vorn, die Befehlssuche hat dafür „Nutzung insgesamt“. Nebenfragen heißen dort „Titel gefunden“, „noch einmal gegengelesen“, „etwas gemerkt“ (`core/analyse.ts`).
- **Entwicklungsserver** im Reiter „Hintergrund“ öffnen im Reiter „Vorschau“ (`lib/seitenfenster.ts` `zeigeServer`), nicht im Browser.
- **Takt:** Kein Teil der Oberfläche hat einen eigenen Zeitgeber; wiederkehrende Arbeit nimmt `langsamAn` (`lib/takt.ts`) und ruht, wenn das Fenster verdeckt ist. GSAP schläft und bekommt seine Schläge vom selben Takt.

## Welle 74 – Handy-App
Vertrag der Oberfläche: `docs/design/DESIGN.md` „Handy-App“. Am Protokoll ändert sich nichts; ältere PCs antworten auf die neuen Kanäle mit „Nicht erlaubt“, dann fehlt nur dieser Teil.
- **Freigegeben** (`ALLOWED_CALLS`): Hintergrund, Gedächtnis (Liste, Suche, Ändern, Vergessen), Änderungen eines Laufs, Dateibaum und Datei-Ansicht nur lesend und nur in den
  Ordnern des Chats, Bilder eines Schritts (`checkRemoteBild`: nur ein Dateiname unter `<Daten>/attachments`), Ordner dazunehmen nur aus der Liste der am PC schon benutzten (`checkRemoteOrdner`).
- **`remote:seite`** `{ sessionId, breite, adresse? }` → `SeitenBild`: die Webseite des Chats (laufender Server oder HTML-Datei) als Bild in Handy-Breite (`main/handy-dienste.ts`), ohne Internet geladen.
- **Seite bedienen** (`core/handy-seite.ts`, `main/handy-seite.ts`): `remote:seite-auf` `{ sessionId, breite, hoehe, dichte, dunkel?, adresse? }` → `SeiteOffen`; `remote:seite-bild` `{ id, nach }` →
  `SeitenStand` (wartet bis zu 8 s auf etwas Neues, das Handy hat immer genau eine Frage offen, kein Nachfragen im Takt); `remote:seite-tun` `{ id, nr, taten }`; `remote:seite-zu` `{ id }`.
  Die Seite läuft in einem nie sichtbaren Fenster der Sitzung `forge-handy` mit den Sperren der Vorschau am PC (`abgeschottet`, `vorschauAdresseOk`). Kein Port, kein Lauscher: Aufrufe kommen nur über
  den angemeldeten, verschlüsselten Fernzugriff; ist er aus oder kein Gerät verbunden, sind alle Seiten sofort zu (`remote-wire.ts`).
  - Ansteuerbar: Seiten des Projekts und die laufenden Server dieses Chats (`zielVon`), innerhalb der Seite alles, was auch die Vorschau am PC öffnet; anderes wird genannt („Im Browser öffnen“ am Handy), ebenso
    `tel:`, `mailto:` und `sms:` („Öffnen“). Adressen von Dateien behalten, was hinter `?` und `#` steht (`seiteVon`).
  - Bedient mit `sendInputEvent`; Chromium gibt es als Berührung weiter (`Emulation.setEmitTouchEventsForMouse`, interner Debugger ohne Port). Text über `insertText`, Auswahllisten, Datum und Dateiwahl
    nimmt die App selbst; `alert`/`confirm`/`prompt` beantwortet das Handy, am PC geht nie ein Fenster auf (Fragen höchstens 2000 Zeichen). Dateien nur aus `attachments/handy`. Kennwortfelder: der Inhalt verlässt den PC nicht.
  - Grenzen: zod-Schema (`TunSchema`), 80 Taten je Aufruf, 400 je Sekunde, zwei Seiten zugleich. Bilder: höchstens 4/s, während und kurz nach einer Bedienung mehr (beim Wischen klein, danach scharf); ohne
    Frage nach 2 s keine, nach 12 s ist das Fenster zu. Jedes Bild trägt seinen Rollstand (`y`) und die letzte Tat davor (`tat`), damit rechnet `Nachlauf` (`mobile/src/lib/seite.ts`) die Fingerbewegung voraus.
  - Text und Listenwahl nennen ihr Feld (`nr`) und den Stand davor (`vor`): Ist die Seite inzwischen in ein anderes Feld gesprungen, kommt dort nur das neu Getippte an, Zeichen für Zeichen;
    `feld.tat` sagt, bis zu welcher Tat der Inhalt stimmt. Die Tat `neu` geht an allem Wartenden vorbei. Reagiert die Seite nicht, steht das in `fehler`; ihr Prozess wird beendet und die Seite neu
    geholt (`main/preview-haenger.ts`, wie am PC). Drucken, `window.close`, Größe ändern und aufklappende Auswahlen öffnen am PC nie ein Fenster (`preload/seite-welt.ts`, `preload/seite-handy.ts`).
  - Kopieren-Knöpfe der Seite (`execCommand('copy'|'cut')`, `navigator.clipboard.writeText/write`, nur nach einem Tippen): Die Zwischenablage des PCs bleibt unberührt; der Text kommt einmal als
    `kopie` ans Handy (höchstens `SEITE_KOPIE_MAX`, sonst ein Hinweis) und dort auf Antippen in die Zwischenablage.
  - Sofort antwortet `remote:seite-bild` nur auf Frage, Feld, Hinweis, Fehler, Laden und Kopie (höchstens 20 je Sekunde), Titel und Adresse warten wie die Bilder. Hält sich die Seite mehr als
    50-mal je Sekunde mit `debugger` selbst an, macht Forge auf dieser Seite nicht mehr mit: `prompt()` liefert dort dann `null`, das Handy bekommt einen Hinweis.
- **Unsichtbare Fenster** (`main/forge-fenster.ts`): Seite und Bild fürs Handy und die Prüfung im Browser gelten nicht als Forge. Wer die Fenster von Forge braucht, nimmt `forgeFenster()`, nie
  `BrowserWindow.getAllWindows()`; mit dem letzten Forge-Fenster gehen die unsichtbaren zu.
- **`remote:datei`** `{ name, base64 }` → `{ path }`: Datei vom Handy nach `<Daten>/attachments/handy`, höchstens 8 MB, Name bereinigt.
- **Regeln** (`rules:global-set` mit `expectCurrent`, `rules:project-get/-set`): nur überall und in bekannten Projekten, nie über eine Fassung hinweg, die das Handy nicht gesehen hat.
- **Gemerkter Prüfbefehl** (`verify:remembered`, `verify:set` mit `forget` bzw. `merken`): ansehen, ändern, vergessen. Er bleibt ein gemerkter (läuft nach Modus und Befehlsregeln); `forge.json` schreibt die App nie.
- **`SessionSummary.stand`** (`core/pruefstand.ts` `letzterStand`): letzte Prüfung des jüngsten Auftrags, sonst wie viele Dateien er geändert hat – zweite Zeile der Chatliste, auch ohne PC gemerkt.
- **Schnappschuss `steer`** (`runs.ts` `steerStand`): was in laufenden Aufträgen noch wartet. Nach einer Lücke gleicht die App damit und mit dem Verlauf ab (`pruefeWartende`): Verworfenes kommt samt Zitaten und
  Bildern ans Eingabefeld zurück, Angekommenes nicht.
- **Befehle** (`mobile/src/ui/befehle.tsx`, Liste `lib/slash-commands.ts`): Die App führt „/neu“, „/prüfen“ usw. selbst aus, nichts davon geht als Nachricht ans Modell. `NUR_PC` (`export`, `init`, `vorlage`,
  `lernen`) fehlt in der Liste; getippt nennt die App den Grund. „/plan“ startet mit `mode: 'plan'` und `keepSessionMode`, auch beim erneuten Senden (`OffeneNachricht.einmal`).
- **Anhänge am Eingabefeld** (`mobile/src/lib/anhang.ts`): je Chat, überleben den Neustart (Dateien in IndexedDB der App, Fotos nur als Kennung), gehen erst beim Senden zum PC.
- **Mehrere PCs:** `forge.pair` = gewählter PC (wie bisher), `forge.pairs` = weitere, je PC eine gemerkte Chat-Liste. `wechsleZu(id)`, `vergiss(id)`, `andereSuchen(an)`; `trennen()` liefert den Namen des PCs,
  der danach dran ist, sonst `null`.
- **Laufender Text** (`mobile/src/state/laufend.ts`): derselbe Schreiber und derselbe Takt wie am PC, höchstens 60 Bilder je Sekunde, bei Ruhe keine. Dauerbewegung gibt es nur bei Punkten, die auf etwas warten (2 je Sekunde).
- **Wo ein Auftrag anfängt** (`mobile/src/lib/stuecke.ts`, Welle 83, wie am PC): bei einer eigenen Nachricht mit eigener `runId` oder mit `delivery` (gerade abgeschickt, nicht zugestellt). Eine ohne
  beides hat der laufende Auftrag zwischendurch gelesen (`mitten`), außer er war da laut `runRecords.endedAt` schon zu Ende („update forge“ speichert der PC ohne beides). `mitten`: keine Abschlusszeile davor, kein zweites „Erinnert“; Bericht des Prüfers, „Antwort kopieren“ und Endzeile gelten über sie hinweg.
- **Wo Forge wartet** (`mobile/src/lib/stand.ts` `wartetWo`, Welle 83): offene Fragen und Freigaben je Lauf. Kennung eines Hintergrund-Auftrags = `runId`, er zählt nur dort; der offene Chat zählt nicht.
- Tests zu Welle 83: `mobile/test/w83-handy.test.tsx`.

## Welle 78 – Neuigkeiten-Fenster
Rechnen ohne Oberfläche: `core/neuigkeiten.ts` (PC und Handy). PC: `components/NewsButton.tsx`. Ersetzt den Dialog und die Hinweiszeile aus Welle 28.
- **`NEUIGKEITEN.json`:** je Eintrag zusätzlich `build` (Windows) und `app` (Handy), bei einem kleinen Patch dazu `hotfix` bzw. `appHotfix` (Welle 81), wo unbekannt `bisBuild`/`bisApp`. Der neueste Eintrag darf ohne sein; am Windows-PC springt der laufende Build ein. Die Nummern gehen
  auch ins `manifest.json`.
- **Einstellungen** (`settings.ui`): `newsSeenId` = zuletzt gelesen, `newsToastId` = zuletzt gestarteter Stand, für den das Fenster schon dran war, `newsAuto` („Nach Updates automatisch zeigen“, Standard an).
- **Nach einem Update** (`newsStart`): Das Fenster geht genau einmal von selbst auf, gemerkt schon vor dem Öffnen. Nur, wenn es nicht stört: Fenster sichtbar (sonst beim Sichtbarwerden), kein anderer Dialog, kein angefangener
  Text, kein laufender Auftrag, keine offene Frage. Sonst und mit `newsAuto` aus steht nur das Zeichen „Neuigkeiten“ oben rechts. Beim allerersten Start kommt nichts.
- **Gelesen** (`newsGelesen`): „Alles klar“, Klick auf das Zeichen, „Ansehen“ in den Einstellungen, „Alle Befehle“ und der Sprung aus einem Punkt. X, Escape und Klick daneben lassen das Zeichen stehen.
- **Inhalt:** das neueste groß, darunter die drei davor (`NEWS_DAVOR`); zwischen neuen und bekannten steht „Ab hier kennst du alles schon“ (`newsSeit`). Der Rest liegt unter „Ältere Updates“ mit Suche und Monaten. „Einstellungen unter System“ in einem
  Punkt führt zu `block:updateSuche` bzw. `block:neuigkeiten`.
- Tests: `test/w78-neuigkeiten.test.ts`, `test/w78-neuigkeiten-fenster.test.tsx`. Bilder: `npm run ui-shots -- <Ordner> --nur=neuigkeiten,neuigkeiten-hell,neuigkeiten-aelter,neuigkeiten-zeichen`.

## Welle 79 – Kleine Mängel im Gespräch
- **Eingereihte Nachrichten** (`state/store.ts`): Endet ein Auftrag, geht die nächste eingereihte Nachricht seines Chats hinaus, auch wenn gerade ein anderer Chat offen ist (`sendeWartende`, mit Modus und Modell
  des Chats). Nach „Stoppen“ geht nichts von selbst hinaus (PC und Handy), die Zeile heißt „Nicht gesendet“ und ihr Pfeil sendet („Jetzt senden“ stoppt seit Welle 83 nie mehr). Nach einem
  Neustart bleibt es dabei, dass nichts von selbst hinausgeht.
- **Serverstart** (`runs.ts` `ensureModelServer`): „Stoppen“ wartet nicht auf den Startversuch, er läuft im Hintergrund weiter. `wait_progress` `prep`/`Server-Start` kommt sofort, danach `model_loading`.
- **Ereignis `error`:** `hinweis` = nur ein Zwischenstand (kein Warnzeichen), `server` = der Modell-Server kam nicht hoch („Ansehen“ öffnet den Doktor). `SessionRunRecord.endMessage` (höchstens
  `RUN_END_MESSAGE_MAX` Zeichen) hält fest, warum ein Auftrag mit Fehler endete; die Endzeile zeigt es.
- **Fragen um Erlaubnis** (`core/freigabe.ts`, Namen der Angaben in `core/angaben.ts`): je Werkzeug ein Satz ohne internen Namen, für Karte und Windows-Meldung. `notifyRunEvent` nimmt den Chat mit, der Klick
- **Zwischenstände als Mitteilung am PC (Welle 91, `core/mitteilung.ts`, `main/notify.ts`, `main/runs.ts`):** Schreibt das Modell in einem Auftrag eines Chats sichtbaren Text UND ruft Werkzeuge auf (`istZwischenstand`; nicht der Schlusstext, nicht der Fix-Lauf des Prüfers, nicht der Prüfbefehl, den Forge selbst anhängt), ruft `runs.ts` `notifyRunEvent('zwischen', <Chat-Titel von jetzt>, <roher Text>, sessionId)`. Das Modell erfährt davon nichts (Systemprompt und Werkzeuge unverändert). `zwischenText` nimmt nur weg, was in einer Mitteilung stört (Markdown-Zeichen, Code-Blöcke, Titel-Marke, Denktext, Vermerk des Harness) und kürzt an einer Wortgrenze auf `MITTEILUNG_MAX` = 200 Zeichen; ohne Satz (nur Code, nur ein Pfad, `[Harness]`) gibt es keine Mitteilung. Gezeigt wird nur, wenn kein Forge-Fenster vorn ist, `ui.notifications` an ist und `ui.notifyProgress` (Schalter „Zwischenstände melden“, Standard an) nicht aus ist: ohne Ton, ohne Blinken, Klick öffnet den Chat. Je Chat steht eine Mitteilung da: die vorige wird geschlossen, unter Windows und macOS trägt die neue dieselbe Kennung (`zwischenKennung`, Tag der Mitteilung). Takt (`zwischenTakt`): höchstens eine je `ZWISCHEN_ABSTAND_MS` = 20 s und Chat; was dichter kommt, wartet mit EINEM einmaligen Zeitgeber, der neueste Satz zählt. Jede andere Meldung zum Chat (`done`, `permission`), ein fataler Fehler (`'ruhe'`) und ein Forge-Fenster, das nach vorn kommt (`browser-window-focus`), nehmen den Zwischenstand und einen wartenden Satz weg. „Fertig“ (`fertigMeldung`): bei Erfolg Titel „Fertig: <Chat>“ und als Text der erste Satz der Schlussantwort (`ersterSatz`), sonst wie bisher der Chat-Titel. Windows: das installierte Forge setzt `app.setAppUserModelId(WIN_APP_ID)` (= `appId` in `electron-builder.yml`, die Kennung der Startmenü-Verknüpfung), damit Mitteilungen unter „Forge“ stehen; die einzelne `Forge.exe` (portable) und der Entwicklungsstart bleiben unverändert. Gegenprobe: die Aufbereitung liest höchstens 20 000 Zeichen (Zeilen-Muster 4 000), damit ein entgleister Text den Hauptprozess nicht aufhält; ein einzelnes `</think>` (Server ohne Denk-Kanal) nimmt alles davor mit weg; `Code` in der Zeile bleibt wörtlich (`src/*.ts`, `__init__.py`), Tabellenzeilen zählen nicht als Satz. Wird der Schalter mitten im Lauf ausgeschaltet, geht der stehende Zwischenstand beim nächsten Satz mit weg; endet ein Lauf ohne `done` oder wird Forge beendet (`before-quit`), bleibt keiner liegen. Tests: `test/w91-mitteilung-text.test.ts`, `-anzeige`, `-lauf`.
  öffnet ihn (`app:command` `openSession`).
- **Hinweise:** Fehler stehen je nach Länge 7 bis 30 Sekunden (`fehlerDauer`). Fehler und Hinweise mit Knopf bleiben unter Maus oder Fokus stehen, danach noch mindestens drei Sekunden
  (`haltToast`/`weiterToast`); außer „Chat gelöscht“ und „Gesendet“, deren „Rückgängig“ nach der Frist nichts mehr bewirkt.
- **Ein Name:** „Verlauf vorab einlesen“ (PC und Handy). Gründe und Wartephasen im Fenster „Kontext“ stehen in denselben Worten wie in der Analyse (`grundInWorten`) und in der Wartezeile; die Kennungen
  in `core/llm/kvcache.ts` bleiben.
- **Rückfrage-Fenster:** mit `vorsicht` steht der Fokus auf „Abbrechen“ (Sicherung zurückholen, „Wirklich ersetzen?“).
- Tests: `test/w79-chat.test.tsx`, `test/w79-server.test.ts`, `test/w79-freigabe.test.ts`, `test/w79-oberflaeche.test.tsx`, `mobile/test/w79-chat.test.tsx`.

## Welle 83 – Gespräch am PC: „Jetzt senden“, gelöschte Chats, Wartezeile
- **„Jetzt senden“ an einer eingereihten Nachricht** (`state/store.ts` `sendNow`): gibt sie mit `run:steer` `now: true` in den laufenden Auftrag und bricht ihn nie ab. `ok: false` (gerade zu Ende, wird gestoppt): Sie bleibt an
  ihrer Stelle und geht wie gewohnt nach dem Auftrag hinaus. Solange die Antwort des Hauptprozesses aussteht, sendet dieser Chat nichts anderes, sonst käme sie doppelt an. Läuft nichts, wird sie gesendet. Hilfetexte wie an „Kommt als Nächstes dran“.
  Dasselbe gilt für Text aus dem Eingabefeld (`steuereOderReihe`): Kommt die Absage erst, wenn der Auftrag schon weitergegeben hat (`nachEnde`), geht die Nachricht gleich hinaus statt als „Nicht gesendet“ liegen zu bleiben. Es startet immer nur ein Auftrag.
- **Papierkorb:** `ui.keepDeletedChats` („Gelöschte Chats 30 Tage aufheben“, Standard an). Gelöschte Chats liegen `TRASH_KEEP_MS` lang in `<Daten>/sessions/papierkorb/<id>.json`, daneben ein Zettel `<id>.zettel.json` (`main/papierkorb.ts`: gelöscht am,
  bis wann, Titel, Ort, Bilder). Gilt für `session:trash`, `session:delete` (ältere App) und `project:delete` mit `chats: 'delete'` (dann `kept: true` in der Antwort). Leere Chats ohne angefangenen Text sind nach der Rückgängig-Frist weg.
  - `session:trash-list` → `TrashedChat[]` (neueste zuerst), `session:purge` (`string[]` → wirklich gelöschte). Beide nur am PC, nicht in `ALLOWED_CALLS`. Das offene Fenster lädt nach, sobald sich die Chatliste ändert (Handy);
    zweimal zurückholen ist kein Fehler.
  - Aufräumen (`raeumePapierkorb`) beim Start, beim Beenden und alle 6 Stunden: nur, was seine Frist hinter sich hat. Ohne lesbaren Zettel beginnt die Frist neu, gelöscht wird dann nie. Einstellung aus: neu Gelöschtes trägt `kurz` und geht wie bisher
    nach der Rückgängig-Frist, spätestens beim Beenden; früher Aufgehobenes bleibt bis zum Ende seiner Frist, außer man sagt beim Ausschalten „Jetzt löschen“ (`fragVorhandene`).
  - Zurückholen (`restoreSession`) bringt Verlauf, Titel, Bilder, komprimierten Stand, Zeitleiste der Vorschau, angefangenen Text, Hintergrund-Liste und Projekt zurück. Wurde das Projekt inzwischen gelöscht (`projektWeg`), steht der Chat unter „Ohne Projekt“
    (wie „verschieben“); hat es einen neuen Hauptordner (`umgezogen`), dort. Verschoben wird ganz oder gar nicht: Scheitert es, liegt der Chat unverändert, wo er war. Gibt es die Kennung schon wieder als lebenden Chat (Sicherung eingespielt), gewinnt er.
  - Datensicherung und Zusammenführen nehmen den Papierkorb samt Zetteln mit; „N Chats“ zählt nur die lebenden. Fenster: `components/GeloeschteChats.tsx` („Alle Befehle“, auch unter „Papierkorb“ zu finden).
- **Wartezeile** (`ChatView.tsx` `WaitingLine`, `lib/waitphases.ts` `waitKurz`): nur was Forge gerade macht, Prozent und Zeit; bei einem neuen Versuch auch, woran es lag. Zahlen, Gründe, Tipp und Vorstufen stehen im Hilfetext der Zeile, mit Maus oder Tab
  (`data-hilfe`). `ui/Tooltip.tsx` zieht einen offenen Hilfetext mit, wenn sich sein Text ändert.
  - „Liest den Verlauf **noch einmal** ein, 25 %“ in der Signalfarbe steht nur da, wenn das Modell etwas liest, das es in diesem Chat schon gelesen hatte: `CachePrediction.bekannt` (`ganz` = davon schon einmal gelesen, `doppelt` = liest es jetzt noch einmal; fehlt
    `doppelt`, ist unbekannt, was der Server noch hat). Sobald er seinen Fortschritt meldet, gelten seine Zahlen (`lib/cache.ts` `nochEinmal`). Schwelle wie in der Analyse (`nennenswert`: ab 200 Token und 1,5 %). Neue Etappe, neuer Chat: ruhige Farbe.
- Tests: `test/w83-jetzt-senden.test.tsx`, `test/w83-papierkorb.test.ts`, `test/w83-geloeschte-chats.test.tsx`, `test/w83-wartezeile.test.tsx`.

## Welle 85 – Das Modell versteht, Forge führt aus

Grundsatz: Die Worte des Benutzers gehen unverändert ans Modell. Forge legt einmal je Chat hin, was es gibt (gleich, egal was der Benutzer
schreibt), führt aus, was das Modell aufruft, und hält nach einem Auftrag mit Änderungen selbst fest, was entstanden ist. Tauscht man in einer
Nachricht nur die Wörter aus, darf sich nichts ändern, was Forge beilegt.

### Speicher (`core/types.ts`, `core/memory/store.ts`, `core/memory/einordnung.ts`)
- `MemoryPoint` hat zwei freiwillige Felder; ältere Fassungen überlesen sie, vorhandene Einträge werden nicht umgeschrieben:
  `art?: 'benutzer' | 'stand'` (fehlt = Notiz des Modells oder älterer Eintrag) und `stand?: Arbeitsstand` (auto, ort, ohneOrdner, dateien,
  ergebnisse, ende, start, pruefung, offen, behoben). `body` bleibt freie Notiz; Forge überschreibt sie nie. Die Stand-Angaben stehen als
  Kopfzeilen mit in der `.md`-Datei.
- Derselbe Eintrag = `gleicherEintrag(a, b)`: gleicher Titel UND gleiches Projekt UND gleiche Art, beim Arbeitsstand zusätzlich derselbe Chat.
  Gilt beim Schreiben (`remember`), für Einträge aus dem nur lesbaren Ordner und beim Zusammenführen zweier Datenordner
  (`main/datamerge.ts`, Projekt über die Laufwerks-Zuordnung verglichen; Art und Stand wandern mit). `remember` ohne Angabe eines Projekts meint
  den vorhandenen Eintrag mit diesem Titel.
- `MemoryStore.schreibeStand` legt einen Arbeitsstand an oder schreibt ihn fort; der Name folgt dem Chat-Titel nur, solange der Benutzer ihn
  nicht geändert hat (`stand.auto`). Ein Arbeitsstand wird nie mit anderen Einträgen verknüpft.
- `MemoryStore.read(ids)` zählt „benutzt“ nur im Arbeitsspeicher; `sichern()` schreibt es einmal (am Laufende) und meldet nichts an Fenster und App.
- Einordnung beim Lesen (`klasse`): benutzer (Art `benutzer`, oder alter Eintrag mit Zeichen `regel` ohne `importiert`, ohne Chat und ohne Projekt),
  stand, datei (`importiert`), fehler (früher selbsttätig Gelerntes: `compiler`, `fehler:…`, `fingerprint:…`, `gelernt`, `lauf`, `reflexion`,
  `eigentest`), sonst notiz.
- Kanäle (`main/ipc.ts`): `MEMORY_ADD` („Etwas merken“, PC und App) setzt Art `benutzer`, außer der Aufruf bringt Zeichen mit, die nur Forge vergibt.
  `MEMORY_UPDATE` nimmt `art: 'benutzer' | null` („In jedem Chat zeigen“). `MEMORY_RESTORE` („Rückgängig“) behält Art und Arbeitsstand.

### Überblick und Nachlesen statt Wortauswahl (`core/memory/uebersicht.ts`, `core/agent.ts`, `core/tools/search_docs.ts`, `core/tools/remember.ts`)
- Weggefallen: Auswahl von Gedächtnis-Einträgen nach Wortgleichheit mit der Nachricht (`recall`, `selectForTask`, `formatForPrompt`), die
  Auto-Suche in den Wissensquellen, der Scout vor Runde 1 und das Recherche-Rezept. Nichts davon liest mehr die Worte des Benutzers.
- `gedaechtnisBlock(punkte, { cwd, ohneOrdner, eigenerChat, klein })` ist rein: Eingabe ist nur die Liste der Einträge und der Ordner des Chats.
  Inhalt: „Vom Benutzer eingetragen“ (ganz, zusammen höchstens 1.500 Zeichen), „In diesem Projekt gebaut“ (höchstens 8 Zeilen, ohne Ordner 6 mit
  Ort, neueste zuerst, Ergebnis des Auftrags mit den meisten Dateien), „Notizen zu diesem Projekt“ (höchstens 6, nur der Titel), sonst eine
  Zählzeile. Zeile höchstens 180 Zeichen, Block höchstens 3.500 (Kontextfenster unter 32.000 Token: die Hälfte; gekürzt wird zuerst bei den Notizen).
  Kennung = Anfang der id (mindestens 4 Zeichen, eindeutig), Datum fest TT.MM.JJJJ. Der Arbeitsstand des eigenen Chats und seines Ursprungs fehlt.
  Leeres Gedächtnis: kein Block.
- Ort im Prompt: erster Teil der Nachricht „[Harness] Kontext für diesen Lauf“ hinter der ersten Nachricht des Chats, genau einmal
  (`promptState.beginn`). Berechnet wird er nur bei Lieferung, nie in `prefixParts` (Vorwärmen und Titel-Nachfrage bleiben gleich). Alte Chats
  bekommen ihn einmal an der nächsten Nachricht; ihr Anfang (Systemprompt, Werkzeugliste, Verlauf) bleibt Byte für Byte. Prüfer-Fix-Läufe bekommen
  keinen. Nach dem Zusammenfassen kommt er frisch berechnet nach, sofern die Zusammenfassung ihn verdrängt hat.
- Weitere Schlüssel: `karte` (Repo-Karte genau einmal, sobald das Projekt `REPOMAP_MIN_FILES` Quelldateien hat), `mcp` (Server-Liste nur bei
  Änderung), `immer` (Stand der Benutzer-Einträge; ändert der Benutzer sie im laufenden Chat, steht einmal „[Harness] Neu: vom Benutzer ins
  Gedächtnis eingetragen: „…““ bzw. „gilt nicht mehr: „…““ an der Nachricht). Die Git-Zeile kommt nur zusammen mit dem Überblick.
- Wissensquellen: im Systemprompt nur noch Pflichtsatz und Namensliste (`knowledgePromptBlock`), unabhängig von `knowledge.autoSearch`.
- `search_docs source="gedächtnis"` (auch `gedaechtnis`, `memory`; eine gleichnamige Quelle des Benutzers gewinnt): Kennung(en) → ganze Einträge
  (höchstens 3 bzw. 6.000 Zeichen je Aufruf, je Eintrag 4.000, der Rest als Zeilen); Wörter → Einträge, in denen alle vorkommen (höchstens 8
  Zeilen, ein einzelner Treffer ganz); `*` → alle Zeilen (höchstens 60); kein Treffer → die 10 neuesten Titel. Lesen schreibt nichts auf die Platte;
  nur ganz Gelesenes erzeugt `memory_applied` (Zeile „Erinnert“, mehrere sammeln sich am PC und in der App).
- `remember`: neue Beschreibung, Parameter `title`, `body`, `immer` (`tags` wird weiter angenommen). `immer=true` → Art `benutzer`, gilt überall.
  Grenzen 1.500 Zeichen und 15 Zeilen. In alten Chats wird der geänderte Parameter nicht angekündigt (`params:remember` still gesetzt).
- `RunOptions.ohneOrdner`, `RunOptions.ursprungChat` (aus der Sitzung); `MemoryApi`: `list()` Pflicht, `read(ids)`, `sichern()`; `recall` entfällt.

### Arbeitsstand statt selbsttätigem Lernen (`core/memory/arbeitsstand.ts`, `main/arbeitsstand.ts`, `core/agent.ts`, `core/memory/fingerprint.ts`)
- Weggefallen (jeweils ein Modellaufruf bzw. ungefragtes Schreiben): `learnFromFix`, `learnFromRun` samt Lern-Mitschrift, das Lernen aus
  Reflexionen (`reflection-learn.ts`), der Eigentest-Tracker (`own-test-learn.ts`) und das Nachtragen gelernter Zeilen in `FORGE.md`.
  Nach dem Laufende gibt es nur noch eine Modellanfrage: die versteckte Titel-Nachfrage. Vorhandene Einträge und Zeilen unter „## Gelernt“
  bleiben stehen und gelten weiter. `agent.autoLearn` und `agent.reflectionLearn` bleiben eine Ausgabe lang im Schema, werden aber nicht mehr gelesen.
- Neu: Einstellung `agent.arbeitsstand` (Standard an, „Festhalten, was gebaut wurde“). Nach jedem Auftrag mit geänderten Dateien schreibt der
  Zuhörer am Laufende (`onRunEnd`) einen Arbeitsstand - nicht im Plan-Modus, nicht im Prüfer-Fix-Lauf, nicht aus dem Sandkasten (meldet 0 Dateien).
- Zuordnung nur aus Tatsachen, je Ordner, in dem die geänderten Dateien liegen (Hauptordner oder weiterer Ordner des Chats):
  a) Eintrag dieses Chats oder seines Ursprungs-Chats (`parentId`) für den Ordner → fortschreiben; b) sonst liegen ALLE jetzt geänderten Dateien
  schon in der Dateiliste eines Eintrags dieses Ordners → den neuesten solchen fortschreiben, sein Name bleibt; c) sonst neuer Eintrag.
  Chats ohne Ordner: ein Eintrag je Chat (`ohneOrdner`, `ort` = gemeinsamer Elternordner seiner Dateien); b gilt dort nicht über Chats hinweg.
- Inhalt: Name = Chat-Titel (ohne Titel die ersten 60 Zeichen des Ergebnisses); er folgt einem Titelwechsel über `onTitel`, bis der Benutzer ihn
  ändert (`titel.ts` bleibt unberührt). Ergebnis = `done.standText`: nur Worte des Modells (Anfang der letzten Antwort ohne Überschriften und
  Code, höchstens 300 Zeichen; bei Etappen „n von m Etappen fertig.“ plus die Worte zur letzten fertigen Etappe). Endtexte von Forge zählen nie.
  Behalten werden das Ergebnis des Auftrags mit den meisten Dateien und die letzten drei. Endet der Auftrag nicht mit Erfolg, bleibt das alte
  Ergebnis stehen und `ende` nennt die Tatsache (abgebrochen, mit Fehler beendet, Prüfung rot, Rundenlimit erreicht …). Dazu Dateien (höchstens
  100), Start-Befehl (`run_background`), letzter Prüfbefehl mit grün/rot, offene Punkte der letzten Aufgabenliste (höchstens 5) und Behobenes.
- Ereignis `behoben` (`key`, `meldung`, `dateien`): eine Prüfung war rot und ist nach Änderungen grün. `RunEndInfo` trägt dafür `fresh`,
  `endReason`, `standText`, `pruefung`, `offen`, `start`, `behoben`. Die Zeile „Gemerkt: …“ erscheint nur beim ersten Anlegen.
- „Bekannte Lösungen nennen“ (`agent.knownFixes`): nur noch der genaue Fingerabdruck - in früher gelernten Einträgen (Zeichen `fehler:<key>`)
  dieses Projekts oder ohne Projekt und unter „Behoben“ der Arbeitsstände dieses Projekts. Kein Ähnlichkeitsvergleich, nichts aus fremden
  Projekten. Text als Tatsache: „[Harness] Diese Meldung gab es hier schon (TT.MM.JJJJ). Damals notiert: „…“ (Eintrag …).“ bzw.
  „[Harness] Diese Meldung gab es hier am TT.MM.JJJJ schon; danach wurde … geändert (Eintrag …).“ Einmal je Eintrag und Auftrag.

### Keine Wort-Regeln mehr; Knöpfe als Befehl (`core/prompts/directive-patterns.ts`, `core/title-plauderei.ts`, `core/agent.ts`, `main/runs.ts`)
- Weggefallen ist die ganze Tabelle eingebauter Wortregeln samt Verneinungs-Schicht: Absichten (fix, debug, feature, erklären, Review, Plan,
  dringend, Frage, Wissensfrage), Antwortform (kurz, nur Code, Sprache, Tabelle, Liste), Gespräch (ja/weiter, stopp, Plauder-Sperre), Schalter
  aus einem Satz (nur lesen, nur diese Datei, ohne Prüfung, ohne/gründlich nachdenken, alles lesen, ohne/in Etappen), Werkzeug-Hinweise (merke
  dir, lerne aus, recherchiere, Seite speichern, Stichwort anlegen, unabhängig prüfen), „Quelle: X“/„laut Doku X“, GitHub-Adressen im Fließtext
  und Dateinamen ohne @ als Auslöser (`resolveFileRefs`, „Nicht gefunden: X“). Damit entfallen auch: die Schätzung der Schwierigkeit aus der
  Nachricht (`estimateDifficulty`, `effortNote`, `effortFromHistory`), „Erst reproduzieren“ (`core/verify/repro.ts`, der Auslöser war die
  erkannte Fehler-Absicht), der Feststeck-Web-Stupser (`stuckWebNudge`), `userAllowsTestRemoval`, `verlangtWiederholung`, `isSteerQuestion`,
  `isAnswerOnlyRequest`, `isPlainChat`, `hasAuftragVerb`, der Prüfer-Start per Satz und der freie Update-Satz.
- Geblieben ist, was eine eindeutige Schreibweise hat (`parseDirectives`): „Prüfbefehl: <befehl>“ nur auf Deutsch und nur am Zeilenanfang
  (läuft ohne Rückfrage), `#Name` (genauer Name, id oder ein Namensanfang, der auf GENAU EINE eingeschaltete Wissensquelle passt; sonst
  passiert nichts, kein Chip „unbekannt“), `github:owner/repo` und die eigenen Stichwörter des Benutzers mit allen Wirkungen (nur lesen, ohne
  Prüfung, ohne Werkzeuge, gründlich denken). `RULES` enthält nur noch den Prüfbefehl. `updateCommandOf` kennt nur „/update“.
- Eigenes Stichwort „ohne Werkzeuge“: nach zwei abgelehnten Runden endet der Auftrag (`tools_refused`) mit „Dein Stichwort „…“ sperrt Werkzeuge
  für diesen Auftrag; das Modell wollte trotzdem welche benutzen.“
- Plauder-Merker: `isSmallTalk` liegt mit allem, was es braucht, unverändert in `core/title-plauderei.ts` und geht in `agent.ts` nur noch an die
  drei Titel-Stellen (kein Titel beim Plaudern). Er sperrt keine Werkzeuge und hält keine Neuigkeiten, Modus-Hinweise oder Ordner-Meldungen zurück.
- Fortsetzen ist ein Befehl: `RUN_START` und `RunOptions` tragen `fortsetzen?: 'weiter' | 'anders'` (Knöpfe „Weitermachen“ und „Anders
  versuchen“; der sichtbare Text bleibt „weiter“ bzw. „Weiter – anders versuchen“). Nur dieses Feld stellt die offene Aufgabenliste und die
  ursprüngliche Aufgabe für Gegenlesen, Etappen und Prüfer wieder her; bei 'anders' kommt der Hinweis auf einen anderen Ansatz dazu. Die
  Nachricht bekommt das Merkmal `ChatMessage.fortsetzt` (geht nie ans Modell). Ein getipptes „weiter“ ist eine normale Nachricht.
- Nachricht mitten im Auftrag, ein Satz für alles: „[Harness] Nachricht während des Laufs – der Benutzer schreibt das, während du arbeitest.
  Der Auftrag läuft weiter.“ (Mit „Antwort zwischendurch“ gelten weiter deren eigene Sätze.)
- Was eine Antwort ohne Werkzeug-Aufruf bedeutet, liest Forge nur noch an der Antwort des Modells ab, nie an den Worten des Benutzers: kündigt
  sie Arbeit an („Ich schaue …“, „Als Nächstes …“), wird wie bisher angestoßen (höchstens `NUDGE_MAX`); sonst beendet sie den Zug. Besteht die
  Antwort nur aus `<titel>…</titel>`: ein Neuversuch ohne Nachdenken, danach gilt der Titeltext als Antwort. Bleibt die Antwort auch nach dem
  Neuversuch leer: sichtbarer Satz „Das Modell hat keine Antwort geliefert …“ und Ende `no_answer` mit „Weitermachen“.
- Nach zwei roten Prüfungen in Folge darf das Modell wieder voll nachdenken und liest „[Harness] Denkaufwand für diese Runde: verify war 2× in Folge rot.“

### Ende eines Auftrags ohne Wortlisten (`core/agent.ts`, `core/types.ts`, `core/review/text-wiederholung.ts`, `core/prompts/plan.ts`)
- Eine Antwort ohne Werkzeug-Aufruf beendet den Zug. Weiter geht es nur aus messbaren Gründen: Antwort abgeschnitten, Antwort leer (ein
  Neuversuch), Werkzeug-Aufruf kaputt, endlose Wiederholung, eine Nachricht des Benutzers wartet, Dateien geändert und noch nicht grün geprüft
  (Auto-Prüfung, Syntax- und Abschluss-Build mit unveränderten Grenzen). Was der Benutzer geschrieben hat, spielt dafür keine Rolle.
- Vorerst unverändert, bis am echten Modell gemessen: der Anstoß bei einer bloßen Ankündigung („Ich schaue …“, „Als Nächstes …“; höchstens
  `NUDGE_MAX`) und das Lese-Budget. Der Anstoß liest nur die Antwort des Modells. Neuer Text: „[Harness] Kein Tool-Call – du hast einen Schritt
  angekündigt, aber kein Werkzeug aufgerufen. Ruf es jetzt auf; ist nichts mehr zu tun, sag das in einem Satz.“
- Gekürzte Wiederholung gilt als festgefahren, AUSSER die gekürzte Antwort klingt fertig (`klingtFertig`, liest nur die Form), kündigt nichts an
  und entweder lief in diesem Auftrag noch kein Werkzeug oder auch der Teil davor klingt fertig. Im Hinweistext gilt „Gespräch“ = noch kein
  Werkzeug gelaufen oder Plan-Modus.
- Offene Punkte der eigenen Liste: einmal je Auftrag als Tatsache („[Harness] Offene Punkte: In deiner Liste noch offen: t2 …; t3 …. Sind sie
  erledigt, hake sie ab; bleiben sie offen, sag es dem Benutzer.“). Danach gilt die Entscheidung des Modells: ohne Gegenlesen endet der Auftrag
  als unvollständig (`open_todos`, „Offen: …“, mit „Weitermachen“), nie als fertig. Der Notizblock wird nicht mehr nach „TODO“ durchsucht.
- Test-Wächter: einmal als Tatsache („… War das gewünscht, schließ ab; sonst stell sie wieder her.“). Bleibt das Modell dabei, endet der Auftrag
  mit der sichtbaren Zeile „Test-Wächter: …“. Die Ausnahme per Satz des Benutzers gibt es nicht mehr.
- Etappen: Ein Versuch ohne einen einzigen Werkzeug-Aufruf und ohne geänderte Datei zählt nicht als Erfolg. Passiert das auch im zweiten
  Versuch, bleibt die Etappe offen und der Auftrag endet als unvollständig (`stage_failed`, „Weitermachen“). Hat das Modell nachgesehen und
  nichts ändern müssen, gilt wie bisher „(ohne Änderung)“. Zweiter Versuch als Tatsache: „Im ersten Versuch: kein Werkzeug-Aufruf und keine
  geänderte Datei.“
- Forge-Texte, die neue Chats erreichen, verlangen kein „## Fertig“ mehr (Etappen-Hinweis, Wiederholungs-Hinweis, Zeitlimit-Hinweis von verify,
  „Kein Prüfbefehl“, Modus-Hinweis, „Umsetzen“, set_tasks-Ausgabe, Kompilier-Hinweis). Die Erkennung von „## Fertig“ bleibt für alte Chats und
  für „Antwort zwischendurch“; deren Texte (`HARNESS_ZWISCHEN_*`) sind hier nicht angefasst.
- Modus-Hinweis: „[Harness] Modus: plan (nur lesen). Ändern, Befehle und verify sind gesperrt. Beantworte die Frage oder schreib einen
  nummerierten Plan.“ und „[Harness] Modus: auto. Du kannst wieder ändern und ausführen.“

### Systemprompt, Werkzeug-Texte, Titel-Zeile, Hinweis für alte Chats (`core/prompts/system.ts`, `core/prompts/prompt-start.ts`)
- Neuer Systemprompt (nur neue Chats; alte behalten ihren eingefrorenen Anfang Byte für Byte). Mit Stil-Satz, Etappen-Zeile und Titel-Regel
  höchstens 800 Token (Forges Schätzung). Er sagt: Was der Benutzer meint, entscheidet das Modell; eine Antwort ohne Werkzeug-Aufruf beendet
  den Zug; nachfragen nur, wenn ein Irrtum Daten oder viel Arbeit kosten würde. Weggefallen sind die Einordnung „Auftrag oder nicht“ (Regel 0),
  „lokales Modell – Urteil nicht verlässlich“, die nummerierten Regeln zum Prüfen (jetzt eine Zeile), das feste Abschlussformat mit
  „## Fertig“, der Satz zum Lese-Budget (das Budget selbst wirkt weiter als Hinweis nach N Lesungen) und der Etappen-Zwang („GENAU EINMAL“).
  Platzhalter: Prüfbefehl (Wortlaut wie bisher), Etappen-Zeile nur mit „Große Aufträge in Etappen“, Stil-Satz nur mit „Knapp und direkt
  arbeiten“ (ohne „rein technisch und“), `TITLE_RULE` unverändert, Regeldateien (globale FORGE.md, FORGE.md des Projekts, CLAUDE.md/AGENTS.md)
  an gleicher Stelle. Dahinter wie bisher und im Wortlaut unverändert: Wissensquellen-Satz mit Namen, Skill-Liste, weitere Ordner.
- Werkzeug-Texte: `ask_user` „Fragt den Benutzer etwas mit Auswahl (1–4 Fragen, je 2–4 Optionen; „Sonstiges“ ergänzt Forge).“,
  `set_tasks` „Teilt Größeres in Etappen, die Forge nacheinander aufruft (max. 12). Mit todo=true eine Liste zum Abhaken (status=done).“
  Das Handbuch fürs Modell (`docs/llm/arbeitsweise.md`, `werkzeuge.md`) ist mitgezogen.
- Alte Chats, einmal an der nächsten Nachricht (Schlüssel `regeln`; neue Chats haben ihn mit `REGELN_STAND` im Start-Stand): „[Harness] Neu: du
  entscheidest selbst, was der Benutzer meint und welche Werkzeuge du brauchst, auch bei Fragen; „## Fertig“ ist nicht mehr nötig – eine
  Antwort ohne Werkzeug-Aufruf beendet deinen Zug.“ (Der Halbsatz zum Lese-Budget aus dem Plan fehlt, weil das Budget vorerst bleibt.)
  War in einem alten Chat „Vor dem Auftrag nachschlagen“ aus, kommt dort einmal „Wissensquellen/Skills – seit Beginn dieser Unterhaltung neu
  hinzugekommen: …“; in allen anderen alten Chats gibt es keine Meldung zu Quellen und Skills.
- Titel-Zeile, einmal je Chat (Schlüssel `titel`): Steht zu Beginn eines Auftrags der Titel fest (`RunOptions.titelSteht`, aus der Sitzung:
  `titelStand` = `modell` oder `eigen`) und kennt der Chat die Titel-Regel (oder eine versteckte Titel-Frage), steht in der Zeile
  „[Harness] Neu: …“: „der Chat hat seinen Titel – er ist nur das Schild in der Chat-Liste; schreib von dir aus keinen <titel> mehr“.
  Sie kommt nur in dem Zustand, in dem ein Titel aus einer normalen Antwort ohnehin nie zählt (`mitModellTitel`, Weg `tag`); die versteckte
  Nachfrage und „Titel neu finden“ bleiben unberührt. Kein Titel-Code ist geändert (`title-tag.ts`, `title.ts`, `title-regeln.ts`,
  `title-woerter.ts`, `main/titel.ts`).
- Beide Hinweise stehen als Teil der einen Zeile „[Harness] Neu: …“ (mehrere Angaben mit „; “ getrennt), sind in der Anzeige unsichtbar,
  kommen nach dem Zusammenfassen noch einmal und nie im Prüfer-Fix-Lauf.

### Oberfläche, Handy, Einstellungen, Hilfe (`renderer/components/gedaechtnis/*`, `renderer/state/weiterbauen.ts`, `mobile/src/blatt/Punkt.tsx`, `main/sessions.ts`, `main/runs.ts`)
- **Seite „Gedächtnis“:** neuer Filter „Gebaut“ (`artVon` → `Gebaut` für `art: 'stand'`). Die Karte eines Arbeitsstands zeigt nur Tatsachen aus
  dem Eintrag (`standZeilen`: Stand, Zuletzt, Nicht abgeschlossen, Ort, Dateien, Offen, Start, Prüfung), die Herkunft („Aus „<Chat>““ bzw.
  „Chat gelöscht“ – der Eintrag bleibt, weil die Dateien bleiben) und die Knöpfe „Weiterbauen“, „Bearbeiten“, „Vergessen“. Arbeitsstände
  aus Chats ohne Ordner stehen in der eigenen Gruppe „Ohne Projektordner gebaut“, nicht unter „Überall“.
- **Schalter „In jedem Chat zeigen“** auf jeder anderen Karte (PC und App): setzt bzw. löscht `art: 'benutzer'` über `MEMORY_UPDATE`. Bei einem
  älteren Eintrag, den `klasse` nur am Zeichen „regel“ als Eintrag des Benutzers erkennt, fällt beim Ausschalten auch dieses Zeichen weg; zieht
  so ein Eintrag über „Gilt für“ in ein Projekt, bekommt er `art: 'benutzer'`, damit er einer bleibt. Die Zeile zeigt rechts „in jedem Chat“
  bzw. „passt nicht mehr hinein“ (`ohnePlatz`: zusammen höchstens `UEBERBLICK_BENUTZER_MAX` Zeichen je Ort).
- **Knopf „Weiterbauen“** (PC: `state/weiterbauen.ts`, App: `state/weiterbau.ts` und `ui/gehen.ts`): neuer Chat am Ort der Arbeit, am
  Eingabefeld hängt „Gedächtnis: <Titel>“. Beim Senden trägt `RUN_START` das freiwillige Feld `gedaechtnisEintrag` (Kennung); der Hauptprozess
  legt den Eintrag als Anhang bei (`gedaechtnisAnhang`, derselbe Text wie beim Nachlesen, `path: 'gedaechtnis:<id>'`). Er hängt an genau einer
  Nachricht. Projekt-Eintrag: Chat in diesem Ordner. Eintrag ohne Ordner: Chat ohne Ordner; `SESSION_CREATE` bekommt ebenfalls nur die Kennung
  und nimmt den vorhandenen Ordner `workspace/<Tag>` wieder (`arbeitsordnerVon`: nie ein Ordner außerhalb von `workspace/`; gibt es ihn nicht
  mehr, gilt der Ordner von heute). Es entsteht kein Projekt. Ein älterer PC überliest beide Felder, eine ältere App schickt sie nicht.
- **Texte:** unter der Liste „Jeder neue Chat bekommt eine kurze Übersicht: deine Einträge und was in seinem Ordner gebaut wurde. Alles andere
  findet das Modell über die Suche.“; „Erinnert“ im Chat: „Vom Modell im Gedächtnis nachgelesen“; Fortschrittszeile `known_fix`: „Diese Meldung
  gab es hier schon“; Laufende `tools_refused`: „… obwohl eines deiner Stichwörter sie für diesen Auftrag sperrt.“
- **Einstellungen:** Nicht mehr gezeigt und nicht mehr gelesen, eine Ausgabe lang im Schema geduldet: `agent.autoLearn`,
  `agent.reflectionLearn`, `agent.reproFirst`, `agent.scout`, `knowledge.autoSearch`, `knowledge.autoSearchStrict`
  (`test/w74-einstellungen.test.tsx`, Liste `ENTFALLEN`; `docs/design/einstellungen-umzug.md` nennt sie „entfallen (Welle 85)“). Neue Hilfetexte
  für „Nachdenken anpassen“, „Tests schützen“, „Stichwörter erkennen“, „Bekannte Lösungen nennen“.
- **Hilfe „Stichwörter“ (PC und App):** nennt nur noch, was Forge ausführt: `@datei`, `#Name`, `github:owner/repo`, „Prüfbefehl: …“, eigene
  Stichwörter, /-Befehle. Dateinamen im Fließtext, „Wissen: Name“ und GitHub-Adressen stehen nicht mehr darin.
- **Bilder:** `npm run ui-shots -- <Ordner> --nur=gedaechtnis-gebaut,gedaechtnis-gebaut-hell,weiterbauen,weiterbauen-hell`.
- Tests: `test/w85-oberflaeche.test.tsx`, `mobile/test/w85-weiterbauen.test.ts`.

### Gegenprobe (Welle 85)

- **Knöpfe am Handy bleiben Befehle:** `OffeneNachricht.fortsetzen` merkt sich „Weitermachen“ bzw. „Anders versuchen“. Kam der Knopfdruck
  nicht am PC an, schickt „Noch einmal senden“ das Feld wieder mit; nach einem Stopp vor der Zustellung wandert der Text nicht ins
  Eingabefeld (dort wäre er nur noch ein getipptes Wort). Test: `mobile/test/w85-knopf-neu-senden.test.ts`.
- **Echter alter Chat:** `test/fixtures/w85-alter-chat.json` ist ein Chat, den der Code vor Welle 85 (Stand 376aa31) geschrieben hat:
  Verlauf, eingefrorener Anfang, letzte Anfrage, Gedächtnis-Ordner; erfundene Daten, Pfade als `@@CWD@@`/`@@DATEN@@`.
  `test/w85-alter-chat-echt.test.ts` setzt ihn mit dem heutigen Code fort: Systemprompt, Werkzeugliste und jede alte Nachricht kommen
  Zeichen für Zeichen wieder, Neues hängt nur hinten an; der alte Gedächtnis-Ordner bleibt beim Laden und nach einem Auftrag Datei für Datei gleich.
- **Wörter tauschen:** `test/w85-gegenprobe-tausch.test.ts` schickt 22 Sätze mit allem eingeschaltet (Gedächtnis mit passenden Wörtern,
  Wissensquelle, Etappen, Gegenlesen, Titel) als erste und als spätere Nachricht: die Anfrage ist bis auf den Satz selbst gleich.
- **Mitten im Auftrag:** „Antwort zwischendurch“ (3.18a) deutet die Nachricht ebenfalls nicht mehr; `willAufhoeren` und `HARNESS_ZWISCHEN_STOPP` gibt es nicht mehr. Dort bleibt `## Fertig` das
  Zeichen des Modells für das Ende, weil eine Antwort ohne Werkzeug-Aufruf sonst „geht weiter“ heißt. `sagtZu` liest nur die Antwort des Modells, nie die Worte des Benutzers.

## Welle 91 – Etappen-Karte am Eingabefeld

- **Karte:** Solange ein Auftrag läuft, sitzt über dem Eingabefeld eine Karte (PC `components/eingabe/Etappen.tsx`, `.stg` in
  `styles/composer.css`; App `screens/Eingabe.tsx`, `.ek` in `mobile/src/styles/app.css`): etwas schmaler als das Feld, oben rund, der
  untere Rand liegt unter dem Feld. Sie ist das letzte Stück vor dem Feld, hinter Hinweis, Karten und wartenden Nachrichten.
  Kopf: je Etappe ein Balken (bis 12), Titel der laufenden Etappe, „2 von 4“, Pfeil; aufgeklappt steht dort „Etappen“.
  Liste: Haken (fertig), Ring in der Signalfarbe (läuft), leerer Kreis (offen), Kreuz (gescheitert), Verbindungslinie, rechts die Zahl
  der Dateien, wenn bekannt. Fuß: „Arbeitet seit …“ und „In den Hintergrund“ (App zusätzlich „Anhalten“). Ohne Etappen ist die Karte am
  PC die flache Zeile („Arbeitet seit …“, „Wartet auf dich“, Warteschlange, „Antworten“, „Rückgängig“); in der App gibt es sie dann nicht.
- **Welche Etappe läuft (nur Anzeige):** `etappenStand` (`src/renderer/src/lib/etappen.ts`, von PC und App benutzt). Meldet das Modell
  keine Etappe als `running`, gilt während des Auftrags die erste offene als die laufende; die Daten bleiben unverändert. Wartet der
  Auftrag auf den Benutzer oder steht er in der Schlange, gilt keine als laufend, und eine gemeldete steht (`.steht`).
- **Bewegung:** Falten über `grid-template-rows`, Pfeil über `transform`. Der Ring dreht im Takt der Lebenszeichen (3.x „Ruhe“,
  `html[data-viertel]`, App: `data-v` an der Karte): alle halbe Sekunde eine Vierteldrehung als kurze Bewegung (0,18 s, nur `transform`),
  keine endlose Animation. Ist das Fenster verdeckt, steht der Takt; „Animationen“ aus und `prefers-reduced-motion` schalten die Bewegung ab.
  Die Uhr schreibt wie bisher am React-Baum vorbei und läuft im Fuß nur aufgeklappt.
- **Gegenprobe:** Abstände wie im Entwurf (Kopf 44 px, Zeilen 34 px, Fuß mit 36 px hohem Knopf; aufgeklappt mit vier Etappen 254 px).
  Der Griff zum Höherziehen des Felds ragt mit Karte nicht mehr über das Feld (`.stg + .box .griff.oben`), sonst läge er auf den unteren
  7 px des Kopfs. App: Die Liste ist höchstens `clamp(66px, 100vh - 430px, 34vh)` hoch, damit der Kopf bei offener Tastatur sichtbar bleibt.
- Tests: `test/w91-etappen.test.tsx`, `test/w91-etappen-gegenprobe.test.tsx`, `mobile/test/w91-etappen.test.tsx`,
  `mobile/test/w91-etappen-gegenprobe.test.ts`.

## Welle 95 – Ein Gruß ist kein Auftrag

Anlass: In einem neuen Chat ohne Ordner stand nur „hi“. Das Modell las im Gedächtnis einen alten Arbeitsstand nach und baute daran weiter.
Forge deutet weiterhin kein Wort des Benutzers (keine Wortliste, keine Gruß-Erkennung, keine Sperre): „hi“ und „Mach an der Demo weiter“
ergeben dieselbe Anfrage bis auf den Satz. Geändert ist nur der Text, den Forge mitgibt; er gilt für neue Chats, bestehende behalten ihren
eingefrorenen Anfang und bekommen keinen Hinweis (`REGELN_STAND` bleibt `85`).
- **Systemprompt (`core/prompts/system.ts`):** statt „Nimm die naheliegendste Bedeutung und leg los.“ jetzt „Bittet er in diesem Chat um
  etwas, nimm die naheliegendste Bedeutung und leg los: …“ und dahinter „Gibt seine Nachricht keine Arbeit vor, antworte kurz und ohne
  Werkzeug.“; „Ist noch etwas zu tun“ heißt „Ist am Auftrag noch etwas zu tun“. Damit der Text unter 800 Token bleibt (Linux mit allen
  Zusätzen: 796, vorher 776; Windows 774, vorher 754; nach Teil B 788 bzw. 766), sind zwei Stellen bei gleichem Inhalt kürzer: der Harness-Absatz nennt „[Harness]“ einmal („Kontext …“,
  „Neu: …“, „Modus: …“), und die Zeile zu Probeprogrammen lautet „Eigene Probeprogramme und Testdateien gehören nach /tmp (Windows: %TEMP%)
  oder .forge/tmp/, nicht ins Projekt.“ Die Regel zum Nachfragen ist unverändert. Prompt-Dateien unter `test/fixtures/prompt-oberflaeche/`
  sind erneuert.
- **Überblick (`core/memory/uebersicht.ts`):** Die erste Zeile ist `UEBERBLICK_KOPF – UEBERBLICK_AUFTRAG`: „Früheres zum Nachschlagen, kein
  Auftrag: Was zu tun ist, sagt nur der Benutzer in diesem Chat. „Offen“ und „nicht abgeschlossen“ ist der Stand von damals.“ Die Zeile zum
  Nachlesen (Kennung, Suche) bleibt. Ein Arbeitsstand schreibt beim Nachlesen und im Anhang von „Weiterbauen“ (`eintragText`)
  „Damals nicht abgeschlossen (…)“ statt „Zuletzt nicht abgeschlossen (…)“ und „Damals offen: …“ statt „Offen: …“; alles andere (Ort,
  Dateien, Start, Prüfung) ist gleich. Gespeicherte Einträge werden nicht umgeschrieben.
- Tests: `test/w95-gruss.test.ts`; angepasst `test/w85-systemprompt.test.ts`, `test/w85-ueberblick.test.ts`, `test/w85-arbeitsstand.test.ts`,
  `test/w85-modell-zuerst.test.ts` (Überblick einmal je Chat 24 Token länger), `test/welle13c-abschluss.test.ts`, `test/welle20.test.ts`.
  Nicht am echten Modell gemessen.

### Welle 95 B – Neuer Chat beginnt schneller: der Anfang hängt nicht mehr vom Ordner ab

Befund (Code und Cache-Nachstellung `test/kv-sim.ts`): Der Systemprompt begann mit „… im Projekt {{cwd}}“, enthielt den Prüfbefehl und die
Regeln des Projekts. Qwen-Vorlagen schreiben die Werkzeugliste VOR den Systemprompt, Strata (`test/vorlagen/nemochonk.jinja`:
`[SYSTEM_PROMPT]…[AVAILABLE_TOOLS]…`) erst DANACH. Ein neuer Chat in einem anderen Ordner – auch „ohne Ordner“, dessen Arbeitsordner
`workspace/<Tag>` ein eigener Ordner ist – las bei Strata darum Systemprompt UND Werkzeugliste neu, bei Qwen den Systemprompt. Vorgewärmt
wurde der Anfang eines neuen Chats nur, während der Benutzer tippt (`RUN_PREWARM`); bei zwei Zeichen hilft das nicht.
- **Systemprompt (`buildSystemPrompt(extras, optionen)`):** beginnt mit „Du bist Forge, ein Coding-Agent ({{platform}}).“; die Zeile zum
  Prüfen lautet „- Ruf nach deiner letzten Änderung verify auf. …“. Er enthält nichts mehr, was vom Ordner abhängt; geblieben sind
  Plattform, Schalter (Etappen, Stil, Titel-Regel), globale Regeln (FORGE.md im Datenordner) und Wissensquellen/Skills. Zwei neue Chats mit
  gleichen Einstellungen beginnen Byte für Byte gleich (Systemprompt + Werkzeugliste). 788 Token (Linux, alle Zusätze), Windows 766.
- **Teil „Projekt“ (`buildProjektBlock`, `PROJEKT_KOPF`):** `[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:`, dann
  `Ordner: …`, `Prüfbefehl: …` (dieselben Sätze wie bisher, auch „kein Prüfbefehl – …“ und „ohne Prüfbefehl (so vom Benutzer gewählt) – …“)
  und die Blöcke „Weitere Ordner dieses Projekts …“, „Projektgedächtnis (FORGE.md – …; beachte es)“, „Projektregeln aus <Datei> (beachte
  sie)“ – Zeichen für Zeichen die Blöcke, die vorher im Systemprompt standen, in derselben Reihenfolge. Der Systemprompt sagt dazu:
  „„Projekt …“ gilt wie dieser Text; „Kontext …“ sind Angaben zum Nachschlagen, keine Aufträge; …“.
- **Wo er steht:** als eigene Nachricht direkt VOR der ersten Nachricht des Benutzers. Im gespeicherten Verlauf ist er ein Feld dieser
  Nachricht (`ChatMessage.vorab`, nur `role: 'user'`); `toOpenAiMessages` setzt ihn beim Senden davor. Die erste gespeicherte Nachricht
  bleibt also die des Benutzers (Titel, Suche, Abzweig, Zähler); angezeigt und exportiert wird der Teil nie, die Token-Schätzung zählt ihn
  mit. Zwei neue Chats im selben Ordner sind damit bis zum Ende des Teils gleich, in verschiedenen Ordnern bis zum Ende der Werkzeugliste.
- **Wann er geliefert wird (`ForgeAgent.run`, `hatProjekt`):** einmal je Chat mit dem ersten Auftrag (gemerkt an der Nachricht:
  `promptState.projekt` = Plattform + Ordner, dazu der Stand der Angaben darin, `projektStand`); im Prüfer-Fix-Lauf (frischer Kontext)
  immer; erneut, wenn der Chat den Ordner wechselt oder der Teil in dem Verlauf, den das Modell bekommt, nicht mehr steht (Knopf
  „Zusammenfassen“, Stand eines früheren Auftrags) – dann vor der Nachricht dieses Auftrags. Fasst ein Auftrag selbst zusammen, steht er in
  der Harness-Nachricht dahinter (Modus, „Neu“, Projekt, Kontext). Geliefert wird immer der Stand von jetzt; er gilt danach als bekannt,
  `promptChanges` meldet also nichts doppelt. Ändert sich später etwas (Prüfbefehl, CLAUDE.md, Ordner), kommt das wie seit Welle 72 einmal
  als `[Harness] Neu: …` bzw. als Block im Lauf-Kontext.
- **Vorwärmen:** Im leeren Chat schickt `prewarm` System, Teil „Projekt“ und den Platzhalter – die erste Nachricht setzt genau dort fort.
  Liegt der Anfang schon vom vorigen Chat auf dem Platz, meldet das Vorwärmen wie bisher `alreadyWarm` und sendet nichts.
- **Bestehende Chats:** Neue Chats tragen im Start-Stand `anfang: '95'` (`ANFANG_STAND`). Chats ohne den Schlüssel haben Ordner, Prüfbefehl
  und Regeln weiter in ihrem eingefrorenen Systemprompt, bekommen den Teil nie und lesen nichts neu ein. `PromptStart` ist unverändert
  (`v: 1`). Mit `agent.chatPromptFreeze` aus wird der Systemprompt wie bisher je Auftrag neu gebaut; ein geänderter Prüfbefehl kommt dann
  als `[Harness] Neu: …`, weil er nicht mehr im Systemprompt steht.
- **Messung (Nachstellung, zweiter neuer Chat, Nachricht „hi“, neu gelesene Token von rund 5.000 bzw. 5.300 je Anfrage):**

  | Lage der Werkzeugliste | anderer Ordner | anderer Ordner mit CLAUDE.md | ohne Ordner (anderer Arbeitsordner) | derselbe Ordner mit Regeln |
  |---|---|---|---|---|
  | vor dem Systemprompt (Qwen), vorher | 687 | 710 | 687 | 0 |
  | vor dem Systemprompt (Qwen), jetzt | 29 | 51 | 29 | 0 |
  | nach dem Systemprompt (Strata), vorher | 5.245 | 5.268 | 5.245 | 0 |
  | nach dem Systemprompt (Strata), jetzt | 17 | 39 | 17 | 0 |

  Erneut messen: `MESS_OUT=<Datei> npx vitest run test/w95-neuer-chat.test.ts`. Die Nachstellung rechnet Zeichen / 4; die echte
  Werkzeugliste hat rund 29.000 Zeichen.
  „Vorher“ ist in der Gegenprobe mit derselben Messung auf dem Stand von Welle 94 nachgemessen (Anfrage 4.986 bzw. 5.264 Token); die
  zuerst notierten Werte 739/757/739 und 5.297/5.315/5.297 (so auch in der Commit-Nachricht von Teil B) ließen sich nicht nachstellen.
- **Was bleibt:** Wissensquellen und Skills stehen weiter am Ende des Systemprompts. Hat ein Projekt eigene Skills, unterscheidet sich
  der Systemprompt dort weiter von dem anderer Ordner (bei Strata wird dann ab dieser Stelle samt Werkzeugliste neu gelesen). Vorlagen, die
  die Denkstufe ganz vorn schreiben, lesen bei anderer Stufe wie bisher alles neu. „Harness-Hinweise anzeigen“ zeigt den Teil „Projekt“
  nicht. Nicht am echten Modell gemessen (kein Modellserver in dieser Welle).
- Tests: `test/w95-neuer-chat.test.ts` (Messung beider Lagen, gleicher Anfang, einmal je Chat, Änderung im Chat, Fix-Lauf, Zusammenfassen im
  Auftrag und über den Knopf, Vorwärmen, alter Chat). Gegenprobe `test/w95-wege.test.ts`: Abzweig, Zurückspulen, Ordnerwechsel, Plan-Modus,
  Etappen, Zusammenfassen mitten im ersten Auftrag, Hintergrund-Aufgabe, „Prompt je Chat festhalten“ aus – der Teil steht jeweils genau
  einmal je Ordner im Kontext; ein alter Chat bekommt ihn auch auf diesen Wegen nicht. Sinngemäß angepasst: `test/w85-systemprompt.test.ts`, `test/w85-ueberblick.test.ts`,
  `test/w85-kein-wort.test.ts`, `test/w85-modell-zuerst.test.ts`, `test/w72a-angaben.test.ts`, `test/w72b-ein-platz.test.ts` (neuer Chat ohne
  Ordner: nichts mehr vorzuwärmen), `test/w74-ordner-lauf.test.ts`, `test/w78-wiederholung.test.ts`, `test/w88-prompt-oberflaeche.test.ts`
  samt Dateien, `test/welle14b-core.test.ts`, `test/welle20.test.ts`, `test/welle27-cache.test.ts`, `test/welle43-pruefbefehl.test.ts`,
  `test/stages.test.ts`, `test/e2e-mock.test.ts`, `test/e2e-electron.test.ts`, `test/forge-json-verify.test.ts`, `test/linux-port.test.ts`,
  `test/project-memory.test.ts` und die Aufrufe von `buildSystemPrompt` in weiteren Tests.

## Welle 96 – Sprechen statt tippen

Mikro-Knopf am Eingabefeld: sprechen, der Text steht danach im Feld, abgeschickt wird von Hand. Alles rechnet auf dem Prozessor dieses PCs,
die Grafikkarte bleibt dem Sprachmodell, die Aufnahme verlässt den PC nie. Ein Gesprächsmodus (zuhören, vorlesen) ist nicht Teil dieser
Welle; die Sprechpausen-Erkennung und der eigene Prozess sind so gebaut, dass er darauf aufsetzen kann.

- **Erkenner:** Parakeet TDT 0.6b v3 (int8) über die fertige Bibliothek sherpa-onnx 2.0.4 (`sherpa-onnx.node`, N-API; Forge ruft sie
  direkt, ohne die JavaScript-Hülle des Pakets) und Silero VAD. Deutsch, Englisch und gemischte Sätze erkennt das Modell selbst, eine
  Sprachwahl gibt es darum nicht. Vergleich der Kandidaten und Messungen: `scripts/sprache-messung/`.
- **Was geladen wird (`core/sprache.ts`, `SPRACH_DATEIEN`):** feste Liste mit Adresse, Größe und SHA-256 je Datei. Modell von
  huggingface.co (feste Revision), Bibliothek aus registry.npmjs.org (`sherpa-onnx-win-x64` bzw. `-linux-x64`, 2.0.4). Windows 683 MB,
  Linux 685 MB. Nur Windows und Linux auf x64; sonst sagt Forge, dass es die Spracherkennung dort nicht gibt.
- **Laden (`main/sprache-laden.ts`):** nur nach Klick auf „Laden“ (Karte am Eingabefeld oder Einstellungen); vorher geht keine Anfrage
  hinaus. In `<Datei>.teil` schreiben, Größe und SHA-256 prüfen, erst dann umbenennen. Abbruch oder „Anhalten“ lässt das Geladene liegen,
  „Weiter laden“ setzt mit `Range` fort (kann der Server das nicht: von vorn). Das `.tgz` der Bibliothek wird mit `zlib` und einem kleinen
  eigenen tar-Leser ausgepackt: nur die erwarteten Dateinamen, jede nochmals gegen Größe und SHA-256, kein Pfad aus dem Archiv wird
  benutzt. Fehler als Satz: kein Platz (vorab geprüft und `ENOSPC`), keine Verbindung, Server lehnt ab (429 eigens), Verbindung hängt
  (45 s ohne Daten oder ohne Antwort), Prüfsumme falsch (Datei verworfen), keine Schreibrechte.
  Ablage `<Datenordner>/sprache/` (`bib-win-x64/` bzw. `bib-linux-x64/`, `parakeet/`, `vad/`); gehört nicht zur Datensicherung
  (`BACKUP_DIRS`). Löschen in den Einstellungen, mit Größe. Diese Anfragen sind eine weitere Ausnahme zu „keine Cloud-Aufrufe“
  (CLAUDE.md Regel 5 nennt sie noch nicht; dort nachzutragen).
- **Eigener Prozess (`main/sprache-arbeiter.ts`, `core/sprache-erkenner.ts`, `main/sprache-wire.ts`):** Electron-`utilityProcess`
  „Forge Spracherkennung“, im Build `out/main/sprache-arbeiter.js`. Er entsteht erst mit der ersten Aufnahme (nie beim Start von Forge),
  lädt die Bibliothek mit vollem Pfad aus ihrem Ordner, hält das Modell im Speicher (rund 0,9 GB), endet nach 5 Minuten ohne Aufnahme
  (`SPRACH_LEERLAUF_MS`) und mit Forge. Verständigung nur über Nachrichten (`AnArbeiter`/`VomArbeiter`), kein Netzwerk-Dienst,
  `stdio: 'ignore'`. Vor dem ersten Start je Programmlauf hält Forge die Bibliothek gegen ihre Prüfsummen (`bibliothekOk`); ist sie
  verändert, wird sie entfernt und muss neu geladen werden. Stürzt der Arbeiter ab, endet die Aufnahme mit einer Meldung.
  Rechenfäden: `sprachKerne` = höchstens 2, nie mehr als die Hälfte der Kerne (gemessen: 1 Faden 0,141, 2 Fäden 0,077, 4 Fäden 0,086
  Rechenzeit je Sekunde Ton; mehr als zwei bringen nichts, der Rest bleibt dem Sprachmodell).
- **Ton:** Das Fenster nimmt mit `getUserMedia` und einem AudioWorklet auf (`renderer/public/sprache-worklet.js`, `lib/mikro.ts`):
  16 kHz, ein Kanal, Stücke von 100 ms, Pegelangleich an, Rauschfilter und Echo-Unterdrückung aus. Die Stücke gehen als Nachricht an
  den Hauptprozess (`sprache:ton`) und von dort an den Arbeiter. Ton liegt nur im Arbeitsspeicher: keine Datei, kein `MediaRecorder`,
  kein Protokoll. Der Arbeiter teilt an Sprechpausen (ab 0,4 s, längstes Stück 25 s) und erkennt Abschnitt für Abschnitt; so bleibt der
  Speicher auch bei Minuten langen Aufnahmen klein, und der Text erscheint schon beim Sprechen. Jeder Abschnitt bekommt 0,25 s Vorlauf
  aus einem Ringspeicher (`VORLAUF_SEK`): ohne ihn fehlte bei leisen Anfängen das erste Wort („Button soll grün sein“ statt „Der Button
  soll grün sein“, gemessen im echten Durchlauf).
- **Mikrofon-Freigabe (`main/sprache-rechte.ts`, `bewacheMikrofon`):** Die Sitzung des Forge-Fensters bekommt eine Regel: Das Recht
  „media“ gibt es nur für ein Fenster mit der Oberfläche von Forge, nur für den obersten Rahmen, nur für die eigene Seite und nur für Ton
  (nie Kamera). Andere Rechte dieser Sitzung bleiben wie bisher. Vorschau, Seite fürs Handy und Prüf-Fenster laufen in eigenen Sitzungen,
  die weiter alles ablehnen. Sperrt das System das Mikrofon, steht in der Hinweiszeile, wo man es einschaltet (Windows: „Datenschutz und
  Sicherheit“, „Mikrofon“; Knopf „Windows-Einstellungen öffnen“ → `ms-settings:privacy-microphone`).
- **Kanäle (`core/ipc-channels.ts`, nur lokale Fenster, nicht in `ALLOWED_CALLS`/`FORWARD_EVENTS` des Fernzugriffs):** `sprache:stand`,
  `sprache:laden`, `sprache:abbrechen`, `sprache:loeschen`, `sprache:start`, `sprache:ton` (send), `sprache:ende`, `sprache:mikro`,
  `sprache:mikroOeffnen`, Ereignis `sprache:ereignis` (`SprachEreignis`: Stand, Abschnitt, Ausfall, Beenden) nur an Forge-Fenster.
  Preload: `window.forge.sprache` (optional im Typ `ForgeApi`).
- **Oberfläche (`components/eingabe/Sprechen.tsx`, `state/sprache.ts`, `.sprech*` in `styles/composer.css`):**
  - Knopf „Sprechen“ (Symbol `mic`) zwischen Modell und „Senden“. Klick startet, zweiter Klick beendet; läuft eine Aufnahme, trägt er
    die Signalfarbe. Geht auch während eines Auftrags (der Text wird dann ein Hinweis an den laufenden Auftrag).
  - Während der Aufnahme stehen anstelle von „+“, Modus und Modell in derselben Zeile: Pegel (fünf Balken, nur `transform`), Zeit,
    das zuletzt Erkannte, „Verwerfen“, „Fertig“. Die Zeile wird nicht höher, „Senden“ bzw. „Stoppen“ bleiben. Der Pegel wird vom Ton
    getrieben (zehnmal je Sekunde, während das Modell rechnet zweimal), die Uhr schreibt am React-Baum vorbei; ohne Aufnahme läuft kein
    Zeitgeber. Esc verwirft; wer schon länger als 5 s gesprochen hat, kann das acht Sekunden lang zurücknehmen („Doch einsetzen“).
  - Danach kurz „Schreibt auf …“, dann wird der Text wie getippt an der Schreibmarke eingesetzt (`insertText`; Markiertes wird ersetzt,
    Abstände nach `sprachEinsatz`). Vorhandener Text bleibt, Strg Z nimmt das Eingesetzte in einem Schritt heraus. Nie wird von selbst
    abgeschickt. Ist nichts erkannt, steht ein Hinweis da statt leerem Text.
  - Erstes Mal: Karte über dem Feld „Spracherkennung laden? Einmalig rund 683 MB. Danach läuft alles auf deinem PC, deine Stimme
    verlässt ihn nie.“ mit „Laden“ und „Abbrechen“; beim Laden Fortschritt (Balken, „… von 683 MB“) und „Anhalten“, danach „Weiter
    laden“; Fehler in der Karte mit „Noch einmal versuchen“. Ist alles da, verschwindet die Karte mit einem Hinweis; die Aufnahme
    beginnt nicht von selbst.
  - Tastenkürzel `sprechen` (Standard Strg Umschalt Leertaste, einstellbar wie alle): antippen schaltet um, länger als 0,45 s gedrückt
    halten nimmt auf, bis man loslässt. Aus Einstellungen oder Gedächtnis heraus führt es zurück zum Chat.
- **Einstellungen → Allgemein → Erweitert → Sprechen (`components/einstellungen/Sprechen.tsx`):** „Mikrofon“ (Auswahl, „Ausprobieren“ zeigt den
  Pegel und schließt sich nach 20 s; die Wahl liegt im Fenster, nicht in `settings.json`, weil die Kennung nur auf diesem System gilt)
  und „Spracherkennung“ (geladen mit Größe und „Löschen“, sonst „Laden“ bzw. „Weiter laden“, Fortschritt, „Anhalten“; unter „Mehr“
  die Namensnennung: Parakeet von NVIDIA, CC-BY-4.0, sherpa-onnx, ONNX Runtime, Silero VAD).
- **Kleine Patches:** Die Hülle bleibt gleich (`node scripts/huelle.mjs` = `516ab4da5c178664`): keine neue Abhängigkeit, nichts in
  `build/` oder `electron-builder.yml`; der Arbeiter steckt wie der übrige Code in `app.asar`, Bibliothek und Modell liegen im
  Datenordner.
- **Handy-App:** kein Code geändert (die Tastatur hat ein Mikrofon). Die gemeinsame Liste „Was kann Forge?“ (`lib/features.ts`) hat den
  Eintrag „Sprechen statt tippen“ bekommen; die App zeigt ihn beim nächsten Bau mit dem Hinweis „am PC“.
- **Tests:** `test/w96-sprache-kern.test.ts` (Liste, Einsetzen, Erkenner und Arbeiter mit Schein-Bibliothek),
  `test/w96-sprache-laden.test.ts` (Laden gegen einen Dienst auf diesem PC), `test/w96-mikrofon-rechte.test.ts`,
  `test/w96-sprechen-ui.test.tsx` (Oberfläche mit Schein-Erkenner `state/mockSprache.ts` und Schein-Mikrofon); die Vorschau-Prüfung
  (`test/w74-vorschau-e2e.test.ts`) fragt zusätzlich nach dem Mikrofon. Echter Durchlauf mit echter Bibliothek und echtem Modell,
  Mikrofon aus einer Tondatei, nicht Teil der Testreihe: `node scripts/sprache-echt.mjs` (Probe `sprechen` in `main/e2e-sprechen.ts`).
- **Nie unsichtbar aufnehmen (Gegenprobe):** Eine Aufnahme läuft nur, solange man ihre Zeile sieht. Aus Einstellungen oder Gedächtnis
  gestartet, geht Forge zuerst zurück zum Chat. Wer während der Aufnahme Einstellungen oder Gedächtnis öffnet, beendet sie; der Text
  wartet im Eingabefeld, ein Hinweis sagt es. Wird das Fenster versteckt (Schließen ins Infofeld, Ereignis `beenden`), endet sie
  ebenso. Minimieren und ein Chatwechsel beenden sie nicht: Der Text kommt in das Feld, das man dann vor sich hat.
- **Ausfälle (Gegenprobe):** Wird das Mikrofon abgezogen (`ended` am Ton-Strom), endet die Aufnahme mit einem Satz, das bis dahin
  Gesagte steht im Feld. Fällt der Erkenner aus, während das Mikrofon noch aufgeht (Bibliothek lässt sich nicht laden), wird die
  Meldung nicht mehr verschluckt und das Mikrofon gleich wieder geschlossen. Die Meldung nennt den Grund des Systems in Klammern
  (`startFehlerText`, höchstens 200 Zeichen, ohne die von sherpa-onnx angehängte Einstellung).
- **Echt unter Windows (von Hand):** Job `sprache` in `.github/workflows/pruefung.yml` (nur mit dem Schalter „sprache“) baut, lädt mit dem echten Lader die
  rund 683 MB, prüft sie und lässt `scripts/sprache-probe.cjs` den Arbeiter als `utilityProcess` einen öffentlichen Testsatz erkennen
  (`test/w96-sprache-echt.test.ts`, läuft nur mit `FORGE_SPRACHE_ECHT=1`; unter Linux hier grün).
- **Offen, nur unter Windows prüfbar:** Laden der Windows-Bibliothek im `utilityProcess` (hier lief die Linux-Fassung), Verhalten von
  Virenscanner und SmartScreen bei den nachgeladenen DLLs, die Sperre des Mikrofons in den Windows-Datenschutz-Einstellungen, echte
  Mikrofone und echte Sprecher.
