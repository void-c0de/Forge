// Welle 74, Teil „Liste“: Das Neueste steht oben - und nur Anlegen und selbst Schreiben machen einen Chat neu (docs/design/DESIGN.md, "Chats
// ordnen und benennen"). Geprueft wird die gemeinsame Regel (core/chat-ordnung.ts) an PC und App, dann im echten Hauptprozess jeder Weg, der
// updatedAt anfasst. Sitzungen in Temp-Ordnern, Agent gestubbt, nur erfundene Testdaten.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, RunEvent, RunOptions, Session, SessionSummary, Settings } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', channels: [] as string[], settings: null as unknown as Settings }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain: { handle: () => undefined }, powerSaveBlocker: {} }))
vi.mock('../src/main/bus', () => ({ emitToSinks: (channel: string) => { h.channels.push(channel) } }))
vi.mock('../src/main/settings', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/core/types')
  h.settings = { ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, autoStart: false }, agent: { ...DEFAULT_SETTINGS.agent, gitCheckpoints: false, commandRules: [], prewarm: false } }
  return {
    loadSettings: () => h.settings, saveSettings: (s: Settings) => s, dataDir: () => { mkdirSync(h.dir, { recursive: true }); return h.dir },
    writeJsonAtomic: (p: string, d: unknown) => { writeFileSync(p + '.tmp', JSON.stringify(d), 'utf8'); renameSync(p + '.tmp', p) }
  }
})
vi.mock('../src/main/keyword-rules', () => ({ createKeywordRulesApi: () => ({}) }))
vi.mock('../src/main/services', () => ({ memoryStore: {}, usageStore: { record: () => undefined }, serverManager: { status: async () => ({ state: 'running' }) } }))
vi.mock('../src/main/knowledge', () => ({ knowledgeApi: {} }))
vi.mock('../src/main/skills', () => ({ skillsApi: {} }))
vi.mock('../src/main/attachments', () => ({ readAttachments: () => [] }))
vi.mock('../src/main/backups', () => ({ backupApi: undefined, finishRunBackup: () => undefined }))
vi.mock('../src/main/git-checkpoints', () => ({ gitCheckpoints: null }))
vi.mock('../src/main/notify', () => ({ notifyRunEvent: () => undefined }))
vi.mock('../src/main/models', () => ({ modelLoadState: async () => 'loaded', modelFallbackText: () => '', resolveModelId: async (_d: unknown, w: string) => ({ id: w }) }))
vi.mock('../src/main/server', () => ({ modelHealthy: async () => true }))

import { agent, isSessionRunBusy, startRun, steerRun } from '../src/main/runs'
import {
  appendMessages, applyModelTitle, createSession, deleteProject, flushSessions, forkSession, getSession, listProjects, listSessions, merkeEigeneNachricht, noteRunMemory, recordRunOutcome,
  rememberProject, renameSession, replaceMessages, restoreSession, setMessageDelivery, setSessionMeta, trashSession, truncateSession, updateRunDiff
} from '../src/main/sessions'
import { neuerChat } from '../src/main/neuer-chat'
import { hatAngefangenes, speichereEntwurf } from '../src/main/entwuerfe'
import { letzteEigene, neuBei, ordneChats, zuletzt, zuletztGeschrieben } from '../src/core/chat-ordnung'
import { ausschnitt, BLOCK_MAX, gleicheBehalten, leiste, reihenfolge } from '../src/renderer/src/lib/leiste'
import { groupAppSessions } from '../mobile/src/lib/sessions'

const A = 'C:\\Erfunden\\wetter', B = 'C:\\Erfunden\\notizen'
const S = (id: string, cwd: string, neu: number, x: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: id, cwd, updatedAt: 1, createdAt: 1, lastUserAt: neu, messageCount: 2, ...x })

