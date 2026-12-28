# Renderer (React-UI), Zentraler Store, Smooth-Streaming & Helfer

> **Kern-Dateien:** `src/renderer/src/App.tsx`, `src/renderer/src/state/store.ts` (2479 Zeilen), `src/renderer/src/state/api.ts`, `src/renderer/src/state/mockApi.ts`, `src/renderer/src/components/*`, `src/renderer/src/lib/*`, `src/renderer/src/styles/*`.

---

## Zentraler State (`src/renderer/src/state/store.ts`)

Forge nutzt **keine** externe State-Bibliothek, sondern einen eigenen Store auf Basis von React 19 `useSyncExternalStore`:
- **`useStore(selector)`:** Re-rendert nur bei geändertem Selector-Ergebnis.
- **`bootstrap()`:** Lädt beim Start Settings, Sessions, Projects, ModelsInfo, ServerStatus, Memory, Knowledge, Runs, InterruptedRuns, AppInfo und abonniert alle IPC-Push-Events (`RUN_EVENT`, `RUN_LIST_CHANGED`, `SESSIONS_CHANGED`, `MEMORY_CHANGED`, `KNOWLEDGE_CHANGED`, `SERVER_STATUS_CHANGED`, `LLM_BUSY`, `KV_SLOT_DISPLACED`, `PRUEFER_CHANGED`, `BG_TASKS_CHANGED`, `UPDATE_STATUS_CHANGED`, `SETTINGS_CHANGED`, `APP_COMMAND`).
- **Butterweiches 60/120/240-Hz-Streaming (`store.ts` + `lib/stream-blocks.ts`, Welle 50/55/57):**
  - `bufferToken('content' | 'reasoning', text)` puffert eintreffende Token-Deltas.
  - `stepLiveTokens()` läuft im `requestAnimationFrame` über `StreamPacer` (PLL-Geschwindigkeitsregelung mit echter `dt`-Framezeit und geglättetem `estCps`, UTF-16-Surrogate-sicher via `sliceSafeUtf16`).
  - **Kritische Regel (Welle 55/57):** `getState()` und unbeteiligte `set()`-Aufrufe dürfen `applyPendingTokens()` **NICHT** aufrufen, sonst wird der Pacer ausgehebelt und Text poppt blockweise auf! Nur `flushLiveTokens()` (bei Runden-/Laufende) leert sofort.
- **`handleEvent(e: RunEvent)`:** Verarbeitet alle Core-Events (`token`, `reasoning`, `tool_call`, `tool_result`, `tool_delta`, `permission_request`, `ask_request`, `context`, `progress`, `wait_phase`, `tasks`, `notes`, `loop_guard`, `syntax`, `hook`, `steer`, `verify`, `done`, `error`).
- **Neben-Stores:** `state/templates.ts` (Vorlagen), `lib/flag.ts` (leichtgewichtige Dialog-Flags wie Funktionen/Neuigkeiten).
- **Mock-API (`state/api.ts`, `state/mockApi.ts`):** Wenn `window.forge` fehlt (z. B. reiner Browser-Dev oder UI-Tests), liefert `getApi()` den vollständigen Mock aus `mockApi.ts`.

---

## UI-Komponenten-Landkarte (`src/renderer/src/components/`)

### Hauptlayout & Chat
- **`App.tsx`:** 3-Zonen-Layout (Sidebar, Hauptbereich: Chat / Einstellungen / Gedächtnis, rechte SidePanels / PreviewPane) + globale Shortcuts (`state/actions.ts`, `lib/shortcuts.ts`), Modale (Settings, CommandPalette, Doctor, Features, News, Init, ProjectDelete).
- **`TitleBar.tsx`:** Rahmenlose Titelleiste, Modell-Dropdown + Aufwand-Flyout (`EffortFlyout`), Qualitätsprofil („Schnell“ / „Gründlich“), `UpdateButton`, `NewsZeichen` (Zeichen „Neuigkeiten“, Welle 78), Fensterknöpfe.
- **`Sidebar.tsx` & `SessionItem.tsx` & `ChatSearch.tsx`:** Neuer Chat, Volltextsuche, Projekt-Gruppen (Drag/Umbenennen/Löschen via `ProjectDeleteDialog`), Archiv, Diff-Badge (`+a / -r`), Status-Punkt, `ServerPill`.
- **`ChatView.tsx` (1180 L):** Nachrichtengruppierung (`groupMessages`: echte Modell-Zwischentexte bleiben voll sichtbar, nur stumme Tool-Züge werden in `StepGroup` gefaltet), `LiveAnswer` (stabiler `.md.md-live`-Container + `useLayoutEffect(onGrow)`), `WaitingLine`, `DoneCard`, `ContinueCard`, `PlanCard`, `NewChatBanner`, `JumpToEnd`.
- **`Composer.tsx` (863 L):** Mehrzeilige Eingabe, Modus-Dropdown (`auto`/`manual`/`accept_edits`/`plan`), Sandkasten-Schalter, Hintergrund-Start (`⚙ Hintergrund` / `↘ Hintergrund` während Lauf), Anhänge & Bilder (`AttachmentChips`, `PasteChips`, Drag&Drop via `lib/dropfiles.ts`), Popups (`SlashMenu`, `FileMention`, `EmojiMenu`, `TemplateMenu`), `SteerList` (Steuer-Nachrichten während Lauf bearbeiten/sofort/abbrechen), `ContextMeter`.
- **`Welcome.tsx`:** Leerbildschirm mit Three.js-Glut (`lib/ember.ts`), `HoloLogo`, `FolderChips`, `UsageCard`.

