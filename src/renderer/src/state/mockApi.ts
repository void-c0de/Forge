// Mock von window.forge fuer die Entwicklung ohne Main-Prozess (npm run dev im Browser).
// Aktiv, wenn window.forge fehlt. Streamt Fake-Tokens, Tool-Karten, verify und Stats.
import { mockVorschau } from './mockVorschau'
import { mockSprache } from './mockSprache'
import { mitMesswerten, mockHintergrund } from './mockHintergrund'
import { RunTelemetryTracker } from '../../../core/telemetry'
import { DEMO_GEDAECHTNIS, demoAenderungen, demoBilder, demoChats, demoLauf, demoVergleich } from './mockSchritte'
import { DEMO_GELERNT, demoGelernt, mockProjectRules } from './mockGedaechtnis'
import { ZWISCHEN_AUFTRAG, ZwischenMock } from './mockZwischen'
import { LaufPuffer } from '../../../core/lauf-puffer'
import { mitWunsch } from '../../../core/zwischen'
import type {
  ChatMessage, ContextStats, ForgeApi, Mode, RunEvent, RunSummary, ServerStatus, Session, SessionSummary, Settings, ToolCall, MemoryPoint, KnowledgeSourceStatus, UpdateStatus
} from '../../../preload/api'
import { DEFAULT_SETTINGS } from '../../../preload/api'
import { mitStufenWahl } from '../../../core/effort'
import { contextLimits, TRASH_KEEP_MS, TRASH_PURGE_GRACE_MS, TRASH_UNDO_MS, CHAT_LAEUFT, type DoctorItem, type BackupPreview } from '../../../core/types'
import { fold, parseQuery } from '../../../core/search-terms'
import { pathStyleKey } from '../../../core/platform'
import { clampZoom } from '../../../core/ui-zoom'
import { formatAskAnswer, sanitizeAskAnswers } from '../../../core/ask'
import type { AskAnswer, AskQuestion, ProjectFolder } from '../../../core/types'
import { mockOrdner } from './mockOrdner'
import type { TitleChanged } from '../../../core/types'
import { autoTitle, isDefaultTitle, mitWorten, titleForSend } from '../../../core/title'
import { istLeererChat, neuZeit, zuletztGeschrieben } from '../../../core/chat-ordnung'
import { projektVon } from '../lib/leiste'
import { chatPlace, projectRootFor } from '../../../core/project-root'
import { ZUGANG_SATZ } from '../../../core/update-pause'

/** Welle 18: Zusammenfassung wie im Hauptprozess (archiviert, Diff-Zaehler, letzter Lauf). */
function mockSummary(s: Session): SessionSummary {
  let added = s.diffCarry?.added ?? 0
  let removed = s.diffCarry?.removed ?? 0
  let last: { status: RunSummary['status']; endedAt: number } | undefined
  for (const r of Object.values(s.runRecords ?? {})) {
    added += r.added; removed += r.removed
    if (!last || r.endedAt >= last.endedAt) last = { status: r.status, endedAt: r.endedAt }
  }
  return {
    id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, createdAt: s.createdAt, lastUserAt: zuletztGeschrieben(s), tags: s.tags, pinned: s.pinned, parentId: s.parentId, messageCount: s.messages.length,
    ...(s.titleManual ? { titleManual: true } : {}), ...(typeof s.project === 'string' ? { project: s.project } : {}),
    ...(s.noFolder ? { noFolder: true } : {}), ...(s.archived ? { archived: true } : {}), ...(added || removed ? { diff: { added, removed } } : {}), ...(last ? { lastRun: last } : {})
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const uuid = (): string => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(16).slice(2))

const DEMO_CWD = 'C:\\Users\\demo\\Projekte\\beispiel'
/** Mock des neutralen Arbeitsordners fuer "Kein Ordner" (Main: <Forge-Daten>/workspace/<JJJJ-MM-TT>). */
let gemerkteBefehle: { cwd: string; command: string; at: number }[] = []

/** Welle 91: laufendes Zusammenfassen im Mock je Chat (true = soll abbrechen). */
const mockKuerzt = new Map<string, boolean>()

export function mockWorkspaceDir(now: Date = new Date()): string {
  const p2 = (n: number): string => String(n).padStart(2, '0')
  return `C:\\Users\\demo\\AppData\\Roaming\\Forge\\workspace\\${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`
}

/** Welle 85: zwei erfundene Arbeitsstände für die Ansicht im Browser - einer im Projekt, einer ohne Ordner aus einem gelöschten Chat. */
function demoGebaut(cwd: string): MemoryPoint[] {
  const vor = (tage: number): number => Date.now() - tage * 86_400_000
  return [
    { id: 'bbbbbb01', title: 'Wetter-Verlauf: Stunden richtig zählen', body: '', tags: [], links: [], project: cwd, createdAt: vor(3), updatedAt: vor(1), uses: 0, sessionId: 'demo-zeitumstellung', art: 'stand',
      stand: { auto: true, dateien: ['src/verlauf.ts', 'src/verlauf.test.ts', 'src/zeit.ts'], ergebnisse: [{ am: vor(1), text: 'Der Verlauf zählt jetzt echte Stunden in der Zeitzone des Ortes. Der Test für den März ist grün.', n: 3 }], start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true }, offen: ['Test für den 25. Oktober'] } },
    { id: 'bbbbbb02', title: 'Café-Webseite bauen', body: '', tags: [], links: [], project: null, createdAt: vor(6), updatedAt: vor(5), uses: 0, sessionId: 'demo-geloescht', art: 'stand',
      stand: { auto: true, ohneOrdner: true, ort: 'C:\\Forge-Daten\\workspace\\2026-12-26\\cafe', dateien: ['index.html', 'stil.css', 'karte.html'], ergebnisse: [{ am: vor(5), text: 'Startseite und Speisekarte fertig, Kontaktformular noch ohne Versand.', n: 3 }], ende: 'abgebrochen' } }
  ]
}

const DEMO_MEMORY: MemoryPoint[] = (() => {
  const t = Date.now()
  const mk = (id: string, title: string, body: string, tags: string[], links: string[], ago: number, project: string | null = DEMO_CWD): MemoryPoint =>
    ({ id, title, body, tags, links, project, createdAt: t - ago, updatedAt: t - ago, uses: Math.floor(ago / 86400000) % 5 })
  return [
    mk('a1b2c3d4', 'Diagramm: Achse beginnt nicht immer bei 0', 'Bei Temperaturen den kleinsten Wert abrunden, sonst klebt die Linie oben.', ['diagramm', 'svg'], ['b2c3d4e5'], 3 * 86400000),
    mk('b2c3d4e5', 'SVG: Breite aus dem Behälter lesen', 'ResizeObserver am Rahmen statt window.resize, sonst springt das Diagramm beim Einklappen.', ['svg', 'typescript'], ['a1b2c3d4', 'c3d4e5f6'], 2 * 86400000),
    mk('c3d4e5f6', 'Bauen mit npm run build', 'Der Ordner dist wird dabei neu angelegt; eigene Dateien darin gehen verloren.', ['bauen'], ['b2c3d4e5'], 86400000),
    mk('d4e5f6a7', 'Tests: Wetterdienst nie wirklich fragen', 'Antworten liegen als JSON in test/daten; fetch wird je Test ersetzt und danach zurückgesetzt.', ['tests', 'typescript'], ['e5f6a7b8'], 5 * 3600000, null),
    mk('e5f6a7b8', 'Farben nur über CSS-Variablen', 'Feste Farbwerte brechen im dunklen Aussehen.', ['css', 'typescript'], ['d4e5f6a7'], 2 * 3600000, null),
    mk('f6a7b8c9', 'Prüfbefehl ohne Überwachung starten', 'Im Überwachungsmodus endet der Testlauf nie; der Befehl braucht den einmaligen Durchgang.', ['tests', 'bauen'], [], 40 * 60000),
    mk('a7b8c9d0', 'Symbole gesammelt laden', 'Eine Datei mit allen Wettersymbolen lädt schneller als vierzig einzelne.', ['svg', 'bauen'], ['c3d4e5f6'], 9 * 86400000),
    mk('b8c9d0e1', 'Einheiten erst beim Anzeigen umrechnen', 'Gerechnet wird immer in Grad Celsius und Metern je Sekunde.', ['diagramm', 'einheiten'], ['a1b2c3d4'], 12 * 86400000),
    mk('c9d0e1f2', 'Wind: Richtung ist, woher er kommt', 'Der Pfeil muss also um 180 Grad gedreht werden.', ['diagramm', 'einheiten'], ['b2c3d4e5'], 20 * 86400000),
    mk('d0e1f2a3', 'Eingaben vor dem Einsetzen maskieren', 'Ortsnamen kommen aus dem Netz: textContent statt innerHTML.', ['sicherheit', 'css'], ['e5f6a7b8'], 6 * 86400000, null),
    mk('e1f2a3b4', 'TypeScript: Antworten des Dienstes erst prüfen', 'Felder können fehlen; ein kleiner Prüfer am Rand spart viele Abfragen weiter innen.', ['typescript'], ['d4e5f6a7'], 4 * 86400000, null),
    mk('f2a3b4c5', 'Uhr in Tests anhalten', 'Mit fester Uhrzeit fallen Fehler um Mitternacht auf und nicht erst nachts.', ['tests'], ['d4e5f6a7', 'f6a7b8c9'], 30 * 86400000, null),
    mk('a3b4c5d6', 'Ortssuche: erst nach 300 ms fragen', 'Sonst geht für jeden Buchstaben eine eigene Anfrage hinaus.', ['netz', 'eingabe'], ['b4c5d6e7'], 15 * 86400000, null),
    mk('b4c5d6e7', 'Letzte Vorhersage aufheben', 'Ohne Netz zeigt die Seite den alten Stand mit Uhrzeit statt einer leeren Fläche.', ['netz', 'eingabe'], ['a3b4c5d6'], 8 * 86400000, null),
    mk('c5d6e7f8', 'Regex: Gruppen beim Namen nennen', 'Benannte Gruppen bleiben lesbar, auch wenn später eine dazukommt.', ['typescript', 'eingabe'], [], 25 * 86400000, null),
    mk('d6e7f8a9', 'Größe der Seite nach dem Bauen ansehen', 'Über 200 KB ist meist eine Bibliothek zu viel dabei.', ['bauen'], ['c3d4e5f6', 'a7b8c9d0'], 3600000),
    mk('e7f8a9b0', 'Bewegung abschalten, wenn das System es wünscht', 'prefers-reduced-motion gilt auch für das Einblenden der Linie.', ['css'], ['d0e1f2a3'], 40 * 86400000, null)
  ]
})()

