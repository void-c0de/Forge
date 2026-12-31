// Mock-Modus (?mock=1): erfundene Daten, damit die App ohne PC im Browser getestet werden kann.
import { autoTitle, isDefaultTitle } from '../../../src/core/title'
import { zuletztGeschrieben } from '../../../src/core/chat-ordnung'
import type { ConnState, HelloInfo, RemoteClient } from './client'
import { CH, type BgTaskInfo, type ChatImage, type ChatMessage, type MemoryPoint, type RunEvent, type RunSummary, type Session, type SessionSummary, type ServerStatus, type UsageOverview } from './types'
import { samePath } from './format'
import { mitWunsch } from '../../../src/core/zwischen'
import { ZWISCHEN_AUFTRAG, ZwischenMock } from '../../../src/renderer/src/state/mockZwischen'
import { BG_AUSGABE, BeispielSeite, beispielBild, beispielChat, beispielGedaechtnis, beispielHintergrund } from './mock-daten'

const now = Date.now()
const H = 3600_000

const PROJECTS = ['C:\\Projekte\\wetter-app', 'C:\\Projekte\\spiel-engine', 'C:\\Projekte\\notizbuch']

function mkSession(id: string, title: string, cwd: string, ago: number, messages: ChatMessage[], pinned = false): Session {
  return { id, title, cwd, mode: 'auto', model: 'Qwen3.8-27B-lokal', createdAt: now - ago - H, updatedAt: now - ago, messages, stats: { contextWindow: 65536, usedTokens: 21400, usedPct: 33, lastPromptTokens: 20100, lastCompletionTokens: 1300, tokensPerSecond: 38.4, lastResponseMs: 9100, compressThresholdPct: 80 }, pinned }
}

const demo = beispielChat(now)

const sessions: Session[] = [
  Object.assign(mkSession('s1', 'Fehlende Stunde im Verlauf', PROJECTS[0]!, 5 * 60_000, demo.messages), { runRecords: demo.runRecords }),
  mkSession('s2', 'Physik-Schritt stabilisieren', PROJECTS[1], 2 * H, [{ role: 'user', content: 'Warum zittern die Kisten beim Stapeln?', createdAt: now - 2 * H }, { role: 'assistant', content: 'Das liegt am festen Zeitschritt – ich stelle auf **Sub-Stepping** um.', createdAt: now - 2 * H }]),
  mkSession('s3', 'Kollisionen mit Kapseln', PROJECTS[1], 26 * H, []),
  mkSession('s4', 'Markdown-Export', PROJECTS[2], 50 * H, []),
  mkSession('s5', 'Dunkles Design', PROJECTS[0], 80 * H, [])
]

const DATEIEN = ['src/zeit.ts', 'src/verlauf.ts', 'src/kopf.ts', 'src/seite.ts', 'src/App.tsx', 'test/zeit.test.ts', 'test/verlauf.test.ts', 'test/anzeige.test.ts', 'index.html', 'package.json', 'vite.config.ts']
const WORDS = ['React', 'Vite', 'CMake', 'Shader', 'Physik', 'Speicher', 'Regex', 'Tests', 'Git', 'Pfade', 'Unicode', 'Async', 'SQL', 'Cache', 'Threads', 'Windows', 'Python', 'Rust', 'C++', 'JSON']
function mkMemory(n: number): MemoryPoint[] {
  const out: MemoryPoint[] = []
  let seed = 7
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (let i = 0; i < n; i++) {
    const a = WORDS[Math.floor(rnd() * WORDS.length)]
    const b = WORDS[Math.floor(rnd() * WORDS.length)]
    const links: string[] = []
    if (i > 0) links.push(`m${Math.floor(rnd() * i)}`)
    if (i > 3 && rnd() > 0.6) links.push(`m${Math.floor(rnd() * i)}`)
    out.push({ id: `m${i}`, title: `${a}: Hinweis ${i + 1} zu ${b}`, body: `Erfundener Beispiel-Wissenspunkt Nr. ${i + 1}. ${a} und ${b} zusammen brauchen eine saubere Prüfung, sonst schlägt der Build fehl.`, tags: [a.toLowerCase(), b.toLowerCase(), ...(i % 4 === 0 ? ['regel'] : [])], links, project: rnd() > 0.5 ? PROJECTS[Math.floor(rnd() * 3)] : null, createdAt: now - Math.floor(rnd() * 900) * H, updatedAt: now, uses: Math.floor(rnd() * 20) })
  }
  return out
}

