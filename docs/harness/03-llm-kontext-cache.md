# LLM-Client, KV-Cache, Engine-Info & Kontext-Management

> **Module:** `src/core/llm/*`, `src/core/context/*`, `src/main/chat-slots.ts`, `src/main/compressed-views.ts`, `src/main/engine-info.ts`.

---

## OpenAI-Streaming-Client (`src/core/llm/openai-client.ts`)

Spricht mit dem lokalen OpenAI-kompatiblen Server (Standard: `llama-swap` auf `127.0.0.1:8080`, `POST /v1/chat/completions`, SSE-Streaming).
- **Zwei-Phasen-Watchdog (`LLM_WATCHDOG`):** Getrennte Timeouts für Prompt-Einlesen (`return_progress` von llama.cpp) und Token-Generierung; Retry mit Backoff (`LLM_RETRY`, `retryDelayMs`).
- **Denkaufwand & Modellfamilien (`llm/model-caps.ts`):**
  - `modelFamily(modelId, setting)` unterscheidet `'default'` (z. B. `Qwen3.8-27B-lokal`, Architektur `qwen35`) und `'qwen4'` (hybride Modelle, `isHybridModel`, `HYBRID_CHECKPOINT_STEP`).
  - Nur für Qwen 3.x und Qwen 4 (`istQwen`): `wireEffort` übersetzt `EffortChoice` (`off`/`low`/`medium`/`high`/`xhigh`) in das passende Request-Feld (`reasoning_effort` / `enable_thinking` / `chat_template_kwargs`), damit kein unnötiger Cache-Miss entsteht.
- **Modell-Profil (Welle 78, `llm/modell-profil.ts`, `llm/vorlage.ts`, `main/modell-profile.ts`):** Für alle anderen Modelle liest Forge die Chat-Vorlage aus `/props`, rendert sie örtlich (eigener Thread mit Grenzen) und schickt nur, was sie belegt versteht (`sendeplan`). Welche Stufen es gibt, sagt zuerst die Modell-Liste (Welle 81, `llm/modell-liste.ts`, `metadata` in der llama-swap-Konfiguration), sonst die Vorlage (`denkbild`). Neues Modell, dessen Vorlage ihre Stufen nicht nennt: Eintrag in die Liste, nichts im Code; Vorlage nach `test/vorlagen/` legen, Fall in `test/w81-stufen.test.ts`.
- **Bilder (`llm/images.ts`, `main/images.ts`):** Bei Vision-Modellen (`visionCapable`) werden angehängte Bilder als `data:`-URLs aus `<dataDir>/attachments/` geladen (In-Memory-Cache `IMAGE_CACHE_MAX_BYTES`); bei Nicht-Vision-Modellen ersetzt `imagePlaceholder` sie durch Text.
- **Tool-Call-Fallback (`llm/toolcall-parser.ts`):** `parseToolCallsFromText` erkennt `<tool_call><function=...>...</function></tool_call>`-Textblöcke, falls ein Modell Tool-Calls als Text statt strukturierter `tool_calls` ausgibt.
- **Tool-Delta-Throttle (`createToolDeltaThrottle`):** Drosselt UI-Updates während langer Tool-Argument-Streams (`TOOL_DELTA_THROTTLE_MS`), extrahiert frühzeitig Ziel-Dateipfade (`pendingPathFromArgs`) für Live-Anzeige.
- **Ehrliche Wartezeile (`llm/wait-watch.ts`):** Solange noch kein `prompt_progress` kam, fragt `watchWait` rein lesend `/running` und `/slots` ab und meldet den echten Zustand (`model_loading`, `server_busy`, `slot_check`, `prompt`, `retry`).

---

## KV-Cache-Diagnose & Slot-Verwaltung (`llm/kvcache.ts`, `main/chat-slots.ts`)

Da `llama.cpp` mit `--parallel 1` (ein einziger KV-Cache-Slot) läuft, überwacht Forge jede Runde genau:
- **`kvcache.ts`:**
  - Zerlegt jeden gesendeten Request in Segmente (`promptSegments`: System, Tools, History, RunContext, User) und vergleicht ihn mit dem letzten Request auf dem Slot (`comparePrompts`).
  - Wertet `timings` aus der Server-Antwort aus (`parseTimings`: `cache_n`, `prompt_n`, `predicted_n`, `prompt_ms`, `predicted_ms`).
  - Meldet Slot-Verdrängung (`onSlotChange` → IPC `KV_SLOT_DISPLACED`), wenn ein Nebenaufruf (Prüfer, Lernen, anderer Chat) den Slot überschrieben hat.
  - Speichert bis zu `CACHE_HISTORY_MAX = 20` Runden (`CacheRound`) für den Kontext-Dialog (`ContextMeter.tsx`).