describe('Die Regel (PC und App dieselbe)', () => {
  const liste = [
    S('a1', A, 100), S('a2', A, 300), S('fest', A, 5, { pinned: true }), S('b1', B, 200), S('frei', 'C:\\x', 250, { noFolder: true }),
    S('unter', `${B}\\src`, 150), S('zweig', A, 120, { parentId: 'a1' }), S('weg', B, 999, { archived: true, pinned: true })
  ]
  it('Bloecke nach ihrem neuesten Chat, „Ohne Projekt“ mittendrin, Angeheftete oben in ihrem Block, Abzweige unter ihrem Chat', () => {
    const { bloecke, archiv } = ordneChats(liste, { projects: [B, A] })
    expect(bloecke.map((b) => b.cwd)).toEqual([A, '', B])
    expect(bloecke[0]!.chats.map((c) => [c.chat.id, ...c.zweige.map((z) => z.id)])).toEqual([['fest'], ['a2'], ['a1', 'zweig']])
    expect(bloecke[2]!.chats.map((c) => c.chat.id)).toEqual(['b1', 'unter'])
    expect(archiv.map((c) => c.id)).toEqual(['weg'])
  })
  it('Leiste am PC und Liste in der App zeigen dieselbe Reihenfolge', () => {
    const pc = leiste({ sessions: liste, runs: [], projects: [B, A] })
    const app = groupAppSessions(liste, '', [B, A])
    expect(app.groups.map((g) => g.items.map((s) => s.id))).toEqual(pc.gruppen.map((g) => g.chats.flatMap((c) => [c.item, ...c.zweige].map((i) => i.summary.id))))
    expect([...app.groups[0]!.zweige]).toEqual(['zweig'])
    expect(zuletzt(liste).map((s) => s.id)).toEqual(['a2', 'frei', 'b1', 'unter'])
  })
  it('ein angehefteter Abzweig steht als eigene Zeile oben in seinem Projekt, am PC und am Handy', () => {
    const mit = liste.map((c) => (c.id === 'zweig' ? { ...c, pinned: true } : c)).concat(S('enkel', A, 110, { parentId: 'zweig' }))
    const zeilen = [['zweig', 'enkel'], ['fest'], ['a2'], ['a1']]
    expect(ordneChats(mit, { projects: [B, A] }).bloecke[0]!.chats.map((c) => [c.chat.id, ...c.zweige.map((z) => z.id)])).toEqual(zeilen)
    expect(groupAppSessions(mit, '', [B, A]).groups[0]!.items.map((c) => c.id)).toEqual(zeilen.flat())
    // sein Chat zieht um: der Abzweig bleibt, wo er steht
    const weiter = mit.map((c) => (c.id === 'a1' ? { ...c, project: B } : c))
    expect(ordneChats(weiter, { projects: [B, A] }).bloecke[0]!.chats.map((c) => c.chat.id)).toEqual(['zweig', 'fest', 'a2'])
    // geloest: wieder unter seinem Chat
    expect(ordneChats(liste, { projects: [B, A] }).bloecke[0]!.chats.map((c) => c.chat.id)).toEqual(['fest', 'a2', 'a1'])
  })
  it('„Neuer Chat“ aus einem Chat heraus: dort, wo er in der Leiste steht, nicht in seinem Arbeitsordner', () => {
    const wo = (x: Partial<SessionSummary>): string | null => neuBei(S('x', B, 1, x))
    expect(wo({})).toBe(B)
    expect(wo({ project: A })).toBe(A) // verschoben
    expect(wo({ project: '' })).toBeNull() // lose, arbeitet aber in einem Ordner
    expect(wo({ noFolder: true })).toBeNull()
    expect(wo({ noFolder: true, project: A })).toBe(A) // ohne Ordner angelegt, spaeter in ein Projekt gezogen
  })
  it('updatedAt zaehlt nicht mehr; nur bei einem aelteren PC ohne lastUserAt', () => {
    expect(ordneChats([S('alt', A, 1, { updatedAt: 9e9 }), S('neu', A, 2)]).bloecke[0]!.chats.map((c) => c.chat.id)).toEqual(['neu', 'alt'])
    const ohne = (id: string, updatedAt: number): SessionSummary => ({ id, title: id, cwd: A, updatedAt })
    expect(ordneChats([ohne('x', 1), ohne('y', 2)]).bloecke[0]!.chats.map((c) => c.chat.id)).toEqual(['y', 'x'])
  })
  it('Schreiben in einem Abzweig bringt seinen Chat samt Block nach oben', () => {
    const { bloecke } = ordneChats([...liste.filter((s) => s.id !== 'zweig'), S('zweig', A, 400, { parentId: 'a1' })], { projects: [B, A] })
    expect(bloecke[0]!.chats.map((c) => c.chat.id)).toEqual(['fest', 'a1', 'a2'])
  })
  it('angeheftete Projekte zuerst; ein Projekt ohne Chats steht ueber denen, die laenger nicht benutzt wurden', () => {
    const { bloecke } = ordneChats(liste, { projects: ['C:\\Erfunden\\leer', B, A], angeheftet: [B], leere: true })
    expect(bloecke.map((b) => b.cwd)).toEqual([B, 'C:\\Erfunden\\leer', A, ''])
  })
  it('mehr als 8 Chats: 8 und „Mehr (12)“; der offene ist nie versteckt, Weiterschalten folgt dem, was dasteht', () => {
    const viele = Array.from({ length: 20 }, (_, i) => S(`n${i}`, A, 100 - i))
    const l = leiste({ sessions: viele, runs: [], projects: [A] })
    const g = l.gruppen[0]!
    expect([ausschnitt(g, {}).chats.length, ausschnitt(g, {}).mehr]).toEqual([BLOCK_MAX, 12])
    const mitOffenem = ausschnitt(g, { offen: 'n15' })
    expect([mitOffenem.chats.at(-1)!.item.summary.id, mitOffenem.mehr]).toEqual(['n15', 11])
    expect(ausschnitt(g, { ganz: () => true })).toMatchObject({ mehr: 0 })
    expect(reihenfolge(l, { offen: 'n15' })).toEqual([...viele.slice(0, 8).map((s) => s.id), 'n15'])
    expect(reihenfolge(l, { zu: () => true, offen: 'n15' })).toEqual(['n15'])
    expect(leiste({ sessions: viele, runs: [{ runId: 'r', sessionId: 'n12', title: '', status: 'running', startedAt: 1, verifyGreen: false }], projects: [A] }).gruppen.map((x) => ausschnitt(x, {}).mehrLaeuft)).toEqual([true])
  })
  it('neu geladene Liste: Unveraendertes behaelt sein Objekt (React zeichnet nur, was sich geaendert hat)', () => {
    const alt = [S('a', A, 1), S('b', A, 2)]
    const gleich = structuredClone(alt)
    expect(gleicheBehalten(alt, gleich)).toBe(alt)
    const neu = gleicheBehalten(alt, [S('a', A, 1), S('b', A, 3)])
    expect(neu[0]).toBe(alt[0])
    expect(neu[1]).not.toBe(alt[1])
  })
  it('letzte eigene Nachricht: Hinweise von Forge und Fix-Laeufe des Pruefers zaehlen nicht', () => {
    const m = (content: string, createdAt: number, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'user', content, createdAt, ...x })
    const messages = [m('Meine Frage', 10), { role: 'assistant' as const, content: 'x', createdAt: 20 }, m('[Harness] Kontext', 30), m('Behebe die Befunde', 40, { fixRun: 'r1' }), { ...m('Wie heißt dieser Chat?', 50), hidden: 'title' }]
    expect(letzteEigene(messages)).toBe(10)
    expect(zuletztGeschrieben({ messages, createdAt: 5 })).toBe(10)
    expect(zuletztGeschrieben({ messages: [], createdAt: 5 })).toBe(5)
    expect(zuletztGeschrieben({ messages, createdAt: 5, lastUserAt: 77 })).toBe(77)
  })
})

