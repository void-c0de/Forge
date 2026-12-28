// Welle 74 (leicht): Chats als angehaengte Zeilen (chat-ablage.ts, sessions.ts) und Merkzettel der Chat-Liste (chat-index.ts).
// Nur erfundene Testdaten in Temp-Ordnern.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'node:fs'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMessage, Session, SessionRunRecord } from '../src/core/types'

const h = vi.hoisted(() => ({ dir: '', gelesen: [] as string[] }))
vi.mock('electron', () => ({ app: { getPath: () => h.dir, on: () => undefined, whenReady: () => Promise.resolve() }, powerMonitor: { on: () => undefined } }))
vi.mock('../src/main/settings', async () => {
  const { writeFileAtomicSync } = await import('../src/core/fs-atomic')
  return { dataDir: () => h.dir, writeJsonAtomic: (p: string, d: unknown) => writeFileAtomicSync(p, JSON.stringify(d, null, 2)) }
})
vi.mock('../src/main/chat-ablage', async (orig) => {
  const m = await orig<typeof import('../src/main/chat-ablage')>()
  return { ...m, leseChat: (p: string) => { h.gelesen.push(p); return m.leseChat(p) } }
})
import { haengeAn, leseChat, schreibeRuhig, standVon, unterschied, zeilenEinspielen, zeilenPfad } from '../src/main/chat-ablage'
import { appendMessages, cleanupSessionImages, createSession, deleteSession, flushSessions, getSession, listSessions, noteRunMemory, recordRunOutcome, renameSession, restoreSession, saveSession, SESSION_IDLE_MS, SESSION_QUIET_MS, setMessageDelivery, setSessionBusyCheck, setSessionMeta, tidySessions, trashSession, truncateSession } from '../src/main/sessions'
import { searchChatsIn } from '../src/main/chat-search'