const demoFiles: Record<string, string> = {
  'README.md': '# Beispielprojekt\n\nDies ist eine **Mock-Datei** fuer die Vorschau.\n\n- Punkt eins\n- Punkt zwei\n\n```ts\nexport const x = 1\n```\n',
  'src/index.ts': "import { add } from './math'\n\nexport function main(): void {\n  console.log(add(1, 2))\n}\n\nmain()\n",
  'src/math.ts': 'export function add(a: number, b: number): number {\n  return a + b\n}\n',
  'package.json': '{\n  "name": "beispiel",\n  "scripts": { "test": "vitest run", "build": "tsc" }\n}\n'
}

export function createMockApi(): ForgeApi {
  let settings: Settings = structuredClone(DEFAULT_SETTINGS)
  const sessions = new Map<string, Session>()
  const titelHoerer = new Set<(e: TitleChanged) => void>()
  const geloeschteProjekte = new Set<string>()
  const projektWeg = (p: string): boolean => geloeschteProjekte.has(pathStyleKey(p)) && !projects.some((x) => pathStyleKey(x) === pathStyleKey(p))
  const trashed = new Map<string, { s: Session; at: number; bis: number; timer?: ReturnType<typeof setTimeout> }>() // Welle 18: Papierkorb (timer: nur fuer „Rückgängig“, Welle 83)
  const runs: RunSummary[] = []
  const eventSubs = new Set<(e: RunEvent) => void>()
  const listSubs = new Set<(r: RunSummary[]) => void>()
  const aborted = new Set<string>()
  const pendingPermissions = new Map<string, (allow: boolean) => void>()
  // Welle 21: offene Rueckfragen (ask_user) im Mock
  const pendingAsks = new Map<string, { res: (a: AskAnswer[] | null) => void; questions: AskQuestion[] }>()
  const askSubs = new Set<(p: { runId: string; askId: string }) => void>()
  const projects = [DEMO_CWD, 'C:\\Users\\demo\\Projekte\\forge']
  const ordner = mockOrdner({ projects, names: () => settings.ui.projectNames ?? {}, session: (id) => sessions.get(id),
    benenne: (path, name) => { const n = { ...(settings.ui.projectNames ?? {}) }; if (name) n[path] = name; else delete n[path]; settings.ui.projectNames = n } })
  // Welle 2 Mock-Zustand
  let maximized = false
  const maxSubs = new Set<(m: boolean) => void>()
  let keepAwake = false
  let mockGlobalRules = '' // Welle 14 Teil 2: globale FORGE.md (nur im Speicher)
  const knowledgeSources: KnowledgeSourceStatus[] = [
    { id: 'k1', name: 'SDK-Header', path: 'C:\\SDK\\include', enabled: true, provider: 'local', files: 128, chunks: 2140, indexedAt: Date.now() - 3600_000 },
    { id: 'k2', name: 'docs', path: `${DEMO_CWD}\\docs`, enabled: true, provider: 'local', files: 12, chunks: 96, indexedAt: Date.now() - 86400_000 },
    { id: 'k3', name: 'Alte Doku', path: 'D:\\Archiv\\doku', enabled: false, provider: 'local', files: 0, chunks: 0, indexedAt: null, error: 'Ordner nicht gefunden: D:\\Archiv\\doku' }
  ]
  const knowledgeSubs = new Set<(s: KnowledgeSourceStatus[]) => void>()
  const emitKnowledge = (): void => knowledgeSubs.forEach((cb) => cb(structuredClone(knowledgeSources)))
  /** Indizieren simulieren: erst indexing=true melden, nach kurzer Zeit Zaehler setzen. */
  async function fakeIndex(ids: string[]): Promise<void> {
    for (const id of ids) { const st = knowledgeSources.find((x) => x.id === id); if (st && !st.error) st.indexing = true }
    emitKnowledge()
    await sleep(1200)
    for (const id of ids) {
      const st = knowledgeSources.find((x) => x.id === id)
      if (!st || st.error) continue
      st.indexing = false; st.indexedAt = Date.now(); st.files = st.files || 42; st.chunks = st.chunks || 310
    }
    emitKnowledge()
  }
  const DEMO_SKILL_MD: Record<string, string> = {
    'cmake-release': '# Release-Build mit CMake\n\n1. Konfigurieren: `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release`\n2. Bauen: `cmake --build build --config Release`\n3. Tests: `ctest --test-dir build --output-on-failure`\n\n> Bei rotem Test: Fehlermeldung lesen, Ursache beheben, ab Schritt 2 wiederholen.',
    'api-neu': '# Neue API-Funktion\n\n1. Deklaration im Header `include/api.h`\n2. Implementierung in `src/api.cpp`\n3. Export in `src/index.ts` ergänzen\n4. Test in `test/api.test.ts`\n5. `verify` ausführen'
  }
  // Welle 92: frühere Fassungen des Demo-Skills (neueste zuerst)
  const demoFassungen: { id: string; zeit: number; text: string }[] = [
    { id: 'demo-2.md', zeit: Date.now() - 86_400_000, text: '# Neue API-Funktion\n\n1. Deklaration im Header `include/api.h`\n2. Implementierung in `src/api.cpp`\n3. Test in `test/api.test.ts`' },
    { id: 'demo-1.md', zeit: Date.now() - 5 * 86_400_000, text: '# Neue API-Funktion\n\n1. Header und Implementierung anlegen\n2. Test schreiben' }
  ]
  const memory: MemoryPoint[] = [...structuredClone(DEMO_MEMORY), ...DEMO_GEDAECHTNIS.map((p) => ({ ...p, project: p.project ? DEMO_CWD : null, ...(p.id === 'aaaaaa04' ? { sessionId: 'demo-zeitumstellung' } : {}) })), ...demoGebaut(DEMO_CWD), ...demoGelernt()]
  const memorySubs = new Set<(p: MemoryPoint[]) => void>()
  let serverStatus: ServerStatus = { state: 'running', managedByForge: false, pid: null, baseUrl: settings.model.baseUrl, logPath: null, startedAt: null }
  const serverSubs = new Set<(s: ServerStatus) => void>()

  const puffer = new LaufPuffer() // Welle 84: fuer ein Fenster, das mitten im Auftrag neu dazukommt (runs.live)
  const emit = (e: RunEvent): void => { puffer.nimm(e); eventSubs.forEach((cb) => cb(e)) }
  const emitList = (): void => listSubs.forEach((cb) => cb([...runs]))

  // Beispielsitzung
  const first: Session = {
    id: uuid(), title: 'Beispiel: add() testen', cwd: DEMO_CWD, mode: 'auto', model: settings.model.model,
    createdAt: Date.now() - 3600_000, updatedAt: Date.now() - 3500_000,
    messages: [
      { role: 'user', content: 'Was macht `src/math.ts`?', createdAt: Date.now() - 3600_000 },
      { role: 'assistant', content: 'Die Datei `src/math.ts` exportiert eine Funktion `add(a, b)`, die zwei Zahlen addiert.', createdAt: Date.now() - 3590_000 }
    ],
    stats: { contextWindow: 98304, usedTokens: 12300, usedPct: 13, lastPromptTokens: 11800, lastCompletionTokens: 500, tokensPerSecond: 41.2, lastResponseMs: 12100, compressThresholdPct: 40 },
    // Welle 18: Diff-Zaehler in der Seitenleiste (erfundene Zahlen)
    runRecords: { 'mock-run': { status: 'success', endedAt: Date.now() - 3500_000, added: 12, removed: 3 } }
  }
  sessions.set(first.id, first)
  // Beispiel ohne Projektordner ("Kein Ordner")
  const loose: Session = {
    id: uuid(), title: 'Regex für ein Datum', cwd: mockWorkspaceDir(), mode: 'auto', model: settings.model.model, noFolder: true,
    createdAt: Date.now() - 7200_000, updatedAt: Date.now() - 7100_000,
    messages: [
      { role: 'user', content: 'Wie prüfe ich ein Datum im Format TT.MM.JJJJ per Regex?', createdAt: Date.now() - 7200_000 },
      { role: 'assistant', content: '`^\\d{2}\\.\\d{2}\\.\\d{4}$` prüft das Format; gültige Tage/Monate am besten danach mit `Date` kontrollieren.', createdAt: Date.now() - 7190_000 }
    ],
    stats: null
  }
  sessions.set(loose.id, loose)
  for (const s of mitMesswerten(demoChats(DEMO_CWD, settings.model.model))) sessions.set(s.id, s) // Welle 74: jede Schritt-Art (state/mockSchritte.ts)

  async function streamText(runId: string, text: string, channel: 'content' | 'reasoning'): Promise<void> {
    for (let i = 0; i < text.length; i += 6) {
      if (aborted.has(runId)) return
      emit({ type: 'token', runId, text: text.slice(i, i + 6), channel })
      await sleep(12)
    }
  }

  async function runTool(runId: string, s: Session, call: ToolCall, ok: boolean, output: string): Promise<boolean> {
    const needsAsk = (s.mode === 'manual' && call.name !== 'read_file' && call.name !== 'verify')
      || (s.mode === 'accept_edits' && call.name === 'run_command')
    if (needsAsk) {
      // Erst registrieren, dann melden – sonst geht eine sofortige Antwort verloren.
      const allowP = new Promise<boolean>((res) => pendingPermissions.set(`${runId}:${call.id}`, res))
      emit({ type: 'permission_request', runId, call })
      const allow = await allowP
      if (!allow) {
        emit({ type: 'tool_result', runId, callId: call.id, name: call.name, ok: false, output: 'vom Benutzer abgelehnt', durationMs: 0 })
        s.messages.push({ role: 'tool', content: 'vom Benutzer abgelehnt', toolCallId: call.id, toolName: call.name, createdAt: Date.now() })
        return false
      }
    }
    emit({ type: 'tool_call', runId, call })
    const t0 = Date.now()
    await sleep(350)
    if (aborted.has(runId)) return false
    const durationMs = Date.now() - t0
    emit({ type: 'tool_result', runId, callId: call.id, name: call.name, ok, output, durationMs })
    s.messages.push({ role: 'tool', content: output, toolCallId: call.id, toolName: call.name, createdAt: Date.now() })
    if (call.name === 'verify') {
      emit({ type: 'verify_result', runId, ok, command: 'npm run build && npm test', output, durationMs, attempt: 1 })
    }
    return true
  }

  // Welle 84: „Zwischendurch antworten“ zum Durchspielen (Auftrag „Baue die Exportseite um“)
  const zwischen = new ZwischenMock({
    emit: (e) => { // der Stand eines Wunsches wird gespeichert (wie main/sessions.ts setWunsch)
      const s = e.type === 'wunsch' ? sessions.get(runs.find((r) => r.runId === e.runId)?.sessionId ?? '') : undefined
      if (s && e.type === 'wunsch') s.messages = mitWunsch(s.messages, e)
      emit(e)
    },
    weg: (runId) => aborted.has(runId), an: () => settings.agent.zwischenantwort !== false, tempo: Number(globalThis.localStorage?.getItem('mock.tempo')) || 1,
    sag: (runId, m) => { sessions.get(runs.find((r) => r.runId === runId)?.sessionId ?? '')?.messages.push(m); emit({ type: 'message', runId, message: m }) }
  })

  async function fakeRun(runId: string, s: Session, userInput: string): Promise<void> {
    const rs = runs.find((r) => r.runId === runId)!
    rs.status = 'running'; emitList()
    const stats = (used: number, pt: number, ct: number): ContextStats => ({
      contextWindow: 98304, usedTokens: used, usedPct: Math.round((used / 98304) * 100), lastPromptTokens: pt,
      lastCompletionTokens: ct, tokensPerSecond: 40.3, lastResponseMs: 8400, compressThresholdPct: contextLimits(98304, settings.agent.compressThresholdPct).compressPct,
      parts: { system: 2500, tools: 5300, files: Math.round((used - 7800) * 0.45), talk: used - 7800 - Math.round((used - 7800) * 0.45) }
    })
    const messung = new RunTelemetryTracker()
    const finish = (status: 'success' | 'incomplete' | 'aborted', finalMessage: string, verifyGreen: boolean): void => {
      rs.status = status; rs.endedAt = Date.now(); rs.verifyGreen = verifyGreen; emitList()
      s.updatedAt = Date.now()
      if (s.stats) s.stats = { ...s.stats }
      const telemetry = messung.finish()
      s.runRecords = { ...s.runRecords, [runId]: { ...s.runRecords?.[runId], status, endedAt: Date.now(), added: s.runRecords?.[runId]?.added ?? 0, removed: s.runRecords?.[runId]?.removed ?? 0, telemetry } }
      emit({ type: 'done', runId, status, finalMessage, verifyGreen, telemetry })
    }
    const pushStats = (st: ContextStats): void => {
      s.stats = st
      messung.recordLlmRound({ prefillMs: 900, thinkingMs: st.lastCompletionTokens * 5, outputMs: st.lastCompletionTokens * 8, outTokens: st.lastCompletionTokens, firstTokenMs: 1100 })
      messung.recordRequest({ promptTokens: st.lastPromptTokens, cachedTokens: Math.round(st.lastPromptTokens * 0.86), newTokens: st.lastPromptTokens - Math.round(st.lastPromptTokens * 0.86), rereadTokens: 0, reason: 'Neuer Text am Ende' })
      emit({ type: 'context_stats', runId, stats: st })
      emit({ type: 'telemetry', runId, telemetry: messung.zwischenstand() })
    }

    if (s.mode === 'plan') {
      await streamText(runId, 'Ueberlege, welche Dateien betroffen sind.', 'reasoning')
      const plan = '## Plan\n\n1. `src/math.ts` lesen\n2. Funktion `sub` ergaenzen\n3. Test in `test/math.test.ts` anlegen\n4. Pruefbefehl: `npm run build && npm test`'
      await streamText(runId, plan, 'content')
      const msg: ChatMessage = { role: 'assistant', content: plan, reasoning: 'Ueberlege, welche Dateien betroffen sind.', createdAt: Date.now() }
      s.messages.push(msg); emit({ type: 'message', runId, message: msg })
      pushStats(stats(14000, 13500, 300))
      finish('success', plan, false); return
    }

    if (ZWISCHEN_AUFTRAG.test(userInput)) {
      const a = await zwischen.lauf(runId)
      s.runRecords = { ...s.runRecords, [runId]: { status: a.status, endedAt: Date.now(), ...zwischen.summe(runId) } }
      finish(a.status, a.text, !!a.text)
      zwischen.nachEnde(runId, a)
      if (a.status === 'success' && a.rest.length) await folgeauftrag(s, a.rest)
      return
    }

    // Welle 74: "Lauf abspielen" - laufende Schritte mit Live-Ausgabe
    if (/lauf abspielen/i.test(userInput)) {
      await demoLauf({ runId, emit, sag: (m) => { s.messages.push(m); emit({ type: 'message', runId, message: m }) }, warte: sleep, weg: () => aborted.has(runId) })
      finish(aborted.has(runId) ? 'aborted' : 'success', '', true); return
    }

    // Welle 21: Rueckfrage mit Antwort-Auswahl (Stichwort "rückfrage" bzw. "frag mich" im Auftrag) - erfundene Beispiel-Fragen
    if (/rückfrage|frag mich/i.test(userInput)) {
      const questions: AskQuestion[] = [
        { header: 'Speicherort', question: 'Wo sollen die Ergebnisse gespeichert werden?', multiSelect: false, recommended: 0, options: [{ label: 'JSON-Datei', description: 'Einfach, eine Datei im Projektordner' }, { label: 'SQLite', description: 'Datenbank, gut für viele Einträge' }] },
        { header: 'Funktionen', question: 'Welche Funktionen brauchst du zusätzlich?', multiSelect: true, options: [{ label: 'Export', description: 'Ergebnisse als CSV ausgeben' }, { label: 'Suche', description: 'Einträge nach Text filtern' }, { label: 'Sortieren', description: 'Nach Datum oder Name' }] }
      ]
      const askId = `ask-${uuid()}`
      const call: ToolCall = { id: `c-${uuid()}`, name: 'ask_user', arguments: { questions } }
      emit({ type: 'tool_call', runId, call })
      const answerP = new Promise<AskAnswer[] | null>((res) => pendingAsks.set(`${runId}:${askId}`, { res, questions }))
      emit({ type: 'ask_user', runId, askId, questions })
      const answers = await answerP
      if (!answers) { finish('aborted', 'Abgebrochen.', false); return }
      emit({ type: 'tool_result', runId, callId: call.id, name: call.name, ok: true, output: formatAskAnswer(questions, answers), durationMs: 0 })
    }

    // Welle 74: Ordner ausserhalb des Projekts (Stichwort "design-system") - Forge fragt, nach dem Ja laeuft derselbe Schritt weiter
    if (/design-system/i.test(userInput)) {
      const path = 'C:\\Projekte\\design-system'
      const questions: AskQuestion[] = [{ header: 'Ordner', question: 'Darf Forge in den Ordner „design-system“ schauen?', multiSelect: false, folder: { name: 'design-system', path }, options: [{ label: 'Ja, nur lesen', description: 'Kommt zum Projekt dazu' }, { label: 'Ja, und dort auch ändern', description: 'Kommt zum Projekt dazu' }, { label: 'Nein', description: 'Forge arbeitet ohne den Ordner weiter' }] }]
      const askId = `ask-${uuid()}`
      const answerP = new Promise<AskAnswer[] | null>((res) => pendingAsks.set(`${runId}:${askId}`, { res, questions }))
      emit({ type: 'ask_user', runId, askId, questions })
      const a = (await answerP)?.[0]?.selected[0]
      if (a === undefined) { finish('aborted', 'Abgebrochen.', false); return }
      if (a < 2) {
        ordner.fuege(s.id, { path, access: a === 1 ? 'aendern' : 'lesen' })
        const c: ToolCall = { id: `c-${uuid()}`, name: 'read_file', arguments: { path: 'design-system/farben.css' } }
        const m: ChatMessage = { role: 'assistant', content: '', toolCalls: [c], createdAt: Date.now() }
        s.messages.push(m); emit({ type: 'message', runId, message: m })
        await runTool(runId, s, c, true, 'design-system/farben.css (Zeilen 1-6 von 6)\n1|:root {\n2|  --hinweis: #b7791f;\n3|  --hinweis-grund: #fdf3dc;\n4|  --fehler: #b93a31;\n5|  --ok: #2c7a4b;\n6|}')
      }
      const text = a < 2 ? 'Gefunden. Für den Offline-Hinweis nehme ich `--hinweis` auf `--hinweis-grund`, so steht es auch in der Anleitung des design-systems.' : 'Gut, ich bleibe in `wetter-app` und nehme die Farben, die dort schon benutzt werden.'
      const msg: ChatMessage = { role: 'assistant', content: text, createdAt: Date.now() }
      s.messages.push(msg); emit({ type: 'message', runId, message: msg })
      finish('success', text, true); return
    }

    // Welle 6: zuerst in der Doku nachschlagen und den passenden Skill laden (nur wenn Quellen vorhanden).
    if (knowledgeSources.some((k) => k.enabled)) {
      const c0: ToolCall = { id: 'call_0', name: 'search_docs', arguments: { query: 'add Funktion Signatur', max_results: 3 } }
      const c0b: ToolCall = { id: 'call_0b', name: 'use_skill', arguments: { name: 'api-neu' } }
      const m0: ChatMessage = { role: 'assistant', content: '', reasoning: 'Erst in der Doku nachsehen, wie add() dokumentiert ist, dann den Skill fuer neue API-Funktionen laden.', toolCalls: [c0, c0b], createdAt: Date.now() }
      s.messages.push(m0); emit({ type: 'message', runId, message: m0 })
      const hits = await api.knowledge.search({ query: 'add Funktion Signatur', limit: 3 })
      const out = hits.map((h, i) => `${i + 1}. ${h.sourceName}/${h.file}:${h.startLine}-${h.endLine} (Score ${h.score.toFixed(2).replace('.', ',')})\n${h.text}`).join('\n\n')
      await runTool(runId, s, c0, hits.length > 0, out || 'Keine Treffer in 2 Quellen – andere Begriffe (englische Bezeichner) probieren.')
      if (aborted.has(runId)) return finish('aborted', '', false)
      await runTool(runId, s, c0b, true, `# Skill: api-neu\n\n${DEMO_SKILL_MD['api-neu']}`)
      if (aborted.has(runId)) return finish('aborted', '', false)
    }

    // Runde 1: lesen
    await streamText(runId, 'Ich lese zuerst die betroffene Datei, um den Hash fuer edit_file zu bekommen.', 'reasoning')
    if (aborted.has(runId)) return finish('aborted', '', false)
    const c1: ToolCall = { id: 'call_1', name: 'read_file', arguments: { path: 'src/math.ts', start_line: 1, end_line: 3 } }
    const m1: ChatMessage = { role: 'assistant', content: '', reasoning: 'Ich lese zuerst die betroffene Datei, um den Hash fuer edit_file zu bekommen.', toolCalls: [c1], createdAt: Date.now() }
    s.messages.push(m1); emit({ type: 'message', runId, message: m1 })
    await runTool(runId, s, c1, true, 'src/math.ts (Zeilen 1-3 von 3)\nhash(1-3)=a1b2c3d4\n001|export function add(a: number, b: number): number {\n002|  return a + b\n003|}')
    pushStats(stats(15200, 14800, 120))
    if (aborted.has(runId)) return finish('aborted', '', false)

    // Runde 2: schreiben
    const c2: ToolCall = { id: 'call_2', name: 'edit_file', arguments: { path: 'src/math.ts', start_line: 3, end_line: 3, expected_hash: 'a1b2c3d4', new_content: '}\n\nexport function sub(a: number, b: number): number {\n  return a - b\n}' } }
    const m2: ChatMessage = { role: 'assistant', content: '', toolCalls: [c2], createdAt: Date.now() }
    s.messages.push(m2); emit({ type: 'message', runId, message: m2 })
    const okEdit = await runTool(runId, s, c2, true, 'geaendert: src/math.ts (Zeilen 3-3 ersetzt, jetzt 7 Zeilen)')
    pushStats(stats(16900, 16500, 240))
    if (aborted.has(runId)) return finish('aborted', '', false)

    // Runde 3: verify rot, dann gruen
    const c3: ToolCall = { id: 'call_3', name: 'verify', arguments: {} }
    const m3: ChatMessage = { role: 'assistant', content: '', toolCalls: [c3], createdAt: Date.now() }
    s.messages.push(m3); emit({ type: 'message', runId, message: m3 })
    await runTool(runId, s, c3, false, "VERIFY ROT (exit 2)\nexit 2 in 1840ms\nsrc/index.ts(3,15): error TS2304: Cannot find name 'sub'.\n… (12 Zeilen ausgelassen) …\n 1 failed")
    if (aborted.has(runId)) return finish('aborted', '', false)
    const c4: ToolCall = { id: 'call_4', name: 'run_command', arguments: { command: 'npm test -- --reporter=dot' } }
    const m4: ChatMessage = { role: 'assistant', content: 'Der Fehler liegt in `src/index.ts:3`. Ich pruefe den Test gezielt.', toolCalls: [c4], createdAt: Date.now() }
    await streamText(runId, m4.content, 'content')
    s.messages.push(m4); emit({ type: 'message', runId, message: m4 })
    await runTool(runId, s, c4, true, 'exit 0 in 920ms\n...\n 3 passed')
    if (aborted.has(runId)) return finish('aborted', '', false)
    const c5: ToolCall = { id: 'call_5', name: 'verify', arguments: {} }
    const m5: ChatMessage = { role: 'assistant', content: '', toolCalls: [c5], createdAt: Date.now() }
    s.messages.push(m5); emit({ type: 'message', runId, message: m5 })
    await runTool(runId, s, c5, true, 'VERIFY GRÜN\nexit 0 in 2110ms\n 3 passed')
    pushStats(stats(19800, 19300, 300))
    if (aborted.has(runId)) return finish('aborted', '', false)

    // Gedaechtnis: etwas Neues gemerkt (Phase 3)
    const c6: ToolCall = { id: 'call_6', name: 'remember', arguments: { title: 'sub() muss in src/index.ts exportiert werden', body: 'TS2304 "Cannot find name sub" kam, weil index.ts die Funktion nicht re-exportiert. Nach jeder neuen Funktion den Barrel-Export prüfen.', tags: ['typescript', 'build'] } }
    const m6: ChatMessage = { role: 'assistant', content: '', toolCalls: [c6], createdAt: Date.now() }
    s.messages.push(m6); emit({ type: 'message', runId, message: m6 })
    const point: MemoryPoint = { id: uuid().slice(0, 8), title: String(c6.arguments.title), body: String(c6.arguments.body), tags: ['typescript', 'build'], links: ['d4e5f6a7'], project: s.cwd, createdAt: Date.now(), updatedAt: Date.now(), uses: 0 }
    memory.unshift(point); memorySubs.forEach((cb) => cb([...memory]))
    emit({ type: 'memory', runId, point })
    await runTool(runId, s, c6, true, `Gemerkt: ${point.title} (${point.id}, Verweise: 1)`)
    if (aborted.has(runId)) return finish('aborted', '', false)

    const final = okEdit
      ? '## Fertig\n- Geändert: src/math.ts\n- Prüfbefehl: npm run build && npm test → grün\n- Ergebnis: `sub()` ist ergänzt, Build und Tests laufen durch. (Anfrage: ' + userInput.slice(0, 40) + ')'
      : 'Die Bearbeitung wurde abgelehnt; es wurde nichts geändert.'
    await streamText(runId, final, 'content')
    const mf: ChatMessage = { role: 'assistant', content: final, createdAt: Date.now() }
    s.messages.push(mf); emit({ type: 'message', runId, message: mf })
    finish(okEdit ? 'success' : 'incomplete', final, okEdit)
  }

  /** Welle 84: wie der Hauptprozess (runs.ts deferSteer) - was am Ende noch wartete, beginnt den naechsten Auftrag. */
  async function folgeauftrag(s: Session, rest: { id: string; text: string; attachments?: string[] }[]): Promise<void> {
    const runId = uuid()
    runs.unshift({ runId, sessionId: s.id, title: s.title, status: 'queued', startedAt: Date.now(), verifyGreen: false, mode: s.mode })
    emitList()
    await sleep(900)
    const msg: ChatMessage = { role: 'user', content: rest.map((n) => n.text).join('\n\n'), createdAt: Date.now(), runId, steerId: rest.map((n) => n.id).join(' '), ...(rest.some((n) => n.attachments) ? { attachments: rest.flatMap((n) => n.attachments ?? []) } : {}) }
    s.messages.push(msg); emit({ type: 'message', runId, message: msg })
    await fakeRun(runId, s, 'Lauf abspielen')
  }

  const api: ForgeApi = {
    settings: {
      async get() { return structuredClone(settings) },
      async set(s) { settings = structuredClone(s); return structuredClone(settings) }
    },
    models: {
      async list() { await sleep(100); return [settings.model.model, 'mock-2'] },
      async probe() { await sleep(300); return { ok: true, contextWindow: 98304 } }
    },
    sessions: {
      async fork({ sessionId, messageIndex }) {
        const src = sessions.get(sessionId)
        if (!src) throw new Error('Sitzung nicht gefunden')
        const copy: Session = { ...structuredClone(src), id: uuid(), title: src.title + ' (Abzweig)', parentId: src.id, createdAt: Date.now(), updatedAt: Date.now(), messages: src.messages.slice(0, messageIndex) }
        copy.lastUserAt = zuletztGeschrieben({ messages: copy.messages, createdAt: src.createdAt })
        sessions.set(copy.id, copy); return { session: structuredClone(copy) }
      },
      async export() { console.log('[mock] sessions.export'); return 'C:\\Users\\demo\\Desktop\\chat.md' },
      async setMeta({ sessionId, meta }) {
        const s = sessions.get(sessionId); if (!s) throw new Error('Sitzung nicht gefunden')
        if (meta.tags) s.tags = meta.tags; if (meta.pinned !== undefined) s.pinned = meta.pinned; if (meta.title) { s.title = meta.title; s.titleManual = true }
        if (meta.archived === true) s.archived = true; else if (meta.archived === false) delete s.archived // Welle 18
        if (meta.profile === null) delete s.profile; else if (meta.profile) s.profile = meta.profile // Welle 39
        if (meta.effort === null) delete s.effortPick; else if (meta.effort) Object.assign(s, mitStufenWahl(s, meta.effort)) // Welle 40
        // Wunsch QoL: In Projekt verschieben (wie der Hauptprozess: nur die Zuordnung)
        if (meta.project === null) delete s.project
        else if (typeof meta.project === 'string') {
          const listed = projects.find((p) => pathStyleKey(p) === pathStyleKey(meta.project as string))
          s.project = listed ?? meta.project
          if (meta.project) { const i = projects.indexOf(s.project); if (i >= 0) projects.splice(i, 1); projects.unshift(s.project) }
        }
        return mockSummary(s)
      },
      async list(): Promise<SessionSummary[]> {
        return [...sessions.values()].map(mockSummary).sort((a, b) => neuZeit(b) - neuZeit(a))
      },
      // Welle 18: Loeschen mit "Rueckgaengig" (Mock: Papierkorb im Speicher; ohne „30 Tage aufheben“ endgueltig nach TRASH_UNDO_MS + Puffer)
      async trash(id) {
        const s = sessions.get(id); if (!s) throw new Error('Sitzung nicht gefunden')
        if (runs.some((r) => r.sessionId === id && (r.status === 'running' || r.status === 'queued'))) throw new Error(CHAT_LAEUFT)
        sessions.delete(id)
        const at = Date.now()
        if (settings.ui.keepDeletedChats !== false && s.messages.length) { trashed.set(id, { s, at, bis: at + TRASH_KEEP_MS }); return { id, purgeAt: at + TRASH_KEEP_MS } }
        const purgeAt = at + TRASH_UNDO_MS + TRASH_PURGE_GRACE_MS
        for (const [x, alt] of [...[...trashed].filter(([, t]) => t.timer), [id, { s, at, timer: undefined }] as const]) { // wie im Hauptprozess: die wartenden bekommen wieder die volle Frist
          clearTimeout(alt.timer)
          trashed.set(x, { s: alt.s, at: alt.at, bis: purgeAt, timer: setTimeout(() => trashed.delete(x), purgeAt - at) })
        }
        return { id, purgeAt }
      },
      async trashList() {
        return [...trashed].filter(([, t]) => !t.timer).map(([id, t]) => {
          const ort = projektVon(mockSummary(t.s), projects)
          return { id, title: t.s.title, project: ort && projektWeg(ort) ? '' : ort, deletedAt: t.at, purgeAt: t.bis }
        }).sort((a, b) => b.deletedAt - a.deletedAt)
      },
      async purge(ids) { return ids.filter((id) => { clearTimeout(trashed.get(id)?.timer); return trashed.delete(id) }) },
      async restore(id) {
        const t = trashed.get(id); if (!t) throw new Error('Der Chat ist schon endgültig gelöscht. Zurückholen geht nicht mehr.')
        clearTimeout(t.timer); trashed.delete(id); sessions.set(id, t.s)
        const ort = projektVon(mockSummary(t.s), projects)
        if (ort && projektWeg(ort)) t.s.project = ''
        return mockSummary(t.s)
      },
      async get(id) { const s = sessions.get(id); if (!s) throw new Error('Sitzung nicht gefunden'); return structuredClone(s) },
      async create({ cwd, mode, loose, folders }: { cwd: string; mode: Mode; loose?: boolean; folders?: ProjectFolder[] }) {
        // wie der Main-Prozess: leerer cwd = "Kein Ordner" -> neutraler Arbeitsordner, nicht in der Projektliste
        const noFolder = !cwd.trim()
        const dir = noFolder ? mockWorkspaceDir() : cwd
        const s: Session = { id: uuid(), title: 'Neue Unterhaltung', cwd: dir, mode, model: settings.model.model, createdAt: Date.now(), updatedAt: Date.now(), messages: [], stats: null, ...(noFolder ? { noFolder: true } : {}) }
        if (folders?.length) s.folders = folders
        if (loose) s.project = ''
        else if (!noFolder) {
          // Wunsch QoL: wie der Hauptprozess - bekanntes Projekt (auch Unterordner) oder neues Projekt vorn, aus = lose
          const root = projectRootFor(dir, projects)
          if (root && pathStyleKey(root) !== pathStyleKey(dir)) s.project = root
          if (!root && settings.ui.autoProject === false) s.project = ''
          else { const top = root ?? dir; const i = projects.indexOf(top); if (i >= 0) projects.splice(i, 1); projects.unshift(top) }
        }
        // ein leerer neuer Chat je Ort genuegt (wie main/neuer-chat.ts)
        const leer = loose || folders?.length || s.project === '' ? undefined : [...sessions.values()].map(mockSummary).find((x) => istLeererChat(x) && pathStyleKey(projektVon(x, projects)) === pathStyleKey(projektVon(mockSummary(s), projects)))
        if (leer) s.id = leer.id
        sessions.set(s.id, s); return structuredClone(s)
      },
      async delete(id) { sessions.delete(id) },
      async rename(id, title) { const s = sessions.get(id); if (s) { s.title = title; s.titleManual = true } },
      async retitle(id) {
        const s = sessions.get(id)
        const t = s?.messages.filter((m) => m.role === 'user').map((m) => autoTitle(m.content)).find((x) => !isDefaultTitle(x))
        if (!s || !t) return { state: 'leer', title: s?.title ?? '' }
        if (t === s.title) return { state: 'gleich', title: t }
        const from = s.title
        s.title = t; delete s.titleManual; s.titleSource = 'model'
        titelHoerer.forEach((cb) => cb({ sessionId: id, from, to: t, by: 'forge' }))
        return { state: 'neu', title: t }
      },
      onTitle(cb) { titelHoerer.add(cb); return () => titelHoerer.delete(cb) },
      // Welle 14 Teil 2: Zurueckspulen (Mock: nur Verlauf, Dateiliste erfunden)
      async rewindPreview({ sessionId, messageIndex }) {
        const s = sessions.get(sessionId); if (!s) throw new Error('Sitzung nicht gefunden')
        return { sessionId, messageIndex, removeCount: s.messages.length - messageIndex, text: s.messages[messageIndex]?.content ?? '', runs: [{ runId: 'mock-run', files: ['src/math.ts'], undone: false, git: false }], files: ['src/math.ts'] }
      },
      async rewind({ sessionId, messageIndex, keepCopy }) {
        const s = sessions.get(sessionId); if (!s) throw new Error('Sitzung nicht gefunden')
        const text = s.messages[messageIndex]?.content ?? ''
        let copyId: string | undefined
        if (keepCopy) { const c: Session = { ...structuredClone(s), id: uuid(), title: `${s.title} (vor dem Zurückspulen)` }; sessions.set(c.id, c); copyId = c.id }
        s.messages = s.messages.slice(0, messageIndex)
        return { session: structuredClone(s), ...(copyId ? { copyId } : {}), restored: ['src/math.ts'], conflicts: [], errors: [], text, runIds: ['mock-run'] }
      },
      // Welle 14 Teil 3: Volltextsuche (Mock: einfache Suche in den Beispiel-Sitzungen, gleiche Begriffe wie der Main-Prozess)
      async search({ query }) {
        const terms = parseQuery(query)
        if (!terms.length) return []
        return [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt).flatMap((s) => {
          const found = s.messages.map((m, i) => ({ m, i })).filter(({ m }) => (m.role === 'user' || m.role === 'assistant') && m.content.trim() && terms.every((t) => fold(m.content).includes(t)))
          const titleMatch = terms.every((t) => fold(s.title).includes(t))
          if (!found.length && !titleMatch) return []
          return [{ sessionId: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, ...(s.noFolder ? { noFolder: true } : {}), titleMatch, total: found.length,
            matches: found.slice(0, 3).map(({ m, i }) => ({ messageIndex: i, role: m.role as 'user' | 'assistant', snippet: m.content.replace(/\s+/g, ' ').slice(0, 160), createdAt: m.createdAt })) }]
        })
      }
    },
    // Welle 14 Teil 3: Hooks (Mock: keine forge.json)
    hooks: {
      async state() { return { cwd: DEMO_CWD, status: 'none' as const, hooks: null, hash: '' } },
      async decide() { return { cwd: DEMO_CWD, status: 'none' as const, hooks: null, hash: '' } },
      async list() { return [] },
      async revoke() { return [] }
    },
    app: { async info() { return { version: '0.1.0', commit: 'mock', builtAt: new Date().toISOString(), build: 0, sha: '' } } },
    // Welle 15: Auto-Update (Mock: Entwicklungsumgebung ohne Token, Projekt noch privat - keine Anfrage)
    updates: (() => {
      const st = (): UpdateStatus => ({
        current: { version: '0.1.0', build: 0, sha: '', commit: 'mock', builtAt: '' }, platform: 'linux', dev: true, autoCheck: true,
        token: { set: false, encrypted: false }, phase: 'idle', available: null, lastCheckAt: 0, lastResult: 'ohne-token',
        message: ZUGANG_SATZ, canInstall: false, installHint: 'Entwicklungsumgebung (Mock).'
      })
      return {
        async status() { return st() },
        async check() { return st() },
        async install() { throw new Error('Kein Update verfügbar – bitte zuerst „Jetzt suchen“.') },
        async cancel() { return st() },
        async setToken() { return st() },
        async sendToken() { throw new Error('Kein Zugang für Updates eingetragen – zuerst oben speichern.') },
        async versions() { throw new Error(ZUGANG_SATZ) },
        async unpin() { return st() },
        async umzug() { return st() },
        onStatus() { return () => undefined }
      }
    })(),
    vorschau: mockVorschau(() => api),
    folders: ordner.folders,
    tree: ordner.tree,
    projects: {
      async list() { return [...projects] },
      async remove(cwd) { const i = projects.indexOf(cwd); if (i >= 0) projects.splice(i, 1); return [...projects] },
      // Welle 18c: wie der Main-Prozess - Chats des Projekts loeschen oder nach "Ohne Projekt" verschieben, Projekt aus der Liste
      async delete({ cwd, chats }) {
        const same = (p: string): boolean => pathStyleKey(p) === pathStyleKey(cwd)
        let deleted = 0, moved = 0
        const kept = settings.ui.keepDeletedChats !== false
        geloeschteProjekte.add(pathStyleKey(cwd))
        const known = [...projects]
        for (const s of [...sessions.values()]) {
          const at = chatPlace(s, known)
          if (at.kind !== 'project' || !same(at.cwd)) continue
          if (chats === 'delete') { if (kept && s.messages.length) trashed.set(s.id, { s, at: Date.now(), bis: Date.now() + TRASH_KEEP_MS }); sessions.delete(s.id); deleted++ }
          else if (!s.noFolder && !same(s.cwd)) { s.project = ''; moved++ }
          else { delete s.project; s.noFolder = true; s.cwd = mockWorkspaceDir(new Date(s.createdAt)); moved++ }
        }
        for (let i = projects.length - 1; i >= 0; i--) if (same(projects[i])) projects.splice(i, 1)
        return { projects: [...projects], deleted, moved, ...(kept && deleted ? { kept: true } : {}) }
      },
      async pick() {
        const p = window.prompt('Projektordner (Mock):', DEMO_CWD)
        if (p && !projects.includes(p)) projects.unshift(p)
        return p || null
      }
    },
    bgTasks: mockHintergrund({ sessionId: () => runs[0]?.sessionId ?? first.id, cwd: () => DEMO_CWD }),
    runs: {
      async prewarm() { return { ok: false, skipped: 'server' as const } }, // Browser-Mock: kein Modellserver
      async abortStep() { return false },
      async start({ sessionId, userInput, mode, model, attachments, zitate }) {
        const s = sessions.get(sessionId); if (!s) throw new Error('Sitzung nicht gefunden')
        s.mode = mode; s.model = model
        const autoT = titleForSend(s, userInput) // Welle 26/26b: wie der Hauptprozess, sofort beim Senden
        if (autoT) Object.assign(s, mitWorten(s, autoT))
        // Welle 6: Anhaenge wie der echte Agent anhaengen ("[Anhang: name]" + Code-Block), Namen fuer die Anzeige.
        const files = (attachments ?? []).slice(0, 8)
        const names = files.map((p) => p.split(/[\\/]/).filter(Boolean).pop() ?? p)
        const content = files.reduce((t, p, i) => `${t}\n\n[Anhang: ${names[i]}]\n\`\`\`${names[i].split('.').pop() ?? ''}\n// Mock-Inhalt von ${p}\nint demo_${i}(int a, int b);\n\`\`\``, userInput)
        const msg: ChatMessage = { role: 'user', content, createdAt: Date.now(), ...(names.length ? { attachments: names } : {}), ...(zitate ? { zitate } : {}) }
        s.messages.push(msg)
        s.lastUserAt = msg.createdAt
        const runId = uuid()
        msg.runId = runId
        runs.unshift({ runId, sessionId, title: s.title, status: 'queued', startedAt: Date.now(), verifyGreen: false, mode })
        emitList()
        setTimeout(() => { emit({ type: 'message', runId, message: msg }); void fakeRun(runId, s, userInput) }, 200)
        return { runId, title: s.title }
      },
      // Welle 14: Steuern waehrend des Laufs (Mock: kurz warten, dann als Nutzer-Nachricht einspeisen)
      async steer({ runId, text, zitate, attachments, now }) {
        if (zwischen.hat(runId)) {
          const name = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p, istBild = (p: string): boolean => /\.(png|jpe?g|webp|gif)$/i.test(p)
          const files = (attachments ?? []).filter((p) => !istBild(p)).map(name)
          const images = (attachments ?? []).filter(istBild).map((p, i) => ({ name: name(p), file: Object.keys(demoBilder)[i % 5] ?? name(p), mime: 'image/png', w: 1280, h: 800, tokens: 300 }))
          return zwischen.steer(runId, { text: text.trim(), ...(zitate ? { zitate } : {}), ...(files.length ? { attachments: files } : {}), ...(images.length ? { images } : {}), ...(now ? { now } : {}) })
        }
        const rs = runs.find((r) => r.runId === runId)
        if (!rs || (rs.status !== 'running' && rs.status !== 'queued')) return { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
        const id = uuid()
        emit({ type: 'steer', runId, id, text, state: 'pending', ...(zitate ? { zitate } : {}) })
        setTimeout(() => {
          if (aborted.has(runId)) return void emit({ type: 'steer', runId, id, text, state: 'dropped' }) // wie der Hauptprozess: gestoppt, bevor sie dran war
          const s = sessions.get(rs.sessionId)
          const msg: ChatMessage = { role: 'user', content: `${text}\n\n[Harness] Nachricht während des Laufs – berücksichtige sie ab jetzt.`, createdAt: Date.now(), ...(zitate ? { zitate } : {}) }
          s?.messages.push(msg)
          emit({ type: 'message', runId, message: msg })
          emit({ type: 'steer', runId, id, text, state: 'injected' })
        }, 600)
        return { ok: true, id }
      },
      async steerNow({ runId, id }) { return zwischen.jetzt(runId, id) },
      async steerCancel({ runId, id }) { return zwischen.zurueck(runId, id) },
      async steerEdit({ runId, id, text }) { return zwischen.aendern(runId, id, text) },
      async live() { return { ...puffer.stand(), steer: zwischen.stand() } },
      // Welle 30 Punkt 2: Vorziehen / Pruefung pausieren (Mock: nichts zu verdraengen)
      async gpuYield() { return true },
      async abort(runId) {
        aborted.add(runId)
        for (const [k, res] of pendingPermissions) if (k.startsWith(runId)) { res(false); pendingPermissions.delete(k) }
        for (const [k, p] of pendingAsks) if (k.startsWith(runId)) { pendingAsks.delete(k); askSubs.forEach((cb) => cb({ runId, askId: k.slice(runId.length + 1) })); p.res(null) }
      },
      async list() { return [...runs] },
      onEvent(cb) { eventSubs.add(cb); return () => { eventSubs.delete(cb) } },
      onListChanged(cb) { listSubs.add(cb); return () => { listSubs.delete(cb) } },
      // Welle 18 C: im Mock lief beim letzten Beenden nichts
      async interrupted() { return [] },
      async dismissInterrupted() { return [] }
    },
    permissions: {
      async reply({ runId, callId, allow, rule }) {
        // Welle 14: "Immer erlauben: <Befehl>" -> Freigabe-Regel fuer das Projekt der Sitzung
        const rs = runs.find((r) => r.runId === runId)
        const cwd = rs ? sessions.get(rs.sessionId)?.cwd : undefined
        if (allow && rule && cwd) settings = { ...settings, agent: { ...settings.agent, commandRules: [...(settings.agent.commandRules ?? []), { id: uuid().slice(0, 8), cwd, pattern: rule, createdAt: Date.now() }] } }
        const k = `${runId}:${callId}`; const res = pendingPermissions.get(k)
        if (res) { pendingPermissions.delete(k); res(allow) }
      }
    },
    asks: {
      async reply({ runId, askId, answers }) {
        const k = `${runId}:${askId}`; const p = pendingAsks.get(k)
        if (!p) return false
        pendingAsks.delete(k); askSubs.forEach((cb) => cb({ runId, askId })); p.res(sanitizeAskAnswers(p.questions, answers))
        return true
      },
      async pending() { return [...pendingAsks.entries()].map(([k, p]) => ({ runId: k.slice(0, k.indexOf(':')), askId: k.slice(k.indexOf(':') + 1), questions: p.questions })) },
      onResolved(cb) { askSubs.add(cb); return () => { askSubs.delete(cb) } }
    },
    context: {
      // Welle 91: zum Ansehen ohne Modell - dauert ein paar Sekunden (Zeile mit Uhr), „fehler“ im Text hinter /komprimieren schlaegt fehl,
      // ein kurzer Chat hat nichts zu kuerzen, „Abbrechen“ beendet es
      async compress({ sessionId, method, fokus, id }) {
        const s = sessions.get(sessionId)
        const summe = method === 'summarize'
        mockKuerzt.set(sessionId, false)
        for (let i = 0; i < (summe ? Number(globalThis.localStorage?.getItem('mock.kuerzen') ?? 40) : 3); i++) { await sleep(100); if (mockKuerzt.get(sessionId)) { mockKuerzt.delete(sessionId); throw new Error('Zusammenfassen abgebrochen.') } }
        mockKuerzt.delete(sessionId)
        if (/fehler/i.test(fokus ?? '')) throw new Error('Der Modell-Server antwortet nicht (erfundene Meldung zum Ansehen).')
        const before = s?.stats?.usedTokens ?? 12300
        const wenig = (s?.messages.length ?? 0) < 4
        const removed = wenig ? 0 : Math.round(before * (summe ? 0.85 : 0.3))
        const used = Math.max(800, before - removed)
        const st: ContextStats = { ...(s?.stats ?? first.stats!), usedTokens: used, usedPct: Math.round((used / 98304) * 100) }
        const text = summe && removed ? 'Ziel: Diagramm für sieben Tage, Daten ohne Anmeldung, eine Stunde Zwischenspeicher.\n\nFertig: Abruf, `woche.ts`, Umschalter. Offen: Test und Handy-Ansicht.' : undefined
        if (s) {
          s.stats = st
          s.kuerzungen = [...(s.kuerzungen ?? []), { id: id ?? `k-${Date.now()}`, method, at: Date.now(), endAt: Date.now(), nach: s.messages.length, stand: removed ? 'fertig' : 'nichts', before, after: used, ...(text ? { text } : {}) }]
        }
        return { removedTokens: removed, stats: st, before, after: used, ...(text ? { text } : {}) }
      },
      async compressAbort({ sessionId }) { const lief = mockKuerzt.has(sessionId); if (lief) mockKuerzt.set(sessionId, true); return lief }
    },
    files: {
      async read({ path }) {
        const key = path.replace(/\\/g, '/').replace(/^\.\//, '')
        const content = demoFiles[key]
        if (content === undefined) throw new Error(`Datei nicht gefunden (Mock): ${path}`)
        const ext = key.split('.').pop() ?? ''
        const language = ext === 'md' ? 'markdown' : ext === 'ts' ? 'typescript' : ext === 'json' ? 'json' : 'plaintext'
        return { path, content, language }
      },
      async openExternal(absPath) { console.log('[mock] openExternal', absPath) },
      // Welle 18: im eigenen Editor oeffnen (Mock: nur Meldung)
      async openInEditor({ path, line }) { console.log('[mock] openInEditor', path, line); return { ok: true, via: 'editor' as const } },
      // Welle 41: Rechtsklick-Menue (Mock: jede relative Datei gilt als vorhanden)
      async menuStat({ path }) { const rel = path.replace(/:\d+(?:-\d+)?$/, '').replace(/\\/g, '/'); return { allowed: true, abs: `/mock/projekt/${rel}`, rel, exists: true, isDir: false } },
      async menuAction({ path, action }) { console.log('[mock] menuAction', action, path); return { ok: true } }
    },
    // Welle 18 Paket A: Vorlagen (Mock: im Speicher, erfundene Beispiele)
    templates: (() => {
      let tpl = [
        { id: 'tpl-1', name: 'Code prüfen', text: 'Prüfe {datei} auf Fehler und erkläre jeden Fund in einem Satz.', createdAt: 1, updatedAt: 1 },
        { id: 'tpl-2', name: 'Tests schreiben', text: 'Schreibe Tests für {thema} und führe sie aus.', createdAt: 2, updatedAt: 2 }
      ]
      return {
        async list() { return tpl },
        async save({ templates }: { templates: { id?: string; name?: string; text?: string }[] }) {
          tpl = templates.map((t, i) => {
            if (!t.name?.trim()) throw new Error(`Vorlage ${i + 1}: Bitte einen Namen eingeben.`)
            return { id: t.id || uuid().slice(0, 8), name: t.name.trim(), text: t.text ?? '', createdAt: Date.now(), updatedAt: Date.now() }
          })
          return tpl
        }
      }
    })(),
    // ---- Welle 2: Mock-Stubs (Agent UI darf sie ausbauen; Vertrag in src/core/types.ts) ----
    window: {
      async minimize() { console.log('[mock] window.minimize') },
      async maximize() { maximized = !maximized; maxSubs.forEach((cb) => cb(maximized)) },
      async close() { console.log('[mock] window.close') },
      async isMaximized() { return maximized },
      onMaximizedChanged(cb) { maxSubs.add(cb); return () => { maxSubs.delete(cb) } },
      // Welle 18: Zoom (Mock: nur gemerkt; im Browser zoomt der Browser selbst mit Strg +/−)
      async setZoom(factor) { const z = clampZoom(factor); settings = { ...settings, ui: { ...settings.ui, zoom: z } }; return z }
    },
    modelsInfo: {
      async get() {
        await sleep(150)
        return {
          status: 'ok', fromCache: false, fetchedAt: Date.now(), current: settings.model.model,
          models: [
            { id: settings.model.model, name: 'Qwen3.8-27B (lokal, clean)', loaded: true },
            { id: 'Qwen3.8-27B-aggressiv', name: 'Qwen3.8-27B (aggressiv)' },
            { id: 'Qwen3-Coder-30B-A3B', name: 'Qwen3-Coder 30B A3B' }
          ]
        }
      }
    },
    server: {
      async status() { return serverStatus },
      async start() {
        serverStatus = { ...serverStatus, state: 'starting', managedByForge: true, pid: 4242, startedAt: Date.now() }
        serverSubs.forEach((cb) => cb(serverStatus))
        await sleep(800)
        serverStatus = { ...serverStatus, state: 'running' }
        serverSubs.forEach((cb) => cb(serverStatus))
        return { ok: true, status: serverStatus }
      },
      async stop() {
        serverStatus = { ...serverStatus, state: 'stopped', managedByForge: false, pid: null, startedAt: null }
        serverSubs.forEach((cb) => cb(serverStatus))
        return serverStatus
      },
      onStatusChanged(cb) { serverSubs.add(cb); return () => { serverSubs.delete(cb) } },
      // Welle 18 C: verwaisten Modell-Server beenden (Mock: aus der Liste nehmen)
      async killOrphan({ pid }) {
        const hit = serverStatus.orphanModelProcesses?.find((o) => o.pid === pid)
        if (!hit) return { ok: false, message: 'Dieser Prozess ist (inzwischen) kein verwaister Modell-Server – nichts beendet.', status: serverStatus }
        const rest = (serverStatus.orphanModelProcesses ?? []).filter((o) => o.pid !== pid)
        const { orphanModelProcesses: _o, otherModelProcesses: _p, ...base } = serverStatus
        serverStatus = rest.length ? { ...base, orphanModelProcesses: rest, otherModelProcesses: [...new Set(rest.map((o) => o.name))] } : base
        serverSubs.forEach((cb) => cb(serverStatus))
        return { ok: true, message: `${hit.name} (PID ${pid}) beendet – der Grafikspeicher ist wieder frei.`, status: serverStatus }
      }
    },
    keepAwake: {
      async set(on) { keepAwake = on; return keepAwake },
      async get() { return keepAwake }
    },
    usage: {
      async stats({ range }) {
        const n = range === '7d' ? 7 : range === '30d' ? 30 : 60
        const days = Array.from({ length: n }, (_, i) => {
          const d = new Date(Date.now() - (n - 1 - i) * 86400_000)
          const count = (i * 7) % 5
          return { date: d.toISOString().slice(0, 10), count, tokens: count * 2500 }
        })
        const messages = days.reduce((a, d) => a + d.count, 0)
        const hours = Array.from({ length: 24 }, (_, h) => (h >= 9 && h <= 22 ? ((h * 3) % 6) + 1 : 0))
        return {
          range, sessions: Math.max(1, Math.round(messages / 4)), messages, toolRounds: messages * 3,
          totalTokens: messages * 2500, promptTokens: messages * 2000, completionTokens: messages * 500,
          activeDays: days.filter((d) => d.count > 0).length, peakHour: 15, favoriteModel: settings.model.model,
          byModel: [{ model: settings.model.model, messages, tokens: messages * 2500 }], days, hours
        }
      }
    },
    memory: {
      async list() { return [...memory] },
      async delete(id) { for (const x of Array.isArray(id) ? id : [id]) { const i = memory.findIndex((p) => p.id === x); if (i >= 0) memory.splice(i, 1) } memorySubs.forEach((cb) => cb([...memory])) },
      async add(o) {
        const p: MemoryPoint = { id: uuid().slice(0, 8), title: o.title, body: o.body, tags: o.tags ?? [], links: [], project: o.project ?? null, createdAt: Date.now(), updatedAt: Date.now(), uses: 0 }
        memory.unshift(p); memorySubs.forEach((cb) => cb([...memory])); return p
      },
      async update({ id, title, body, project, tags, art }) {
        const p = memory.find((x) => x.id === id); if (!p) return null
        if (art !== undefined && p.art !== 'stand') { if (art) p.art = art; else delete p.art }
        if (title) p.title = title
        if (body !== undefined) p.body = body
        if (project !== undefined) p.project = project
        if (tags) p.tags = tags
        memorySubs.forEach((cb) => cb([...memory])); return { ...p }
      },
      async restore(p) { memory.unshift(p); memorySubs.forEach((cb) => cb([...memory])); return p },
      async restoreAll(ps) { memory.unshift(...ps); memorySubs.forEach((cb) => cb([...memory])); return ps },
      async openFolder() { console.log('[mock] memory.openFolder') },
      onChanged(cb) { memorySubs.add(cb); return () => { memorySubs.delete(cb) } },
      // Welle 11 (Mock: tut so, als haette er eine Datei gelernt)
      async learnFiles(o) {
        const file = o?.paths?.[0] ?? 'C:\\Users\\demo\\Notizen\\erkenntnisse.md'
        await sleep(400)
        const p: MemoryPoint = { id: uuid().slice(0, 8), title: 'Aus Datei: Messwerte vor dem Zeichnen glätten', body: 'Quelle: ' + file, tags: ['importiert', 'datei:erkenntnisse.md'], links: [], project: null, createdAt: Date.now(), updatedAt: Date.now(), uses: 0 }
        memory.unshift(p); memorySubs.forEach((cb) => cb([...memory]))
        return [{ file, chunks: 2, rules: 1, facts: 0, links: 1, urlsFollowed: 0, skippedDuplicates: 0, points: [p] }]
      },
      async learnDir() { return [] },
      async learnedFiles() { return { files: DEMO_GELERNT } },
      onLearnProgress() { return () => undefined }
    },
    // ---- Welle 6 (PLAN-W6.md): Mock-Stubs, Agent UI darf sie ausbauen ----
    knowledge: {
      async list() { return structuredClone(knowledgeSources) },
      async add(o) {
        const path = o?.path ?? window.prompt('Ordner der Wissensquelle (Mock):', 'C:\\SDK\\include')
        if (!path) return null
        const st: KnowledgeSourceStatus = { id: uuid().slice(0, 8), name: o?.name ?? path.split(/[\\/]/).filter(Boolean).pop() ?? path, path, enabled: true, provider: 'local', files: 0, chunks: 0, indexedAt: null, indexing: true }
        knowledgeSources.push(st); emitKnowledge()
        void fakeIndex([st.id])
        return structuredClone(st)
      },
      async remove(id) { const i = knowledgeSources.findIndex((s) => s.id === id); if (i >= 0) knowledgeSources.splice(i, 1); emitKnowledge() },
      async update(o) {
        const st = knowledgeSources.find((s) => s.id === o.id); if (!st) throw new Error('Quelle nicht gefunden')
        Object.assign(st, { enabled: o.enabled ?? st.enabled, name: o.name ?? st.name }); emitKnowledge(); return structuredClone(st)
      },
      async reindex(id) {
        await fakeIndex(id ? [id] : knowledgeSources.map((s) => s.id))
        return structuredClone(knowledgeSources)
      },
      async search({ query, limit, sourceId }) {
        await sleep(250)
        const active = knowledgeSources.filter((s) => s.enabled && !s.error && (!sourceId || s.id === sourceId))
        const q = query.trim().toLowerCase()
        if (!active.length || /^(nichts|xyz)$/.test(q)) return []
        const demo = [
          { file: 'include/api.h', a: 12, b: 28, text: `/** Addiert zwei Zahlen. Treffer für „${query}“ */\nint add(int a, int b);\n\n/** Subtrahiert b von a. */\nint sub(int a, int b);` },
          { file: 'README.md', a: 3, b: 9, text: `## Nutzung\n\nDie Funktion add(a, b) liefert die Summe. Siehe auch sub(a, b).\n(Suche: ${query})` },
          { file: 'src/math.cpp', a: 40, b: 61, text: 'int add(int a, int b) {\n  return a + b;\n}' }
        ]
        return demo.slice(0, Math.min(limit ?? 6, demo.length)).map((d, i) => ({ sourceId: active[i % active.length].id, sourceName: active[i % active.length].name, file: d.file, startLine: d.a, endLine: d.b, score: Math.max(0.1, 1 - i * 0.27), text: d.text }))
      },
      onChanged(cb) { knowledgeSubs.add(cb); return () => { knowledgeSubs.delete(cb) } }
    },
    skills: {
      async list() { await sleep(120); return [{ name: 'cmake-release', description: 'Release-Build mit CMake und Tests', tokens: 860, scope: 'global', path: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\skills\\cmake-release\\SKILL.md' }, { name: 'api-neu', description: 'Neue API-Funktion inkl. Header, Export und Test anlegen', tokens: 1240, scope: 'project', path: `${DEMO_CWD}\\.forge\\skills\\api-neu\\SKILL.md`, zahlen: { geladen: 3, zuletzt: Date.now() - 3_600_000, gruen: 2, rot: 1 }, versionen: demoFassungen.map((f) => ({ id: f.id, zeit: f.zeit })) }, { name: 'beispiel', description: '', scope: 'global', path: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\skills\\beispiel\\SKILL.md' }] },
      async openFolder(o) { console.log('[mock] skills.openFolder', o) },
      async read({ name }) { return DEMO_SKILL_MD[name] ?? null },
      // Welle 92: frühere Fassung zurückholen - der Stand von eben wird selbst zur Fassung
      async zurueck({ name, version }) {
        const f = demoFassungen.find((x) => x.id === version)
        if (name !== 'api-neu' || !f) throw new Error('Diese Fassung gibt es nicht mehr.')
        const gesichert = `demo-${demoFassungen.length + 1}.md`
        demoFassungen.unshift({ id: gesichert, zeit: Date.now(), text: DEMO_SKILL_MD['api-neu']! })
        DEMO_SKILL_MD['api-neu'] = f.text
        return { gesichert }
      }
    },
    changes: {
      async fileCompare({ runId, path }) { const v = demoVergleich(runId, path); if (!v) throw new Error('Für diesen Lauf gibt es im Mock keinen Vergleich.'); return v },
      async get(runId) { return demoAenderungen(runId, DEMO_CWD) ?? zwischen.aenderungen(runId, DEMO_CWD) ?? { runId, sessionId: '', cwd: DEMO_CWD, changes: [{ path: 'src/math.ts', kind: 'modified', backedUp: true }, { path: 'test/math.test.ts', kind: 'created', backedUp: true }], canUndo: true, undone: false } },
      async undo(runId) { return { runId, sessionId: '', cwd: DEMO_CWD, changes: [{ path: 'src/math.ts', kind: 'modified', backedUp: true }, { path: 'test/math.test.ts', kind: 'created', backedUp: true }], canUndo: false, undone: true } },
      // Welle 12d: git-Checkpoints (Demo ohne echtes git)
      async gitCommit({ runId, message }) { await sleep(300); console.log('[mock] git commit', message); return { runId, sessionId: '', cwd: DEMO_CWD, changes: [{ path: 'src/math.ts', kind: 'modified', backedUp: true }], canUndo: true, undone: false, git: { root: DEMO_CWD, branch: 'main', head: 'a1b2c3d4e5f6', before: 'f'.repeat(40), after: 'e'.repeat(40), files: [{ path: 'src/math.ts', kind: 'modified' }], suggestion: message, committed: 'c0ffee1234567890' } } },
      // Welle 14 Teil 2: Bloecke einer Datei (Mock: erfundener Diff)
      async fileDiff({ runId, path }) {
        const { computeHunks } = await import('../../../core/diff/hunks')
        return { runId, path, hash: 'mock', hunks: computeHunks('a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n', 'a\nB\nc\nd\ne\nf\ng\nh\ni\nJ\n') }
      },
      async revertHunks({ runId, path }) { return { runId, path, hash: 'mock2', hunks: [] } },
      // Welle 20: Testprogramme aufraeumen (Demo: alles "geloescht")
      async cleanStray() { await sleep(200); return { removed: ['a.out'], kept: [] } },
      async gitUndo(runId) { await sleep(300); return { runId, sessionId: '', cwd: DEMO_CWD, changes: [{ path: 'src/math.ts', kind: 'modified', backedUp: true }], canUndo: true, undone: false, git: { root: DEMO_CWD, branch: 'main', head: 'a1b2c3d4e5f6', before: 'f'.repeat(40), after: 'e'.repeat(40), files: [{ path: 'src/math.ts', kind: 'modified' }], undone: true } } }
    },
    // Welle 14 Teil 2: globale Regeln und /init (Mock im Speicher)
    rules: {
      async getGlobal() { return { path: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\FORGE.md', content: mockGlobalRules } },
      async setGlobal({ content }) { mockGlobalRules = content; return { path: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\FORGE.md', content } },
      async getProject({ cwd }) { return { path: `${cwd}\\FORGE.md`, content: mockProjectRules[cwd] ?? '', exists: cwd in mockProjectRules } },
      async setProject({ cwd, content }) { mockProjectRules[cwd] = content; return { path: `${cwd}\\FORGE.md`, content, exists: true } },
      async initDraft({ sessionId }) {
        const s = sessions.get(sessionId); if (!s) throw new Error('Sitzung nicht gefunden')
        return { cwd: s.cwd, path: `${s.cwd}\\FORGE.md`, exists: false, current: '', verifyCommand: 'npm test', draft: '# Projektgedächtnis (FORGE.md)\n\n## Prüfbefehl\n- `npm test`\n\n## Fallen und Stil\n- (Hier eigene Regeln eintragen.)\n' }
      },
      async initSave({ sessionId }) { const s = sessions.get(sessionId); return { path: `${s?.cwd ?? DEMO_CWD}\\FORGE.md` } }
    },
    pruefer: { async start() { return { ok: false, error: 'Im Vorschau-Modus nicht verfügbar.' } }, async state() { return null }, async answer() { return false }, async stop() { return false }, async tests() { return null }, async testsAction() { return false }, onChanged() { return () => undefined } },
    verify: { async now() { await sleep(600); return { ok: true, command: 'npm run build && npm test', output: 'VERIFY GRÜN\nexit 0 in 1200ms\n 3 passed' } }, async remembered() { return gemerkteBefehle }, async set(o: { cwd?: string; forget?: boolean; remember?: string; command?: string }) { if (o.forget || o.command) gemerkteBefehle = gemerkteBefehle.filter((x) => x.cwd !== o.cwd); if (o.remember) gemerkteBefehle = [{ cwd: o.cwd ?? DEMO_CWD, command: o.remember, at: Date.now() }]; return true }, async info(o: { cwd?: string }) { return { cwd: o.cwd ?? DEMO_CWD, command: 'npm run build && npm test', source: 'package.json', choice: null, candidates: [] } } },
    notify: { async test() { console.log('[mock] notify.test'); return true } },
    sprache: mockSprache(), // Welle 96: Schein-Erkenner
    remote: (() => {
      let on = false
      const st = () => ({ enabled: on, listening: on, port: 7420, addresses: ['192.168.178.20'], clients: on ? [{ id: 'c1', device: 'Handy 1', address: '192.168.178.201', connectedAt: Date.now() - 60_000 }] : [], pairing: on ? 'forge://pair?h=192.168.178.20&p=7420&t=MOCKTOKEN&n=PC' : '' })
      return {
        async status() { return st() },
        async setEnabled(v: boolean) { on = v; return st() },
        async newToken() { return st() },
        async kick() { return st() },
        async pairState() { return null },
        async pairReply() { await sleep(200); return true },
        // Bilder und Bedienprobe: window.dispatchEvent(new Event('mock:koppeln')) zeigt eine erfundene Anfrage
        onPairAsk(cb: (f: { id: string; geraet: string; adresse: string; code: string; bis: number } | null) => void) {
          const h = (): void => cb({ id: 'k1', geraet: 'Handy 1', adresse: '192.168.178.31', code: '482913', bis: Date.now() + 120_000 })
          window.addEventListener('mock:koppeln', h)
          return () => window.removeEventListener('mock:koppeln', h)
        },
        onStatusChanged() { return () => undefined },
        onPermissionResolved() { return () => undefined },
        onSessionsChanged() { return () => undefined }
      }
    })(),
    dataDir: (() => {
      // Mock: Standardordner aktiv, gemeinsamer Ordner per Zeiger einstellbar (wirkt "nach Neustart")
      const defaultDir = 'C:\\Users\\demo\\AppData\\Roaming\\Forge'
      let pointer: string | null = null
      const info = () => ({
        current: defaultDir, defaultDir, pointer, pointerOk: true, pendingRestart: pointer !== null, platform: 'win32', host: 'DEMO-PC',
        lock: { state: 'frei' as const, holder: null, message: 'Datenordner gehört dieser Forge-Instanz.' },
        roots: { win32: defaultDir }
      })
      return {
        async info() { return info() },
        async pick() { return window.prompt('Gemeinsamer Datenordner (Mock):', 'D:\\ForgeDaten') },
        async check({ dir }: { dir: string }) {
          await sleep(150)
          const ok = /^([A-Za-z]:\\|\/)/.test(dir.trim())
          return { dir, ok, exists: ok, writable: ok, hasData: false, entries: [], lock: null, message: ok ? 'Leerer Ordner – mit „Daten kopieren“ kommen deine bisherigen Daten hinein.' : 'Bitte einen absoluten Ordnerpfad angeben.' }
        },
        async set({ dir, copy }: { dir: string | null; copy: boolean; overwrite: boolean }) {
          await sleep(300)
          pointer = dir
          return { ok: true, dir, copied: copy ? 42 : 0, skipped: 0, backedUp: 0, backupDir: null, restartNeeded: true, message: `${copy ? '42 Datei(en) kopiert, 0 übersprungen. ' : ''}Neuer Datenordner wirkt nach einem Neustart von Forge.` }
        },
        async takeLock() { return info() },
        async relaunch() { console.log('[mock] relaunch') },
        // Linux-Funktionen: im Mock (Windows) gibt es nichts zu suchen
        async winScan() { return { platform: 'win32', candidates: [], partitions: [], messages: ['Nur unter Linux nötig.'] } },
        async winOffer() { return null },
        async winAdopt() { return { ok: false, dir: null, readOnly: false, restartNeeded: false, message: 'Nur unter Linux.' } },
        async winDismiss() { /* nichts */ },
        async fstabPreview() { return { ok: false, device: '', uuid: '', mountPoint: '', line: '', command: '', canPkexec: false, already: false, message: 'Nur unter Linux.' } },
        async fstabApply() { return { ok: false, message: 'Nur unter Linux.' } }
      }
    })(),
    // ---- Welle 18 C: Forge-Doktor und Datensicherung (Mock mit erfundenen Werten) ----
    doctor: {
      async run() {
        await sleep(400)
        const items: DoctorItem[] = [
          { id: 'node', group: 'werkzeuge', label: 'Node.js', level: 'ok', detail: 'v22.1.0 · C:\\Program Files\\nodejs\\node.exe' },
          { id: 'cxx', group: 'werkzeuge', label: 'C/C++-Compiler (g++/clang)', level: 'warn', detail: 'nicht gefunden', fix: 'MSYS2 installieren (Mock).' },
          { id: 'server', group: 'server', label: 'Modell-Server erreichbar', level: serverStatus.state === 'running' ? 'ok' : 'info', detail: serverStatus.state === 'running' ? `läuft auf ${serverStatus.baseUrl}` : 'aus – Forge startet ihn beim ersten Auftrag automatisch', ...(serverStatus.state === 'running' ? {} : { action: { kind: 'start-server' as const, label: 'Server starten' } }) },
          { id: 'disk', group: 'system', label: 'Freier Speicher (Datenordner)', level: 'ok', detail: '120 GB frei' }
        ]
        return { at: Date.now(), level: 'gelb' as const, summary: 'Forge läuft, 1 Punkt verdient einen Blick.', items }
      }
    },
    backup: (() => {
      const demoCounts = { sessions: 12, projects: 3, memory: 40, learnedFiles: 2, skills: 1, templates: 2, commandRules: 4, hookApprovals: 1, settings: true, globalRules: true }
      const preview = (file: string): BackupPreview => ({
        file, name: file.split(/[\\/]/).pop() ?? file, size: 2_400_000, localSessions: 10, sameSessions: 8, warnings: [], counts: demoCounts,
        manifest: { format: 'forge-datensicherung', version: 1, createdAt: Date.now() - 86_400_000, app: { version: '0.1.0', build: 0, commit: 'mock' }, platform: 'win32', host: 'DEMO-PC', auto: false, counts: demoCounts }
      })
      return {
        async export() { await sleep(300); return { file: 'C:\\Users\\demo\\Documents\\forge-sicherung.zip', size: 2_400_000, counts: demoCounts, message: 'Gesichert: 12 Chats, 40 Wissenspunkte (Mock).' } },
        async pick() { const f = window.prompt('Sicherung (Mock):', 'C:\\Users\\demo\\Documents\\forge-sicherung.zip'); return f ? preview(f) : null },
        async preview({ file }: { file: string }) { return preview(file) },
        async import({ mode }: { file: string; mode: 'merge' | 'replace' }) { await sleep(400); return { ok: true, mode, message: mode === 'merge' ? 'Zusammengeführt (Mock).' : 'Ersetzt (Mock).', safetyBackup: null, restartNeeded: true, sessions: 4, memory: 6 } },
        async list() { return { dir: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\datensicherung', auto: false, files: [], lastAutoAt: 0, nextAutoAt: null } },
        async now() { await sleep(300); return { file: 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\datensicherung\\forge-sicherung-auto.zip', size: 2_400_000, counts: demoCounts, message: 'Gesichert (Mock).' } },
        async openFolder() { console.log('[mock] backup.openFolder') }
      }
    })(),
    files2: {
      async imageUrl(o) { return demoBilder['file' in o ? o.file : o.path.split('/').pop()!] ?? null },
      // Bilder im Browser: nur im Arbeitsspeicher, wie die echte Zwischenablage-Datei unter <Daten>/attachments
      async vision() { return true },
      async saveImage({ name, base64 }) {
        const file = `${(Object.keys(demoBilder).length + 1).toString(16).padStart(64, '0')}.png`
        demoBilder[file] = `data:image/png;base64,${base64}`
        return { image: { name, file, mime: 'image/png', tokens: 100 }, path: `/demo/attachments/${file}` }
      },
      async suggest({ query }) { const all = ['src/math.ts', 'src/index.ts', 'test/math.test.ts', 'README.md', 'package.json', 'src/']; return all.filter((p) => p.toLowerCase().includes(query.toLowerCase())).map((p) => ({ path: p, isDir: p.endsWith('/') })) },
      async pick() {
        // Mock: mehrere Pfade mit ; trennen (der echte Dialog erlaubt Mehrfachauswahl).
        const p = window.prompt('Datei(en) anhängen (Mock, Pfade mit ; trennen):', 'C:\\SDK\\include\\api.h; C:\\SDK\\docs\\README.md')
        return p ? p.split(';').map((x) => x.trim()).filter(Boolean) : []
      }
    },
    mcp: {
      async test(cfg) {
        await sleep(200)
        return {
          id: cfg.id,
          name: cfg.name,
          ok: true,
          transport: cfg.transport,
          serverInfo: 'mock-mcp 1.0',
          tools: [{ name: 'echo', description: 'Beispiel-Tool (Mock)' }],
          resources: []
        }
      }
    }
  }
  return api
}