export class MockClient implements RemoteClient {
  state: ConnState = 'idle'
  hello: HelloInfo | null = null
  lastError: string | null = null
  private subs = new Map<string, Set<(p: unknown) => void>>()
  private stateSubs = new Set<(s: ConnState) => void>()
  private readySubs = new Set<(h: HelloInfo, re: boolean) => void>()
  private runs: RunSummary[] = [{ runId: 'r-bg', sessionId: 's2', title: 'Physik-Schritt stabilisieren', status: 'running', startedAt: now - 60_000, verifyGreen: false }]
  private hintergrund = beispielHintergrund(now, PROJECTS[0]!)
  private seite: BeispielSeite | null = null
  private korb: Session[] = []
  private pruef = [{ cwd: PROJECTS[0]!, command: 'npm test' }]
  private regeln: Record<string, string> = { '': '# Meine Regeln\n\n- Antworte kurz und auf Deutsch.\n- Schreib zuerst einen Test.', [PROJECTS[0]!]: '# Wetter-App\n\n- Geprüft wird mit `npm test`.\n- Zeiten immer mit Zeitzone rechnen.\n- Farben stehen in `src/stil.css`.' }
  private regel(ort: string): { path: string; content: string } { return { path: ort ? `${ort}\\FORGE.md` : 'C:\\Daten\\FORGE.md', content: this.regeln[ort] ?? '' } }
  private einst: Record<string, unknown> = { agent: { profile: 'gruendlich', autoVerify: true, zwischenantwort: true, sandbox: false, defaultMode: 'auto' }, model: { reasoningEffort: 'high', thinking: 'adaptive' }, server: { loadOnStart: true } }
  private memory = [...beispielGedaechtnis(now, PROJECTS[0]!), ...mkMemory(Number(new URLSearchParams(globalThis.location?.search ?? '').get('punkte') ?? 0))]
  private server: ServerStatus = { state: 'running', managedByForge: true, pid: 4242, baseUrl: 'http://127.0.0.1:8080', logPath: null, startedAt: now - 3 * H }
  private keep = true
  private runN = 0
  private timers: ReturnType<typeof setTimeout>[] = []
  private pendingPerm: ((allow: boolean) => void) | null = null
  private angehalten = new Set<string>()
  /** Welle 84: „Zwischendurch antworten“ zum Durchspielen (Auftrag „Baue die Exportseite um“), derselbe wie am PC. */
  private zwischen = new ZwischenMock({
    emit: (e) => { if (e.type === 'wunsch') { const s = this.chatVon(e.runId); if (s) s.messages = mitWunsch(s.messages, e) } this.ev(e as RunEvent) },
    sag: (runId, m) => { this.chatVon(runId)?.messages.push(m); this.ev({ type: 'message', runId, message: m }) },
    weg: (runId) => this.angehalten.has(runId), an: () => (this.einst['agent'] as Record<string, unknown>)['zwischenantwort'] !== false, etappen: true,
    tempo: Number(globalThis.localStorage?.getItem('mock.tempo')) || 1
  })
  private chatVon(runId: string): Session | undefined { const id = this.runs.find((r) => r.runId === runId)?.sessionId; return sessions.find((s) => s.id === id) }
  private pendingAsk: { runId: string; askId: string; resolve: () => void } | null = null // Welle 21

  connect(): void {
    this.setState('connecting')
    this.timers.push(setTimeout(() => {
      this.hello = { v: 1, pc: 'BEISPIEL-PC', clientId: 'mock' }
      this.setState('connected')
      this.readySubs.forEach((f) => f(this.hello!, false))
    }, 900))
  }
  close(): void { this.timers.forEach(clearTimeout); this.setState('closed') }
  on(ch: string, fn: (p: unknown) => void): () => void {
    let s = this.subs.get(ch); if (!s) { s = new Set(); this.subs.set(ch, s) }
    s.add(fn); return () => { s!.delete(fn) }
  }
  onState(fn: (s: ConnState) => void): () => void { this.stateSubs.add(fn); return () => { this.stateSubs.delete(fn) } }
  onReady(fn: (h: HelloInfo, re: boolean) => void): () => void { this.readySubs.add(fn); return () => { this.readySubs.delete(fn) } }

  private bg(f: (t: BgTaskInfo) => BgTaskInfo): void { this.hintergrund = this.hintergrund.map(f); this.emit(CH.BG_TASKS_CHANGED, this.hintergrund) }
  private setState(s: ConnState): void { this.state = s; this.stateSubs.forEach((f) => f(s)) }
  private emit(ch: string, payload: unknown): void { this.subs.get(ch)?.forEach((f) => f(payload)) }
  private ev(e: RunEvent): void { this.emit(CH.RUN_EVENT, e) }