let proj = ''
beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'forge-w74-ablage-'))
  proj = mkdtempSync(join(tmpdir(), 'forge-w74-proj-'))
  h.gelesen = []
  setSessionBusyCheck(() => false)
})
afterEach(() => {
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
const lauf = (x: Partial<SessionRunRecord> = {}): Pick<SessionRunRecord, 'status' | 'endedAt' | 'telemetry'> => ({ status: 'done', endedAt: 5000, ...x }) as never

describe('Chat als angehaengte Zeilen', () => {
  it('alle Aenderungen eines Laufs ueberstehen einen Absturz ohne Beenden', () => {
    const id = neu()
    appendMessages(id, [msg(1, { role: 'user', runId: 'r1' })], null)
    appendMessages(id, [msg(2), msg(3)], null)
    setMessageDelivery(id, { runId: 'r1', createdAt: 1001, state: 'read' })
    recordRunOutcome(id, 'r1', { ...lauf(), added: 4, removed: 1 })
    noteRunMemory(id, 'r1', { appliedTokens: 7 })
    appendMessages(id, [msg(4)], null)
    const vorher = getSession(id)
    absturz()
    expect(getSession(id)).toEqual(vorher)
    expect(listSessions()[0]).toMatchObject({ messageCount: 4, diff: { added: 4, removed: 1 } })
  })

  it('abgerissene letzte Zeile: alles davor gilt, danach geht es ohne Verlust weiter', () => {
    const id = neu()
    for (let i = 0; i < 5; i++) appendMessages(id, [msg(i)], null)
    absturz()
    const z = zeilenPfad(datei(id))
    const t = readFileSync(z, 'utf8')
    writeFileSync(z, t.slice(0, -30)) // Stromausfall mitten in der letzten Zeile
    expect(texte(getSession(id))).toEqual([0, 1, 2, 3].map((i) => `Erfundene Nachricht ${i}`))
    appendMessages(id, [msg(9)], null)
    absturz()
    expect(texte(getSession(id))).toEqual([0, 1, 2, 3, 9].map((i) => `Erfundene Nachricht ${i}`))
  })

  it('Nullen am Ende (Stromausfall auf NTFS) zaehlen wie eine abgerissene Zeile', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    absturz()
    appendFileSync(zeilenPfad(datei(id)), '\0'.repeat(400))
    expect(texte(getSession(id))).toEqual(['Erfundene Nachricht 1'])
  })

  it('Abbruch zwischen Zusammenfassen und Loeschen der Zeilen: nichts doppelt', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    setSessionMeta(id, { pinned: true })
    appendMessages(id, [msg(2)], null)
    const z = zeilenPfad(datei(id))
    copyFileSync(z, z + '.alt')
    flushSessions({ forget: true })
    copyFileSync(z + '.alt', z)
    expect(texte(getSession(id))).toEqual(['Erfundene Nachricht 1', 'Erfundene Nachricht 2'])
    expect(getSession(id).pinned).toBe(true)
  })

  it('aeltere Forge-Version hat nach dem Absturz weitergeschrieben: die angehaengten Nachrichten kommen an ihre Stelle', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    flushSessions()
    appendMessages(id, [msg(2), msg(3)], null)
    absturz()
    const alt = JSON.parse(readFileSync(datei(id), 'utf8')) as Session // die alte Fassung kennt nur die .json
    writeFileSync(datei(id), JSON.stringify({ ...alt, updatedAt: alt.updatedAt + 9999, messages: [...alt.messages, msg(8)] }))
    expect(texte(getSession(id))).toEqual([1, 2, 3, 8].map((i) => `Erfundene Nachricht ${i}`))
  })

  it('grosser Chat: Umbenennen, Anheften, Zurueckspulen haengen an statt neu zu schreiben - und stimmen nach dem Neustart', () => {
    const id = neu()
    saveSession({ ...getSession(id), messages: Array.from({ length: 200 }, (_, i) => msg(i, { content: `Nr ${i} ${'x'.repeat(2000)}` })) })
    flushSessions()
    const vorher = statSync(datei(id))
    renameSession(id, 'Neuer Name')
    setSessionMeta(id, { pinned: true, tags: ['a'] })
    setSessionMeta(id, { effort: 'high' })
    setSessionMeta(id, { effort: null })
    truncateSession(id, 150)
    appendMessages(id, [msg(999)], null)
    expect(statSync(datei(id)).mtimeMs).toBe(vorher.mtimeMs)
    expect(statSync(zeilenPfad(datei(id))).size).toBeLessThan(3000)
    const soll = getSession(id)
    absturz()
    const ist = getSession(id)
    expect(ist).toEqual(soll)
    expect([ist.title, ist.pinned, ist.messages.length, 'effortPick' in ist]).toEqual(['Neuer Name', true, 151, false])
  })

  it('Papierkorb und Zurueckholen nehmen die Zeilen mit; Loeschen laesst nichts liegen', () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    trashSession(id)
    expect(listSessions()).toEqual([])
    restoreSession(id)
    expect(getSession(id).messages).toHaveLength(1)
    appendMessages(id, [msg(2)], null)
    deleteSession(id)
    expect(readdirSync(join(h.dir, 'sessions')).filter((f) => f.startsWith(id))).toEqual([])
  })

  it('unterschied: nichts geaendert = null, ganz anderer Verlauf = ganze Datei', () => {
    const s = { id: 'x', title: 't', messages: Array.from({ length: 80 }, (_, i) => msg(i)), updatedAt: 1, createdAt: 1 } as unknown as Session
    expect(unterschied(standVon(s), s)).toBeNull()
    expect(unterschied(standVon(s), { ...s, messages: s.messages.map((m) => ({ ...m })) })).toBe('alles')
    expect(unterschied(standVon(s), { ...s, messages: [...s.messages.slice(0, 10), msg(500)] })).toMatchObject({ t: 11, d: [[10, msg(500)]] })
  })

  it('fremder Inhalt in der Zeilen-Datei wird nie eingespielt', () => {
    const s = { id: 'x', messages: [msg(1)], updatedAt: 1 } as unknown as Session
    expect(zeilenEinspielen(s, '{"was":"anderes"}\n{"m":[{}]}\n').ganz).toBe(false)
    expect(s.messages).toHaveLength(1)
  })
})

