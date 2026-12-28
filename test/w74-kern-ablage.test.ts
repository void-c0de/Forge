// Welle 74: Die Zeilen-Datei eines Chats bleibt liegen, obwohl alles schon in der .json steht (Windows: ein anderes Programm hat sie gerade
// offen; Stromausfall vor dem Loeschen). Der Chat darf dadurch weder doppelte noch zurueckgekehrte Nachrichten haben noch Neues verlieren.
// Nur erfundene Testdaten in Temp-Ordnern.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, Session } from '../src/core/types'

/** haelt: niemand kann die Zeilen-Datei loeschen; ganz = auch nicht leeren. */
const h = vi.hoisted(() => ({ dir: '', haelt: false as boolean | 'ganz' }))
vi.mock('node:fs', async (orig) => {
  const m = await orig<typeof import('node:fs')>()
  // Windows: Virenscanner oder Sicherung haelt die Zeilen-Datei gerade offen
  const zu = (p: string, ja: boolean): void => { if (ja && String(p).endsWith('.jsonl')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }) }
  return { ...m, unlinkSync: (p: string) => { zu(p, !!h.haelt); return m.unlinkSync(p) }, truncateSync: (p: string, n?: number) => { zu(p, h.haelt === 'ganz'); return m.truncateSync(p, n) } }
})
vi.mock('electron', () => ({ app: { getPath: () => h.dir, on: () => undefined, whenReady: () => Promise.resolve() }, powerMonitor: { on: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { writeFileAtomicSync } = await import('../src/core/fs-atomic')
  return { dataDir: () => h.dir, writeJsonAtomic: (p: string, d: unknown) => writeFileAtomicSync(p, JSON.stringify(d, null, 2)) }
})
import { zeilenPfad } from '../src/main/chat-ablage'
import { appendMessages, createSession, flushSessions, getSession, listSessions, renameSession, SESSION_QUIET_MS, setMessageDelivery, setSessionBusyCheck, tidySessions, truncateSession } from '../src/main/sessions'

let proj = ''
beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w74-ablage-'))
  proj = mkdtempSync(join(tmpdir(), 'forge-w74-proj-'))
  h.haelt = false
  setSessionBusyCheck(() => false)
})
afterEach(() => {
  h.haelt = false
  vi.useRealTimers()
  flushSessions({ forget: true })
  rmSync(h.dir, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
})
const datei = (id: string): string => join(h.dir, 'sessions', `${id}.json`)
const msg = (i: number, x: Partial<ChatMessage> = {}): ChatMessage => ({ role: 'assistant', content: `Erfundene Nachricht ${i}`, createdAt: 1000 + i, ...x })
const neu = (): string => createSession(proj, 'auto', 'm').id
const texte = (s: Session): string[] => s.messages.map((m) => m.content as string)
/** Neustart nach einem Absturz: nichts mehr im Speicher, auf der Platte liegt genau das, was bis dahin geschrieben war. */
const absturz = (): void => {
  const d = mkdtempSync(join(tmpdir(), 'forge-w74-kopie-'))
  fs.cpSync(h.dir, d, { recursive: true })
  flushSessions({ forget: true })
  rmSync(h.dir, { recursive: true, force: true })
  h.dir = d
}

describe.each([['nur nicht loeschen', true], ['weder loeschen noch leeren', 'ganz']] as const)('Zeilen-Datei laesst sich gerade %s', (_n, haelt) => {
  it('Beenden: eine inzwischen ersetzte Nachricht steht danach nicht doppelt da', () => {
    const id = neu()
    appendMessages(id, [msg(1, { role: 'user', runId: 'r1' })], null)
    setMessageDelivery(id, { runId: 'r1', createdAt: 1001, state: 'read' })
    appendMessages(id, [msg(2)], null)
    const vorher = getSession(id)
    h.haelt = haelt
    flushSessions({ forget: true }) // Forge wird beendet
    h.haelt = false
    expect(texte(getSession(id))).toEqual(texte(vorher))
  })
  it('Beenden: zurueckgespulte Nachrichten kommen nicht wieder', () => {
    const id = neu()
    appendMessages(id, [msg(9, { content: 'x'.repeat(2_000_000) })], null) // grosser Chat: Aenderungen werden angehaengt
    flushSessions()
    for (let i = 0; i < 4; i++) appendMessages(id, [msg(i, { role: i % 2 ? 'assistant' : 'user' })], null)
    truncateSession(id, 3)
    const vorher = texte(getSession(id))
    h.haelt = haelt
    flushSessions({ forget: true })
    h.haelt = false
    expect(texte(getSession(id)).slice(1)).toEqual(vorher.slice(1))
  })
  it('weiterarbeiten nach dem Zusammenfassen und dann ein Absturz: Titel und Zurueckspulen bleiben', () => {
    const id = neu()
    for (let i = 0; i < 4; i++) appendMessages(id, [msg(i, { role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(200_000) + i })], null)
    h.haelt = haelt
    flushSessions()
    h.haelt = false
    renameSession(id, 'Mein Name')
    const vorher = getSession(id)
    absturz()
    expect(getSession(id).title).toBe(vorher.title)
    expect(getSession(id).messages.length).toBe(vorher.messages.length)
  })
  it('ist sie wieder frei, verschwindet sie von selbst, und es wird wieder angehaengt', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const id = neu()
    appendMessages(id, [msg(9, { content: 'x'.repeat(2_000_000) })], null)
    flushSessions()
    appendMessages(id, [msg(1)], null)
    vi.advanceTimersByTime(SESSION_QUIET_MS)
    h.haelt = haelt
    await tidySessions()
    const groesse = statSync(datei(id)).mtimeMs
    await tidySessions() // steht schon alles in der .json: nicht noch einmal schreiben
    expect(statSync(datei(id)).mtimeMs).toBe(groesse)
    h.haelt = false
    await tidySessions()
    expect(existsSync(zeilenPfad(datei(id))) && statSync(zeilenPfad(datei(id))).size > 0).toBe(false)
    appendMessages(id, [msg(2)], null)
    expect(readFileSync(zeilenPfad(datei(id)), 'utf8').split('\n').filter(Boolean)).toHaveLength(2) // Kopfzeile + eine Zeile
    const vorher = texte(getSession(id))
    absturz()
    expect(texte(getSession(id))).toEqual(vorher)
  })
})