  async call<T>(ch: string, ...args: unknown[]): Promise<T> {
    await new Promise((r) => setTimeout(r, ch === CH.CONTEXT_COMPRESS ? 2500 : 120))
    const a = args[0] as Record<string, unknown> | undefined
    const v = ((): unknown => {
      switch (ch) {
        case CH.SESSION_LIST: return sessions.map<SessionSummary>((s) => ({ id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, createdAt: s.createdAt, lastUserAt: zuletztGeschrieben(s), pinned: s.pinned, messageCount: s.messages.length, ...(s.noFolder ? { noFolder: true } : {}), ...(s.id === 's1' ? { stand: { text: '49 Tests grün', gut: true } } : s.id === 's5' ? { stand: { text: '1 Test rot', gut: false } } : {}), ...((s as { archived?: boolean }).archived ? { archived: true } : {}) }))
        case CH.SESSION_GET: { const s = sessions.find((x) => x.id === args[0]); if (!s) throw new Error('Sitzung nicht gefunden'); return structuredClone(s) }
        case CH.SESSION_CREATE: {
          // wie der PC (main/neuer-chat.ts): ein leerer neuer Chat je Ort genuegt; ohne Ordner = ohne Projekt
          const cwd = String(a?.cwd ?? ''), noFolder = !cwd
          const leer = sessions.findIndex((x) => !x.messages.length && x.title === 'Neue Unterhaltung' && (noFolder ? x.noFolder : x.cwd === cwd))
          const s = Object.assign(mkSession(leer >= 0 ? sessions[leer]!.id : `s${sessions.length + 1}-${Date.now()}`, 'Neue Unterhaltung', cwd || 'C:/Forge/workspace/heute', 0, []), noFolder ? { noFolder: true } : {})
          if (leer >= 0) sessions.splice(leer, 1)
          sessions.unshift(s)
          return structuredClone(s)
        }
        case CH.SESSION_RETITLE: {
          const s = sessions.find((x) => x.id === args[0])
          const t = s?.messages.filter((m) => m.role === 'user').map((m) => autoTitle(m.content)).find((x) => !isDefaultTitle(x))
          if (!s || !t) return { state: 'leer', title: s?.title ?? '' }
          const from = s.title
          s.title = t
          if (from !== t) this.emit(CH.TITLE_CHANGED, { sessionId: s.id, from, to: t, by: 'forge' })
          return { state: from === t ? 'gleich' : 'neu', title: t }
        }
        case CH.SESSION_SET_META: {
          const s = sessions.find((x) => x.id === a?.sessionId)
          // Welle 46b: wie am PC - meta.effort landet als effortPick (Wahl im Aufwand-Menue)
          const { effort, ...meta } = (a?.meta as Record<string, unknown>) ?? {}
          if (s) Object.assign(s, meta, effort !== undefined ? { effortPick: effort ?? undefined } : {})
          this.emit(CH.SESSIONS_CHANGED, null) // wie der PC: danach kommt die frische Liste
          return null
        }
        case CH.SETTINGS_GET: return structuredClone(this.einst)
        case CH.SETTINGS_SET: this.einst = structuredClone(args[0]) as Record<string, unknown>; return structuredClone(this.einst)
        case CH.SESSION_RENAME: { const s = sessions.find((x) => x.id === args[0]); if (s) Object.assign(s, { title: String(args[1]), titleManual: true }); this.emit(CH.SESSIONS_CHANGED, null); return null }
        case CH.SESSION_DELETE: { const i = sessions.findIndex((x) => x.id === args[0]); if (i >= 0) sessions.splice(i, 1); this.emit(CH.SESSIONS_CHANGED, null); return null }
        case CH.SESSION_TRASH: { const i = sessions.findIndex((x) => x.id === args[0]); if (i >= 0) this.korb.push(...sessions.splice(i, 1)); this.emit(CH.SESSIONS_CHANGED, null); return { id: args[0], purgeAt: Date.now() + 10_000 } }
        case CH.SESSION_RESTORE: { const i = this.korb.findIndex((x) => x.id === args[0]); if (i < 0) throw new Error('Der Chat ist nicht mehr im Papierkorb.'); sessions.push(...this.korb.splice(i, 1)); this.emit(CH.SESSIONS_CHANGED, null); return null }
        case CH.SESSION_FORK: { const s = sessions.find((x) => x.id === a?.sessionId)!; const n = { ...structuredClone(s), id: `f${Date.now()}`, parentId: s.id, title: `${s.title} (Abzweig)`, messages: structuredClone(s.messages.slice(0, Number(a?.messageIndex))), updatedAt: Date.now() }; sessions.unshift(n); return { session: structuredClone(n) } }
        case CH.CONTEXT_COMPRESS: { // Welle 91: zum Ansehen - dauert kurz, dann Zahlen und die Zusammenfassung wie vom PC
          const s = sessions.find((x) => x.id === a?.sessionId)
          const erg = { removedTokens: 35_800, before: 42_000, after: 6_200, text: 'Ziel: Diagramm für sieben Tage.\n\nFertig: Abruf und Umschalter. Offen: Test und Handy-Ansicht.' }
          if (s) s.kuerzungen = [...(s.kuerzungen ?? []), { id: String(a?.id ?? `k-${Date.now()}`), method: 'summarize', at: Date.now(), endAt: Date.now(), nach: s.messages.length, stand: 'fertig', before: erg.before, after: erg.after, text: erg.text }]
          return erg
        }
        case CH.VERIFY_NOW: return { ok: true, command: 'npm test', output: 'VERIFY GRÜN\nexit 0 in 3100ms\n✓ test/zeit.test.ts  8 Tests\n\nTests  49 passed (49)' }
        case CH.SKILLS_LIST: return [{ name: 'testfaelle', description: 'Schreibt zuerst einen Test, der den Fehler zeigt', scope: 'project', path: '' }]
        case CH.STEP_ABORT: return true
        case CH.ATTACH_IMAGE_URL: return beispielBild(String(a?.file))
        case CH.ATTACH_SAVE_IMAGE: return { path: `C:\\Daten\\attachments\\${String(a?.name)}`, image: { name: String(a?.name), file: 'mock-2.png', mime: 'image/png', w: 412, h: 892, tokens: 300 } }
        case CH.REMOTE_DATEI: return { path: `C:\\Daten\\attachments\\handy\\${String(a?.name)}` }
        case CH.REMOTE_SEITE: return { adresse: 'http://localhost:5173', titel: 'Wetter', bild: beispielBild('mock-2.png'), seiten: ['http://localhost:5173', 'index.html'] }
        case CH.REMOTE_SEITE_AUF: this.seite = new BeispielSeite(Number(a?.breite), Number(a?.hoehe), Number(a?.dichte), !!a?.dunkel); return { id: 'h1', adresse: 'http://localhost:5173/', seiten: ['http://localhost:5173/', 'index.html'] }
        case CH.REMOTE_SEITE_BILD: if (!this.seite) throw new Error('Die Seite ist zu.'); return this.seite.warte(Number(a?.nach))
        case CH.REMOTE_SEITE_TUN: this.seite?.tun(Number(a?.nr), a?.taten as never); return true
        case CH.REMOTE_SEITE_ZU: this.seite = null; return true
        case CH.FILES_SUGGEST: return DATEIEN.filter((f) => f.toLowerCase().includes(String(a?.query ?? '').toLowerCase())).map((path) => ({ path, isDir: false }))
        case CH.TREE_LIST: { const d = String(a?.dir ?? ''); const l = d ? DATEIEN.filter((f) => f.startsWith(`${d}/`)).map((f) => ({ name: f.slice(d.length + 1), dir: false })) : [{ name: 'src', dir: true }, { name: 'test', dir: true }, { name: 'index.html', dir: false }, { name: 'package.json', dir: false }, { name: 'vite.config.ts', dir: false }]; return { entries: l, total: l.length } }
        case CH.FILE_READ: return { path: String(a?.path), content: 'export function kopf(tag: Tag) {\n  // Datum mit Zeitzone\n  return tag.datum.toLocaleDateString("de-DE")\n}\n', language: 'typescript' }
        case CH.FOLDERS_GET: return { project: PROJECTS[0], name: 'wetter-app', folders: [{ path: PROJECTS[0], access: 'aendern', name: 'wetter-app', main: true }] }
        case CH.FOLDERS_RECENT: return PROJECTS.map((path) => ({ path, name: path.split('\\').pop() }))
        case CH.FOLDERS_SET: return { before: [], added: [] }
        case CH.RUN_CHANGES: return { runId: String(args[0]), sessionId: 's1', cwd: PROJECTS[0], canUndo: true, changes: [{ path: 'test/zeit.test.ts', kind: 'modified', backedUp: true, added: 22, removed: 0 }, { path: 'src/zeit.ts', kind: 'modified', backedUp: true, added: 14, removed: 8 }, { path: 'src/verlauf.ts', kind: 'modified', backedUp: true, added: 3, removed: 5 }] }
        case CH.RUN_FILE_DIFF: return { runId: String(a?.runId), path: String(a?.path), hash: '', hunks: [{ id: 0, oldStart: 37, oldCount: 3, newStart: 37, newCount: 3, added: 3, removed: 2, lines: [{ kind: '-', text: 'for (let i = 0; i < 24; i++) {' }, { kind: '-', text: '  d.setHours(i)' }, { kind: '+', text: 'const ende = tagesEnde(tag, zone)' }, { kind: '+', text: 'for (let t = start; t < ende; t += STUNDE) {' }, { kind: ' ', text: '  liste.push(…)' }] }] }
        case CH.MEMORY_ADD: { const p = { id: `n${Date.now()}`, title: String(a?.title), body: '', tags: [], links: [], project: (a?.project as string | null) ?? null, createdAt: Date.now(), updatedAt: Date.now(), uses: 0 }; this.memory = [p, ...this.memory]; return p }
        case CH.MEMORY_UPDATE: this.memory = this.memory.map((p) => (p.id === a?.id ? { ...p, ...(a as object) } : p)); return this.memory.find((p) => p.id === a?.id) ?? null
        case CH.MEMORY_DELETE: { const ids = new Set(([] as unknown[]).concat(args[0])); this.memory = this.memory.filter((p) => !ids.has(p.id)); return null }
        case CH.MEMORY_RESTORE: this.memory = [...(([] as unknown[]).concat(args[0]) as MemoryPoint[]), ...this.memory]; return args[0]
        case CH.VERIFY_REMEMBERED: return this.pruef.map((x) => ({ ...x, at: now }))
        case CH.VERIFY_SET: { const c = String(a?.cwd ?? ''); this.pruef = this.pruef.filter((x) => x.cwd !== c); if (typeof a?.merken === 'string') this.pruef.push({ cwd: c, command: a.merken }); return true }
        case CH.RULES_GLOBAL_GET: case CH.RULES_PROJECT_GET: return this.regel(String(a?.cwd ?? ''))
        case CH.RULES_GLOBAL_SET: case CH.RULES_PROJECT_SET: { const o = String(a?.cwd ?? ''); if (this.regel(o).content !== a?.expectCurrent) throw new Error('Die Regeln haben sich inzwischen geändert.'); this.regeln[o] = String(a?.content); return this.regel(o) }
        case CH.KNOWLEDGE_LIST: return [{ id: 'k1', name: 'design-system', path: 'C:\\Projekte\\design-system', enabled: true, files: 42, chunks: 310, indexedAt: now }]
        case CH.BG_TASK_LIST: return this.hintergrund
        case CH.BG_TASK_OUTPUT: return BG_AUSGABE[String(a?.id)] ?? ''
        case CH.BG_TASK_STOP: this.bg((t) => (t.id === a?.id ? { ...t, status: 'aborted', finishedAt: Date.now() } : t)); return true
        case CH.BG_TASK_DISMISS: this.hintergrund = this.hintergrund.filter((t) => t.id !== a?.id); this.bg((t) => t); return true
        case CH.BG_TASK_FRONT: this.bg((t) => (t.id === a?.id ? { ...t, status: 'done', finishedAt: Date.now() } : t)); return { ok: true }
        case CH.BG_TASK_MOVE: return { ok: true }
        case CH.BG_TASK_STEP: return { ok: true, id: 'b9' }
        case CH.BG_TASK_START: { const t: BgTaskInfo = { id: `b${Date.now()}`, kind: 'auftrag', sessionId: 's2', cwd: String(a?.cwd ?? ''), prompt: String(a?.prompt), title: String(a?.prompt).slice(0, 50), status: 'queued', startedAt: Date.now(), step: '', sandboxed: false }; this.hintergrund = [t, ...this.hintergrund]; this.bg((x) => x); return t }
        case CH.PROJECTS_LIST: return [...PROJECTS]
        case CH.PROJECT_DELETE: return this.deleteProject(String(a?.cwd), a?.chats === 'delete' ? 'delete' : 'move')
        case CH.REMOTE_SNAPSHOT: return { runs: this.runs, permissions: [], steer: this.zwischen.stand(), live: { 'r-bg': { content: '', reasoning: 'Prüfe den Integrator …', step: { name: 'read_file', path: 'src/physics/step.cpp' } } } }
        case CH.RUN_STEER: {
          const l = (a?.attachments as string[] | undefined) ?? [], bild = (p: string): boolean => /\.(png|jpe?g|webp)$/i.test(p), name = (p: string): string => p.split(/[\\/]/).pop()!
          const images: ChatImage[] = l.filter(bild).map((p) => ({ name: name(p), file: 'mock-2.png', mime: 'image/png', w: 412, h: 892, tokens: 300 })), attachments = l.filter((p) => !bild(p)).map(name)
          return this.zwischen.hat(String(a?.runId)) ? this.zwischen.steer(String(a?.runId), { text: String(a?.text), ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}) }) : null
        }
        case CH.RUN_STEER_NOW: return this.zwischen.jetzt(String(a?.runId), String(a?.id))
        case CH.RUN_STEER_CANCEL: return this.zwischen.zurueck(String(a?.runId), String(a?.id))
        case CH.RUN_STEER_EDIT: return this.zwischen.aendern(String(a?.runId), String(a?.id), String(a?.text))
        case CH.RUN_LIST: return this.runs
        case CH.RUN_START: return this.startRun(String(a?.sessionId), String(a?.userInput))
        case CH.RUN_ABORT: this.abort(String(args[0])); return null
        case CH.ASK_REPLY: { const p = this.pendingAsk; if (!p || p.askId !== a?.askId) return false; this.pendingAsk = null; this.emit(CH.ASK_RESOLVED, { runId: p.runId, askId: p.askId }); p.resolve(); return true }
        case CH.RUN_GPU_YIELD: return true // Welle 30: Vorziehen / Pruefung pausieren (Mock: nichts zu tun)
        case CH.PERMISSION_REPLY: { const p = this.pendingPerm; this.pendingPerm = null; p?.(!!a?.allow); this.emit(CH.PERMISSION_RESOLVED, { runId: a?.runId, callId: a?.callId }); return null }
        case CH.SERVER_STATUS: return this.server
        case CH.SERVER_START: this.server = { ...this.server, state: 'running', startedAt: Date.now() }; return { ok: true, status: this.server }
        case CH.SERVER_STOP: this.server = { ...this.server, state: 'stopped', startedAt: null }; return this.server
        case CH.KEEP_AWAKE_GET: return this.keep
        case CH.KEEP_AWAKE_SET: this.keep = !!args[0]; return this.keep
        case CH.MODELS_INFO: return { status: 'ok', models: [{ id: 'Qwen3.8-27B-lokal' }, { id: 'Qwen3.8-8B-lokal' }], current: 'Qwen3.8-27B-lokal', fromCache: false, fetchedAt: Date.now(), effortCaps: { family: 'default', early: true } }
        case CH.MEMORY_LIST: return this.memory
        case CH.USAGE_STATS: return mockUsage()
        default: return null
      }
    })()
    return v as T
  }

  /** Welle 18c: wie der PC - Chats des Projekts loeschen oder nach "Ohne Projekt" verschieben, Projekt aus der Liste. */
  private deleteProject(cwd: string, chats: 'delete' | 'move'): { projects: string[]; deleted: number; moved: number } {
    let deleted = 0, moved = 0
    for (let i = sessions.length - 1; i >= 0; i--) {
      const s = sessions[i]
      if (s.noFolder || !samePath(s.cwd, cwd)) continue
      if (chats === 'delete') { sessions.splice(i, 1); deleted++ } else { s.noFolder = true; s.cwd = 'C:\\Users\\demo\\AppData\\Roaming\\Forge\\workspace\\2026-01-01'; moved++ }
    }
    for (let i = PROJECTS.length - 1; i >= 0; i--) if (samePath(PROJECTS[i], cwd)) PROJECTS.splice(i, 1)
    this.emit(CH.SESSIONS_CHANGED, null)
    return { projects: [...PROJECTS], deleted, moved }
  }

  private abort(runId: string): void {
    if (this.zwischen.hat(runId)) { this.angehalten.add(runId); return } // meldet sein Ende selbst
    this.timers.forEach(clearTimeout); this.timers = []
    if (this.pendingAsk?.runId === runId) { this.emit(CH.ASK_RESOLVED, { runId, askId: this.pendingAsk.askId }); this.pendingAsk = null }
    this.finish(runId, 'aborted')
  }

  private finish(runId: string, status: 'success' | 'aborted'): void {
    this.runs = this.runs.map((r) => (r.runId === runId ? { ...r, status, endedAt: Date.now() } : r))
    this.emit(CH.RUN_LIST_CHANGED, this.runs)
    this.ev({ type: 'done', runId, status, finalMessage: '', verifyGreen: status === 'success' })
  }

  /** ausWartenden: Folgeauftrag aus Nachrichten, die der vorige nicht mehr lesen konnte (wie main/runs.ts deferSteer). */
  private zwischenLauf(s: Session, input: string, ausWartenden?: { id: string }[]): { runId: string; title: string } {
    const runId = `r${++this.runN}`
    this.runs = [{ runId, sessionId: s.id, title: s.title, status: 'running', startedAt: Date.now(), verifyGreen: false }, ...this.runs]
    this.emit(CH.RUN_LIST_CHANGED, this.runs)
    const los = async (): Promise<void> => {
      await new Promise((r) => setTimeout(r, ausWartenden ? 900 : 200))
      const m: ChatMessage = { role: 'user', content: input, createdAt: Date.now(), runId, delivery: 'read', ...(ausWartenden ? { steerId: ausWartenden.map((n) => n.id).join(' ') } : {}) }
      s.messages.push(m)
      this.ev({ type: 'message', runId, message: m })
      const e = await this.zwischen.lauf(runId)
      s.runRecords = { ...s.runRecords, [runId]: { status: e.status, endedAt: Date.now(), ...this.zwischen.summe(runId) } }
      this.finish(runId, e.status)
      this.zwischen.nachEnde(runId, e)
      if (e.status === 'success' && e.rest.length) this.zwischenLauf(s, e.rest.map((n) => n.text).join('\n\n'), e.rest)
    }
    void los()
    return { runId, title: s.title }
  }

  private startRun(sessionId: string, input: string): { runId: string; title?: string } {
    const s = sessions.find((x) => x.id === sessionId)
    if (s && ZWISCHEN_AUFTRAG.test(input)) {
      if (s.title === 'Neue Unterhaltung') { s.title = 'Exportseite umbauen'; this.emit(CH.SESSIONS_CHANGED, null) }
      return this.zwischenLauf(s, input)
    }
    const runId = `r${++this.runN}`
    // Welle 26b: Titel sofort (wie der PC) und Liste melden
    if (s) { s.messages.push({ role: 'user', content: input, createdAt: Date.now(), runId }); if (s.title === 'Neue Unterhaltung') { s.title = input.replace(/\s+/g, ' ').trim().slice(0, 48); this.emit(CH.SESSIONS_CHANGED, null) } }
    this.runs = [{ runId, sessionId, title: s?.title ?? input, status: 'running', startedAt: Date.now(), verifyGreen: false }, ...this.runs]
    this.emit(CH.RUN_LIST_CHANGED, this.runs)
    let t = 300
    const at = (ms: number, fn: () => void): void => { t += ms; this.timers.push(setTimeout(fn, t)) }
    at(0, () => this.ev({ type: 'message', runId, message: { role: 'user', content: input, createdAt: Date.now(), runId } }))
    at(1400, () => this.ev({ type: 'tasks', runId, tasks: [{ id: 't1', title: 'Code lesen', files: ['src/App.tsx'], status: 'running' }, { id: 't2', title: 'Änderung schreiben', files: ['src/App.tsx'], status: 'open' }, { id: 't3', title: 'Tests ausführen', files: [], status: 'open' }] }))
    const think = 'Ich prüfe zuerst, welche Dateien betroffen sind, dann ändere ich nur das Nötige.'
    for (const w of think.split(/(?<= )/)) at(40, () => this.ev({ type: 'token', runId, channel: 'reasoning', text: w }))
    at(200, () => this.ev({ type: 'tool_pending', runId, index: 0, name: 'read_file', path: 'src/App.tsx' }))
    const c1 = `${runId}-c1`
    at(500, () => this.ev({ type: 'message', runId, message: { role: 'assistant', content: '', reasoning: think, createdAt: Date.now(), toolCalls: [{ id: c1, name: 'read_file', arguments: { path: 'src/App.tsx' } }] } }))
    at(10, () => this.ev({ type: 'tool_call', runId, call: { id: c1, name: 'read_file', arguments: { path: 'src/App.tsx' } } }))
    at(600, () => this.ev({ type: 'tool_result', runId, callId: c1, name: 'read_file', ok: true, output: 'export default function App() {\n  return <main>…</main>\n}', durationMs: 12 }))
    at(100, () => this.ev({ type: 'context_stats', runId, stats: { contextWindow: 65536, usedTokens: 30100, usedPct: 46, lastPromptTokens: 29000, lastCompletionTokens: 1100, tokensPerSecond: 41, lastResponseMs: 4000, compressThresholdPct: 80 } }))
    at(1500, () => this.ev({ type: 'tasks', runId, tasks: [{ id: 't1', title: 'Code lesen', files: ['src/App.tsx'], status: 'done' }, { id: 't2', title: 'Änderung schreiben', files: ['src/App.tsx'], status: 'running' }, { id: 't3', title: 'Tests ausführen', files: [], status: 'open' }] }))
    at(200, () => this.ev({ type: 'tool_pending', runId, index: 0, name: 'run_command' }))
    const c2 = `${runId}-c2`
    // Welle 21: Stichwort "rückfrage"/"frag mich" -> Rueckfrage mit Antwort-Auswahl (erfundene Beispiel-Fragen) statt Freigabe
    if (/rückfrage|frag mich/i.test(input)) {
      const askId = `${runId}-ask`
      at(300, () => {
        this.ev({ type: 'tool_call', runId, call: { id: c2, name: 'ask_user', arguments: {} } })
        this.ev({ type: 'ask_user', runId, askId, questions: [
          { header: 'Speicherort', question: 'Wo sollen die Ergebnisse gespeichert werden?', multiSelect: false, recommended: 0, options: [{ label: 'JSON-Datei', description: 'Einfach, eine Datei im Projektordner' }, { label: 'SQLite', description: 'Datenbank, gut für viele Einträge' }] },
          { header: 'Funktionen', question: 'Welche Funktionen brauchst du zusätzlich?', multiSelect: true, options: [{ label: 'Export', description: 'Ergebnisse als CSV' }, { label: 'Suche', description: 'Nach Text filtern' }, { label: 'Sortieren', description: 'Nach Datum oder Name' }] }
        ] })
        this.pendingAsk = { runId, askId, resolve: () => this.continueRun(runId, c2, true) }
      })
      return { runId }
    }
    const cmd = { id: c2, name: 'run_command', arguments: { command: 'npm test -- --run' } }
    at(500, () => this.ev({ type: 'message', runId, message: { role: 'assistant', content: '', createdAt: Date.now(), toolCalls: [cmd] } }))
    at(10, () => {
      this.ev({ type: 'tool_call', runId, call: cmd })
      this.ev({ type: 'permission_request', runId, call: cmd })
      this.pendingPerm = (allow) => this.continueRun(runId, c2, allow)
    })
    return { runId, ...(s ? { title: s.title } : {}) }
  }

  private continueRun(runId: string, callId: string, allow: boolean): void {
    let t = 0
    const at = (ms: number, fn: () => void): void => { t += ms; this.timers.push(setTimeout(fn, t)) }
    at(700, () => this.ev(allow
      ? { type: 'tool_result', runId, callId, name: 'run_command', ok: true, output: ' ✓ 12 Tests bestanden', durationMs: 2300 }
      : { type: 'tool_result', runId, callId, name: 'run_command', ok: false, output: 'Vom Benutzer abgelehnt.', durationMs: 0 }))
    at(200, () => this.ev({ type: 'syntax_check', runId, path: 'src/App.tsx', ok: true, output: '', durationMs: 340 }))
    at(300, () => this.ev({ type: 'tasks', runId, tasks: [{ id: 't1', title: 'Code lesen', files: [], status: 'done' }, { id: 't2', title: 'Änderung schreiben', files: [], status: 'done' }, { id: 't3', title: 'Tests ausführen', files: [], status: allow ? 'done' : 'failed' }] }))
    const answer = allow
      ? 'Erledigt. Ich habe die Änderung eingebaut und **alle Tests sind grün**.\n\n```bash\nnpm test -- --run\n```\n\n| Datei | Änderung |\n|---|---|\n| `src/App.tsx` | +8 −2 |'
      : 'Okay, ich habe die Tests **nicht** ausgeführt. Die Änderung ist eingebaut, aber ungeprüft.'
    for (const w of answer.split(/(?<= )/)) at(35, () => this.ev({ type: 'token', runId, channel: 'content', text: w }))
    at(400, () => this.ev({ type: 'message', runId, message: { role: 'assistant', content: answer, createdAt: Date.now() } }))
    at(100, () => {
      const run = this.runs.find((r) => r.runId === runId)
      const s = sessions.find((x) => x.id === run?.sessionId)
      if (s) s.messages.push({ role: 'assistant', content: answer, createdAt: Date.now() })
      this.finish(runId, 'success')
    })
  }
}

function mockUsage(): UsageOverview {
  const days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(now - (29 - i) * 24 * H)
    const count = Math.max(0, Math.round(8 + 7 * Math.sin(i / 2.3) + (i % 5)))
    return { date: d.toISOString().slice(0, 10), count, tokens: count * 4200 }
  })
  return {
    range: '30d', sessions: 41, messages: 187, toolRounds: 932, totalTokens: 6_420_000, promptTokens: 5_900_000, completionTokens: 520_000,
    activeDays: 24, peakHour: 21, favoriteModel: 'Qwen3.8-27B-lokal', byModel: [{ model: 'Qwen3.8-27B-lokal', messages: 170, tokens: 6_100_000 }, { model: 'Qwen3.8-8B-lokal', messages: 17, tokens: 320_000 }],
    days, hours: Array.from({ length: 24 }, (_, h) => Math.round(10 * Math.exp(-((h - 21) ** 2) / 18) + 4 * Math.exp(-((h - 10) ** 2) / 8)))
  }
}