describe('In Ruhe zusammenfassen', () => {
  it('erst nach der Ruhezeit und nie waehrend eines Auftrags; danach liest auch eine aeltere Version alles', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const id = neu()
    let busy = true
    setSessionBusyCheck(() => busy)
    appendMessages(id, [msg(1), msg(2)], null)
    vi.setSystemTime(Date.now() + SESSION_QUIET_MS * 2)
    await tidySessions()
    expect(existsSync(zeilenPfad(datei(id)))).toBe(true)
    busy = false
    await tidySessions()
    expect(existsSync(zeilenPfad(datei(id)))).toBe(false)
    expect((JSON.parse(readFileSync(datei(id), 'utf8')) as Session).messages).toHaveLength(2)
    expect(readdirSync(join(h.dir, 'sessions')).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it('unbenutzte Chats verlassen nach einer Weile den Speicher, laufende nicht', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const [a, b] = [neu(), neu()]
    setSessionBusyCheck((id) => id === b)
    h.gelesen = []
    getSession(a)
    getSession(b)
    expect(h.gelesen).toEqual([])
    vi.advanceTimersByTime(SESSION_IDLE_MS * 2 + 1000)
    getSession(b)
    expect(h.gelesen).toEqual([])
    getSession(a)
    expect(h.gelesen).toEqual([datei(a)])
  })

  it('nach einem Absturz: Zeilen ungeoeffneter Chats werden zusammengefasst, Zeilen ohne Chat bleiben erst einmal liegen', async () => {
    const id = neu()
    appendMessages(id, [msg(1)], null)
    absturz()
    writeFileSync(join(h.dir, 'sessions', 'verwaist.jsonl'), '{}\n')
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    await tidySessions()
    vi.setSystemTime(Date.now() + SESSION_QUIET_MS)
    await tidySessions()
    expect(readdirSync(join(h.dir, 'sessions')).sort()).toEqual([`${id}.json`, 'verwaist.jsonl'].sort())
    expect((JSON.parse(readFileSync(datei(id), 'utf8')) as Session).messages).toHaveLength(1)
  })

  it('kommt waehrend des Zusammenfassens etwas dazu, bleibt alles beim Alten und nichts fehlt', async () => {
    const p = join(h.dir, 'a.json')
    const s = { id: 'a', title: 't', updatedAt: 1, messages: Array.from({ length: 50 }, (_, i) => msg(i, { content: 'y'.repeat(1000) })) } as unknown as Session
    writeFileSync(p, JSON.stringify({ ...s, messages: s.messages.slice(0, 49) }))
    haengeAn(p, { n: 49, u: 1 }, { m: [s.messages[49]] })
    let n = 0
    expect(await schreibeRuhig(p, s, () => ++n < 3, undefined, 4096)).toBe(false)
    expect(leseChat(p).s.messages).toHaveLength(50)
    expect(readdirSync(h.dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    // fertig() laeuft im selben Zug wie der Austausch: die Zeilen sind dann schon weg, die Datei ist vollstaendig
    let imZug: unknown[] = []
    expect(await schreibeRuhig(p, s, () => true, () => { imZug = [existsSync(zeilenPfad(p)), leseChat(p).s.messages.length] }, 4096)).toBe(true)
    expect(imZug).toEqual([false, 50])
    // samt der Kennung der Zeilen-Datei, deren Zeilen jetzt enthalten sind (w74-kern-ablage)
    expect(JSON.parse(readFileSync(p, 'utf8'))).toEqual({ ...(JSON.parse(JSON.stringify(s)) as object), zeilenDrin: expect.any(String) })
  })
})

describe('Merkzettel der Chat-Liste', () => {
  const lege = (n: number): string[] => Array.from({ length: n }, (_, i) => {
    const id = `chat-${i}`
    mkdirSync(join(h.dir, 'sessions'), { recursive: true })
    writeFileSync(datei(id), JSON.stringify({ id, title: `Erfunden ${i}`, cwd: proj, mode: 'auto', model: 'm', createdAt: i + 1, updatedAt: i + 1, messages: [msg(i)], stats: null }, null, 2)) // altes Format (eingerueckt)
    return id
  })

  it('zweites Auflisten und der naechste Start lesen keinen Chat mehr, die Liste ist gleich', () => {
    lege(12)
    const a = listSessions()
    expect(h.gelesen).toHaveLength(12)
    expect(listSessions()).toEqual(a)
    flushSessions({ forget: true })
    h.gelesen = []
    vi.resetModules()
    return import('../src/main/sessions').then((neuGestartet) => {
      expect(neuGestartet.listSessions()).toEqual(a)
      expect(h.gelesen).toEqual([])
    })
  })

  it('von aussen geaendert, geloescht, kaputt: nur der betroffene Chat wird neu gelesen', () => {
    const ids = lege(5)
    listSessions()
    h.gelesen = []
    writeFileSync(datei(ids[1]), JSON.stringify({ ...JSON.parse(readFileSync(datei(ids[1]), 'utf8')), title: 'Von aussen geaendert' }))
    writeFileSync(datei(ids[2]), '{kaputt')
    rmSync(datei(ids[3]))
    const l = listSessions()
    expect(h.gelesen.map((p) => p.split(/[\\/]/).pop())).toEqual(['chat-1.json', 'chat-2.json'])
    expect(l.map((s) => s.title).sort()).toEqual(['Erfunden 0', 'Erfunden 4', 'Von aussen geaendert'])
  })

  it('kaputter oder fremder Merkzettel: entsteht neu', () => {
    lege(3)
    writeFileSync(join(h.dir, 'chat-liste.json'), '{"v":"uralt","chats":{"chat-0.json":{"g":1,"t":1,"z":0,"e":{"id":"falsch"}}}}')
    expect(listSessions().map((s) => s.id).sort()).toEqual(['chat-0', 'chat-1', 'chat-2'])
  })

  it('Bilder aufraeumen: Verweise aus lebenden Chats, Zeilen, Papierkorb und kaputten Dateien bleiben, ohne alle Chats zu lesen', () => {
    const ids = lege(6)
    const bild = (c: string): string => c.repeat(64) + '.png'
    const dir = join(h.dir, 'attachments')
    mkdirSync(dir, { recursive: true })
    for (const c of 'abcdef') writeFileSync(join(dir, bild(c)), c)
    writeFileSync(datei(ids[0]), JSON.stringify({ ...JSON.parse(readFileSync(datei(ids[0]), 'utf8')), messages: [msg(1, { content: `Bild ${bild('a')}` })] }))
    listSessions()
    appendMessages(ids[1], [msg(2, { content: `Bild ${bild('b')}` })], null)
    appendMessages(ids[2], [msg(2, { content: `Bild ${bild('c')}` })], null)
    trashSession(ids[2])
    writeFileSync(datei(ids[3]), `{kaputt ${bild('d')}`)
    h.gelesen = []
    expect(cleanupSessionImages().sort()).toEqual([bild('e'), bild('f')])
    expect(h.gelesen.length).toBeLessThanOrEqual(1) // nur die kaputte Datei wird noch einmal versucht
  })

  it('die Suche findet auch gerade angehaengte Nachrichten', () => {
    const [id] = lege(2)
    expect(searchChatsIn(join(h.dir, 'sessions'), 'Zitronenfalter')).toEqual([])
    appendMessages(id, [msg(7, { content: 'Ein Zitronenfalter im Test' })], null)
    expect(searchChatsIn(join(h.dir, 'sessions'), 'Zitronenfalter').map((x) => x.sessionId)).toEqual([id])
  })
})

describe('Dauerlauf', () => {
  it('300 zufaellige Aenderungen mit Zusammenfassen dazwischen und Abstuerzen: Platte und Speicher sind immer gleich', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    let z = 11
    const zufall = (n: number): number => (z = (z * 1103515245 + 12345) & 0x7fffffff) % n
    const id = neu()
    for (let i = 0; i < 300; i++) {
      const was = zufall(12)
      if (was < 6) appendMessages(id, [msg(i, { runId: `r${i % 7}`, role: i % 3 ? 'assistant' : 'user', content: `Nr ${i} ${'x'.repeat(zufall(9000))}` })], null)
      else if (was === 6) renameSession(id, `Titel ${i}`)
      else if (was === 7) setSessionMeta(id, { pinned: i % 2 === 0, tags: [`t${i}`] })
      else if (was === 8) recordRunOutcome(id, `r${i % 7}`, { ...lauf({ endedAt: i }), added: i, removed: 1 })
      else if (was === 9 && getSession(id).messages.length > 4) truncateSession(id, getSession(id).messages.length - 2)
      else if (was === 10) { vi.setSystemTime(Date.now() + SESSION_QUIET_MS); const p = tidySessions(); if (i % 2) appendMessages(id, [msg(i)], null); await p }
      else if (was === 11 && i % 4 === 0) absturz()
      expect(JSON.parse(JSON.stringify(leseChat(datei(id)).s))).toEqual(JSON.parse(JSON.stringify(getSession(id))))
    }
    expect(getSession(id).messages.length).toBeGreaterThan(20)
  }, 90_000) // unter Last dauert der Dauerlauf laenger als das uebliche Zeitlimit
})