describe('Kennung der Zeilen-Datei', () => {
  it('Stromausfall zwischen Austausch und Loeschen: die Zeilen gelten als enthalten, danach ist die Datei weg', () => {
    const id = neu()
    appendMessages(id, [msg(9, { content: 'x'.repeat(2_000_000) })], null)
    flushSessions()
    for (let i = 0; i < 4; i++) appendMessages(id, [msg(i, { role: i % 2 ? 'assistant' : 'user' })], null)
    truncateSession(id, 3)
    const vorher = texte(getSession(id)), kopie = join(h.dir, 'zeilen')
    copyFileSync(zeilenPfad(datei(id)), kopie)
    flushSessions({ forget: true })
    copyFileSync(kopie, zeilenPfad(datei(id)))
    expect(texte(getSession(id))).toEqual(vorher)
    expect(listSessions()[0]!.messageCount).toBe(3)
    flushSessions({ forget: true })
    expect(existsSync(zeilenPfad(datei(id)))).toBe(false)
    expect(texte(getSession(id))).toEqual(vorher)
  })
  it('sie steht nur in der Datei, nie im Chat (Liste, Ausfuhr, App)', () => {
    const id = neu()
    appendMessages(id, [msg(9, { content: 'x'.repeat(2_000_000) })], null)
    flushSessions()
    appendMessages(id, [msg(1)], null)
    flushSessions({ forget: true })
    expect(JSON.parse(readFileSync(datei(id), 'utf8'))).toHaveProperty('zeilenDrin')
    expect(getSession(id)).not.toHaveProperty('zeilenDrin')
  })
})