// ---- echter Hauptprozess ----
let proj = '', andere = ''
let laeufe: { o: RunOptions; on: (e: RunEvent) => void; fertig: () => void }[] = []
beforeEach(async () => {
  h.dir = await mkdtemp(join(tmpdir(), 'forge-w74-liste-'))
  proj = await mkdtemp(join(tmpdir(), 'forge-w74-proj-')); mkdirSync(join(proj, 'src'))
  andere = await mkdtemp(join(tmpdir(), 'forge-w74-andere-'))
  h.channels.length = 0
  laeufe = []
  vi.spyOn(agent, 'startRun').mockImplementation(async (o: RunOptions, on: (e: RunEvent) => void) => {
    await new Promise<void>((r) => laeufe.push({ o, on, fertig: r }))
    on({ type: 'done', runId: o.runId, status: 'success', finalMessage: 'Fertig', verifyGreen: false })
  })
})
afterEach(async () => {
  for (const l of laeufe) l.fertig()
  await new Promise((r) => setTimeout(r, 30))
  flushSessions({ forget: true })
  vi.restoreAllMocks()
  for (const d of [h.dir, proj, andere]) await rm(d, { recursive: true, force: true })
})
const datei = (id: string): string => join(h.dir, 'sessions', `${id}.json`)
const reihe = (): string[] => leiste({ sessions: listSessions(), runs: [], projects: listProjects() }).gruppen.flatMap((g) => g.chats.map((c) => c.item.summary.title))
const eigene = (text: string, at: number): ChatMessage => ({ role: 'user', content: text, createdAt: at })
/** Alter Chat, wie ihn fruehere Versionen geschrieben haben (ohne lastUserAt). */
function alterChat(titel: string, cwd: string, geschrieben: number): string {
  const s = createSession(cwd, 'auto', 'm')
  const j: Session = { ...getSession(s.id), title: titel, createdAt: geschrieben - 50, updatedAt: geschrieben + 5, messages: [eigene(`Frage zu ${titel}`, geschrieben), { role: 'assistant', content: 'Antwort', createdAt: geschrieben + 5 }] }
  flushSessions({ forget: true })
  writeFileSync(datei(s.id), JSON.stringify(j))
  return s.id
}