- **Titel-Nachfrage (Welle 74):** nur angehängt, bleibt byte-gleich im Verlauf (`ChatMessage.hidden`), rund 70 neue Tokens. `onlyAppends(slot, segs)` prüft vorher, dass der Platz genau diesen Verlauf hält; sonst wird nicht gefragt.
  Hängt der Server: Ende nach 20 s, bei wartendem Auftrag nach 3 s; Fehler zählen als einer von drei Versuchen.
  Beweis: `test/w74-titel-lauf.test.ts` (`nichtsNeuGelesen`: jede Anfrage beginnt mit der vorigen).
- **`main/chat-slots.ts` (`ChatSlotCache`):**
  - Falls der Server `--slot-save-path` unterstützt, sichert/lädt Forge den KV-Cache beim Chatwechsel (und beim Beenden via `saveChatSlotOnQuit`), um teures Neu-Einlesen bei Chat-Wechseln A → B → A zu vermeiden.
- **`llm/engine.ts` & `main/engine-info.ts`:**
  - Liest echte Server-Parameter aus `GET /running` (llama-swap `cmd`) und `GET /props` (`n_ctx`, Architektur `archFromProps`, Vision `visionFromProps`, `preserveReasoningFromProps`, Chat-Vorlage `vorlageFromProps`, Vorgaben `samplingFromProps`, `cache_ram` / RAM-Fit `learnRamFit`).
  - Merkt sich zuletzt bekannte Werte und das Modell-Profil je Plattform+Modell in `<dataDir>/engine-info.json`, damit Kaltstarts sofort sinnvolle Limits kennen.

---

## Kontext-Management & Kompression (`src/core/context/`)

| Datei | Aufgabe & wichtige Exporte |
|---|---|
| `context/tokens.ts` | Schnelle Token-Schätzung (`estimateTokens`, `estimateMessageTokens`, `estimateMessagesTokens`). |
| `context/compressor.ts` | Zweistufige Kompression: (1) `dropToolOutputs` ersetzt alte Tool-Ausgaben (älter als `KEEP_TOOL_ROUNDS`), `read_file`-Ausgaben werden auf ihren **Umriss** (`readFileOutline`) geschrumpft statt komplett gelöscht; `withoutImages` entfernt alte Bilder. (2) `summarize` fasst alte Nachrichten per LLM-Aufruf zusammen (`SUMMARY_PREFIX`, `SUMMARY_TASK_LABEL` bewahrt die Original-Aufgabe). `mergeCompressed` führt Ergebnis sauber zusammen. |
| `main/compressed-views.ts` | Speichert `CompressedView` unter `<dataDir>/views/<sessionId>.json`, damit nach einem Neustart von Forge derselbe komprimierte Präfix gesendet wird (erhält KV-Cache!). |
| `context/read-ledger.ts` | `ReadLedger`: Buchführung darüber, welche Zeilenbereiche welcher Datei noch **ungekürzt** im Kontext stehen. Verhindert unnötiges Wieder-Einlesen (`READ_HINT_AT`, `READ_OUTLINE_AT`, `DEDUP_MIN_RUN`); bei Edits wird nur der betroffene Bereich invalidiert. |
| `context/outline.ts` | Regex-basierter Deklarations-Umriss (`outlineOf`, `outlineOfLines`, max `OUTLINE_MAX_LINES`) für TS/JS, C/C++, Python, Go, Rust, Java, C#, etc. |
| `context/repomap.ts` | `RepoMap` (`getRepoMap`, `markRepoFileDirty`, `repoMapBlock`): Projektweiter Symbolindex (ab `REPOMAP_MIN_FILES = 25` bis `REPOMAP_MAX_FILES = 4000`, max `REPOMAP_MAX_CHARS = 3000` im `runContext`). |
| `context/symbol-range.ts` | `findSymbolRange`: findet exakten Start..Ende-Zeilenbereich einer Funktion/Klasse/Struktur, damit `read_file` mit `symbol`-Parameter nicht raten muss. |

### Kontext-Schwellen (`src/core/types.ts`)

- `DEFAULT_CONTEXT_WINDOW = 77824` (Fallback, wenn Server `/props` keinen Wert liefert).
- `CONTEXT_RESERVE_TOKENS = 20000` (Reserve für Antwort + Thinking-Budget).
- `CONTEXT_WARN_GAP_TOKENS = 7000` (Gelb-Warnung im Kontext-Ring).
- `CONTEXT_NEW_CHAT_OVER_TOKENS = 2000` (Hinweis auf neuen Chat).
- Kompressionsschwelle konfigurierbar in `settings.agent.compressThresholdPct` (und `ContextLimits`).