### Werkzeuge, Karten & Seitenpanels
- **`ToolCard.tsx` & `CodeLive.tsx` & `ExactText.tsx`:** Einklappbare Tool-Karten, Spezialdarstellung für `search_docs` (klickbare Trefferliste) und `use_skill` (Markdown), bytegenaue Ausgabe (`ExactPre` + `CopyRawButton`).
- **`AskCard.tsx`:** Einheitliche Auswahl-Karte für `ask_user`, Schiedsrichter-Fragen (`mehrdeutig`) und Schleifen-Bremse (`lib/ask-cards.ts`).
- **`PrueferCard.tsx` & `PrueferTests.tsx`:** Fortschritt & kompakter Vertrauensbericht des unabhängigen Prüfers, weg-x-bare Fehler-Hinweise (`isStalePrueferNotice`).
- **`BgTasksBar.tsx`:** Kompakte Leiste für laufende/pausierte/fertige Hintergrundaufgaben.
- **`ChangesPanel.tsx` (896 L) & `SidePanels.tsx` & `PreviewPane.tsx`:** Rechte Panels (Terminal, Web, Dateien, Änderungen mit Diff/Hunk-Revert/Undo/Git-Commit/Sandkasten-Apply) + Dateivorschau inkl. HTML-Live-Vorschau (`lib/htmlpreview.ts`).
- **`TaskList.tsx`, `LoopBrake.tsx`, `MessageActions.tsx`, `FileContextMenu.tsx`, `VerifyPromptCard.tsx`, `HooksPromptCard.tsx`, `ContextMeter.tsx`:** Etappen/Todo-Karten, Hover-Aktionen (Bearbeiten/Fork/Rewind/Regenerieren), Rechtsklick-Dateimenü, Kontext-Ring & Cache-Diagnose-Dialog.

### Einstellungen, Gedächtnis & Diagnose
- **`einstellungen/felder.ts`:** EINE Liste aller Einstellungen (Seite, Abschnitt, Name, Hilfetext, Suchwörter). `Einstellungen.tsx` zeichnet daraus die sechs Seiten samt Suche, `Zeilen.tsx` die Zeilen (Schalter, Zahl, Text, Auswahl), `Bloecke.tsx` alles mit mehreren Bedienelementen, `Handy.tsx` das Koppeln. Gespeichert wird sofort über `state/einstellungen.ts` (`setzeWerte`, `zuruecksetzen`).
- **`gedaechtnis/*`:** Seite „Gedächtnis“ mit Gemerkt, Regeln und Quellen. `daten.ts` gliedert (rein, testbar), `Liste.tsx` zeichnet nur den sichtbaren Teil (tausende Einträge), `Karte.tsx` ist ein aufgeklappter Eintrag, auch unter „Gemerkt“ im Chat.
- **`UsageView.tsx`, `DoctorDialog.tsx`, `CommandPalette.tsx`, `FeaturesDialog.tsx`, `KeywordHelp.tsx`, `ShortcutsHelp.tsx`, `InitDialog.tsx`, `OrphanNotice.tsx`:** Nutzungsstatistik, Doktor-Ampel, `Strg+K`-Palette, Hilfe-Dialoge.
- **`NewsButton.tsx` (Welle 78):** Fenster „Forge ist aktualisiert“. `NewsHost` entscheidet 450 ms nach dem Start (versteckt: beim Sichtbarwerden) mit `newsStart` und `stoert()`, ob es einmal von selbst aufgeht; sonst zeigt
  `NewsZeichen` (in `TitleBar.tsx`) nur das Zeichen. `openNews(true)` = zum Nachlesen (Einstellungen, Palette). Die Regeln stehen ohne Oberfläche in `core/neuigkeiten.ts`. `Dialog` kennt dafür `zeichen` (Logo im Kopf) und
  `geht` (schon geschlossen, verblasst nur noch).

---

## Reine UI-Helfer (`src/renderer/src/lib/`)

Wichtige testbare (DOM-/React-freie) Logik-Module:
- `markdown.ts` (`renderMarkdownCached`, `renderMarkdownLiveTail`, `linkifyCodePaths`, `emojiMarkedExtension`)
- `stream-blocks.ts` (`StreamPacer`, `splitLiveMarkdownBlocks`, `sliceSafeUtf16`)
- `commands.ts` (`parseSlashCommand`, `@datei`-Mentions), `palette.ts`, `shortcuts.ts`, `history.ts`
- `waitphases.ts` (identische Kopie in `mobile/`), `trust.ts` (identische Kopie in `mobile/`), `codeview.ts` (identische Kopie in `mobile/`), `titlereveal.ts` (identische Kopie in `mobile/`), `features.ts` (direkt von `mobile/` importiert)
- `framegate.ts` (WebGL-FPS-Bremse bei aktivem LLM), `motion.ts`, `motionfx.ts`, `gsapfx.ts`, `aurora.ts`, `holo.ts`, `autoscroll.ts`
- **Styles (`src/renderer/src/styles/`):** `app.css` (Haupt-Theme `#15141c` – gleicher Wert als Startfarbe in `src/main/index.ts` und `index.html`, Layout, Komponenten), `polish.css` (Live-Markdown, Streaming, Feinschliff), `holo.css` (Holo-Logo).