describe('Nichts ausser eigenem Schreiben und Anlegen verschiebt einen Chat', () => {
  it('alte Chats: Zeit aus der letzten eigenen Nachricht, ohne die Datei anzufassen', () => {
    const id = alterChat('Alt', proj, 5000)
    const alt = new Date(2020, 1, 1)
    utimesSync(datei(id), alt, alt)
    expect(listSessions().find((s) => s.id === id)).toMatchObject({ lastUserAt: 5000 })
    expect(statSync(datei(id)).mtimeMs).toBe(alt.getTime())
    expect(readFileSync(datei(id), 'utf8')).not.toContain('lastUserAt')
  })
  it('jeder andere Weg, der die Sitzung aendert, laesst die Reihenfolge stehen', () => {
    const unten = alterChat('Unten', proj, 1000), oben = alterChat('Oben', proj, 2000)
    void oben
    expect(reihe()).toEqual(['Oben', 'Unten'])
    const wege: [string, () => unknown][] = [
      ['umbenennen', () => { renameSession(unten, 'Unten'); setSessionMeta(unten, { title: 'Unten' }) }],
      ['Stichwoerter, Aufwand', () => setSessionMeta(unten, { tags: ['x'], effort: 'high' })],
      ['Lesebestaetigung', () => { appendMessages(unten, [{ ...eigene('Noch eine', 1001), delivery: 'sent' }], null); setMessageDelivery(unten, { runId: 'r', createdAt: 1001, state: 'read' }) }],
      ['Antwort eines Laufs im Hintergrund', () => appendMessages(unten, [{ role: 'assistant', content: 'Fertig', createdAt: Date.now() }], null)],
      ['Hinweis von Forge', () => appendMessages(unten, [eigene('[Harness] Neuer Fakt', Date.now())], null)],
      ['Lauf fertig', () => recordRunOutcome(unten, 'r', { status: 'success', endedAt: Date.now(), added: 3, removed: 1 })],
      ['Lernen', () => noteRunMemory(unten, 'r', { learned: [] })],
      ['Zeilen neu gezaehlt', () => updateRunDiff(unten, 'r', { added: 1, removed: 0 })],
      ['Verlauf komprimiert', () => replaceMessages(unten, getSession(unten).messages.slice(-1), null)],
      ['Abzweig', () => { const f = forkSession(unten, 1); setSessionMeta(f.id, { title: 'Zweig' }) }],
      ['geloescht und zurueckgeholt', () => { trashSession(unten); restoreSession(unten) }]
    ]
    for (const [name, tun] of wege) { tun(); expect([name, reihe()]).toEqual([name, ['Oben', 'Unten']]) }
    flushSessions({ forget: true }) // wie nach einem Neustart
    expect(reihe()).toEqual(['Oben', 'Unten'])
  })
  it('Titel vom Modell und Zurueckspulen lassen den Chat, wo er ist', () => {
    const unten = alterChat('Hallo', proj, 1000)
    alterChat('Oben', proj, 2000)
    expect(applyModelTitle(unten, 'Kassenbuch bauen')).toBe('Kassenbuch bauen')
    expect(reihe()).toEqual(['Oben', 'Kassenbuch bauen'])
    appendMessages(unten, [eigene('Letzte Nachricht', 3000)], null)
    merkeEigeneNachricht(unten, 3000)
    expect(reihe()[0]).toBe('Kassenbuch bauen')
    truncateSession(unten, 1)
    expect(reihe()[0]).toBe('Kassenbuch bauen')
  })
  it('in ein anderes Projekt verschoben: gleiche Zeit, also dort einsortiert und nicht obenauf', () => {
    const a = alterChat('Wandert', proj, 1000)
    alterChat('Dort', andere, 2000)
    setSessionMeta(a, { project: andere })
    expect(leiste({ sessions: listSessions(), runs: [], projects: listProjects() }).gruppen.find((g) => g.cwd === andere)!.chats.map((c) => c.item.summary.title)).toEqual(['Dort', 'Wandert'])
    deleteProject(andere, 'move')
    expect(listSessions().find((s) => s.id === a)!.lastUserAt).toBe(1000)
  })
  it('abschicken bringt ihn sofort nach oben (auch in der Warteschlange), Fix-Laeufe des Pruefers und das Laufende nicht', async () => {
    const unten = alterChat('Unten', proj, 1000), oben = alterChat('Oben', proj, 2000)
    startRun({ sessionId: unten, userInput: 'Behebe die Befunde', mode: 'auto', model: 'm', fresh: true })
    expect(reihe()).toEqual(['Oben', 'Unten'])
    const { runId } = startRun({ sessionId: unten, userInput: 'Mach weiter mit dem Rechner', mode: 'auto', model: 'm' })
    expect(reihe()).toEqual(['Unten', 'Oben'])
    expect(h.channels).toContain('sessions:changed') // Fenster und App ordnen um
    const at = listSessions().find((s) => s.id === unten)!.lastUserAt!
    await new Promise((r) => setTimeout(r, 5))
    startRun({ sessionId: oben, userInput: 'Und hier auch', mode: 'auto', model: 'm' })
    expect(reihe()).toEqual(['Oben', 'Unten'])
    await new Promise((r) => setTimeout(r, 5))
    expect(steerRun({ runId, text: 'Nimm lieber blau' }).ok).toBe(true) // eingespeist = auch selbst geschrieben
    expect(reihe()).toEqual(['Unten', 'Oben'])
    expect(listSessions().find((s) => s.id === unten)!.lastUserAt!).toBeGreaterThan(at)
  })
})

describe('Neuer Chat', () => {
  it('bleibt in dem Projekt, in dem er angelegt wurde - auch nach einem Neustart und im Unterordner', () => {
    rememberProject(proj)
    const s = neuerChat({ cwd: join(proj, 'src'), mode: 'auto', model: 'm' })
    merkeEigeneNachricht(s.id)
    appendMessages(s.id, [eigene('Erfundene Frage', Date.now())], null)
    flushSessions({ forget: true })
    const ort = (): string[] => leiste({ sessions: listSessions(), runs: [], projects: listProjects() }).gruppen.filter((g) => g.chats.some((c) => c.item.summary.id === s.id)).map((g) => g.cwd)
    expect(ort()).toEqual([proj])
    expect(groupAppSessions(listSessions(), '', listProjects()).groups.find((g) => g.items.some((x) => x.id === s.id))!.key).toBe(proj)
    renameSession(s.id, 'Umbenannt')
    expect(ort()).toEqual([proj])
  })
  it('ein leerer je Ort genuegt: noch einmal holt denselben nach oben, jeder Ort hat seinen eigenen', async () => {
    const lose = neuerChat({ cwd: '', mode: 'auto', model: 'm' })
    const a = neuerChat({ cwd: proj, mode: 'auto', model: 'm' })
    await new Promise((r) => setTimeout(r, 5))
    expect(neuerChat({ cwd: '', mode: 'plan', model: 'm' })).toMatchObject({ id: lose.id, mode: 'plan', noFolder: true })
    expect(listSessions()).toHaveLength(2)
    expect(leiste({ sessions: listSessions(), runs: [], projects: listProjects() }).gruppen[0]!.cwd).toBe('') // wieder obenauf
    // Unterordner = dasselbe Projekt; der Arbeitsordner ist der zuletzt gewaehlte
    expect(neuerChat({ cwd: join(proj, 'src'), mode: 'auto', model: 'm' })).toMatchObject({ id: a.id, cwd: join(proj, 'src'), project: proj })
    expect(neuerChat({ cwd: andere, mode: 'auto', model: 'm' }).id).not.toBe(a.id)
  })
  it('nicht wiederbenutzt: beschrieben, umbenannt, angeheftet, archiviert, eigene Ordner oder ein Auftrag wartet schon', () => {
    const neu = (): Session => neuerChat({ cwd: proj, mode: 'auto', model: 'm' }, isSessionRunBusy)
    const ids = new Set<string>()
    const nimm = (tun: (id: string) => unknown): void => { const s = neu(); expect(ids.has(s.id)).toBe(false); ids.add(s.id); tun(s.id) }
    nimm((id) => appendMessages(id, [eigene('Text', 1)], null))
    nimm((id) => renameSession(id, 'Behalten'))
    nimm((id) => setSessionMeta(id, { pinned: true }))
    nimm((id) => setSessionMeta(id, { archived: true }))
    nimm((id) => startRun({ sessionId: id, userInput: 'x', mode: 'auto', model: 'm' }))
    nimm(() => undefined)
    // Welle 77: im Verlauf steht nichts, aber etwas Angefangenes oder eine nicht zugestellte Nachricht - die gehoert nicht in den naechsten neuen Chat
    const mit = (): Session => neuerChat({ cwd: proj, mode: 'auto', model: 'm' }, (id) => isSessionRunBusy(id) || hatAngefangenes(h.dir, id))
    const eins = mit(); speichereEntwurf(h.dir, eins.id, { offen: [{ text: 'Erfundene Frage', at: 5 }] })
    const zwei = mit(); expect(zwei.id).not.toBe(eins.id); speichereEntwurf(h.dir, zwei.id, { text: 'halber Satz' })
    const drei = mit(); expect([eins.id, zwei.id]).not.toContain(drei.id); speichereEntwurf(h.dir, drei.id, {})
    expect(mit().id).toBe(drei.id)
    const frei = neuerChat({ cwd: '', mode: 'auto', model: 'm' })
    expect(neuerChat({ cwd: andere, loose: true, folders: [{ path: proj, access: 'lesen' }], mode: 'auto', model: 'm' }).id).not.toBe(frei.id)
  })
})
