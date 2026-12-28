// @vitest-environment happy-dom
// Verbindung reißt genau beim Anhalten (oder Android beendet die App): Die wartende Nachricht kommt zurück, samt Zitaten und Bildern - aber nur,
// wenn sie wirklich nicht ankam. Dazu: Anhänge überleben den Neustart. Erfundene Daten, gespielter PC.
import { beforeEach, describe, expect, it } from 'vitest'
import { leereNachzueglerFuerTests, nichtZugestellteVon } from '../../src/core/nachzuegler'
import { mitZitaten, type Zitat } from '../../src/core/zitat'
import { anhaengeVergessen, anhaengeVon, ausDatei, holeAnhaenge, ladeAnhaenge, setzeAnhaenge, type AnhangSpeicher } from '../src/lib/anhang'
import { draftOf, setDraft } from '../src/lib/entwurf'
import { ladeOffene, vergissChats } from '../src/lib/offen'
import { CH, type ChatImage, type ChatMessage, type RemoteSnapshot, type RunSummary, type Session } from '../src/lib/types'
import { beigabenZu, ladeZitateNeu, zitateVon } from '../src/lib/zitat'
import { applySnapshot, attachClient, getState, handleEvent, openSession, queueLater, resetForTests, send, set } from '../src/state/store'

const lauf = (status: RunSummary['status'], runId = 'r1'): RunSummary => ({ runId, sessionId: 's1', status, startedAt: 1, title: 'A' }) as RunSummary
const bild: ChatImage = { name: 'foto.jpg', file: 'abc.jpg', mime: 'image/jpeg', w: 10, h: 10, tokens: 1 }
const zitat: Zitat = { id: 'z1', text: 'Die Kurve', art: 'antwort' }
let verlauf: ChatMessage[] = []
let rufe: [string, unknown][] = []
let nr = 0
const warte = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
const chat = (): Session => ({ id: 's1', title: 'Erfunden', cwd: '/p', model: 'm', mode: 'auto', createdAt: 1, updatedAt: 1, messages: verlauf }) as Session
const pc = { state: 'connected', on: () => () => undefined, onEvent: () => () => undefined, onState: () => () => undefined, onReady: () => () => undefined, connect: () => undefined, close: () => undefined,
  call: async (ch: string, o: unknown) => { rufe.push([ch, o]); return ch === CH.RUN_STEER ? { ok: true, id: `st${++nr}` } : ch === CH.SESSION_GET ? structuredClone(chat()) : ch === CH.RUN_START ? { runId: 'r9' } : [] } }
const schnapp = (p: Partial<RemoteSnapshot> = {}): RemoteSnapshot => ({ runs: [], permissions: [], live: {}, ...p })
beforeEach(async () => {
  localStorage.clear(); resetForTests(); leereNachzueglerFuerTests(); ladeZitateNeu(); anhaengeVergessen(); setDraft('s1', '')
  rufe = []; nr = 0
  verlauf = [{ role: 'user', content: 'Bau es', createdAt: 5, runId: 'r1' }, { role: 'assistant', content: 'Mache ich', createdAt: 6 }]
  attachClient(pc as never, { mock: true })
  await openSession('s1')
  set({ activeRunId: 'r1', runs: [lauf('running')] })
})
/** Zitat, Text und Bild einspeisen, danach reißt die Leitung. */
async function eingespeist(): Promise<string> {
  const m = mitZitaten([zitat], 'so wie hier')
  await send(m.text, { zitate: m.zitate, attachments: ['C:\\Daten\\attachments\\abc.jpg'], imageChips: [bild] })
  expect(getState().steering['r1']).toEqual([{ id: 'st1', text: m.text }])
  return m.text
}

describe('nach der Lücke', () => {
  it('angehalten und verworfen: Text, Zitat und Bild stehen wieder am Eingabefeld, das Bild muss nicht noch einmal hoch', async () => {
    await eingespeist()
    applySnapshot(schnapp({ runs: [lauf('aborted')], steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('so wie hier')
    expect(zitateVon('s1')).toMatchObject([{ id: 'z1', text: 'Die Kurve' }])
    expect(anhaengeVon('s1')).toMatchObject([{ name: 'foto.jpg', amPc: { pfad: 'C:\\Daten\\attachments\\abc.jpg', bild } }])
    expect(getState().steering).toEqual({})
    applySnapshot(schnapp({ steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('so wie hier') // nur einmal
    expect(nichtZugestellteVon('s1')).toEqual([])
  })
  it('kam noch an: nichts kommt zurück', async () => {
    const text = await eingespeist()
    verlauf = [...verlauf, { role: 'user', content: `${text}\n\n[Harness] Erkannte Stichwörter: x`, createdAt: Date.now() }]
    applySnapshot(schnapp({ runs: [lauf('success')], steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('')
    expect(anhaengeVon('s1')).toEqual([])
  })
  it('wartet am PC noch, oder geht gerade als Folgeauftrag los: bleibt, wie es ist', async () => {
    const text = await eingespeist()
    applySnapshot(schnapp({ runs: [lauf('running')], steer: { r1: [{ id: 'st1', text }] } })); await warte(5)
    expect(getState().steering['r1']).toEqual([{ id: 'st1', text }])
    applySnapshot(schnapp({ runs: [lauf('success'), lauf('queued', 'r2')], steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('')
    applySnapshot(schnapp({ runs: [lauf('aborted'), lauf('aborted', 'r2')], steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('so wie hier')
  })
  it('älterer PC ohne diese Angabe: erst wenn dort nichts mehr läuft', async () => {
    await eingespeist()
    applySnapshot(schnapp({ runs: [lauf('running')] })); await warte(5)
    expect(draftOf('s1')).toBe('')
    applySnapshot(schnapp({ runs: [lauf('aborted')] })); await warte(5)
    expect(draftOf('s1')).toBe('so wie hier')
  })
  it('verbunden geblieben: das Ereignis bringt sie samt Bild zurück; der Schnappschuss danach nicht noch einmal', async () => {
    const text = await eingespeist()
    handleEvent({ type: 'steer', runId: 'r1', id: 'st1', text, state: 'dropped' })
    expect(anhaengeVon('s1')).toHaveLength(1)
    applySnapshot(schnapp({ steer: {} })); await warte(5)
    expect(anhaengeVon('s1')).toHaveLength(1)
    expect(draftOf('s1')).toBe('so wie hier')
  })
  it('App beendet, PC hält an: beim nächsten Start steht sie als nicht zugestellt im Chat; wartet sie noch, wieder als wartend', async () => {
    const text = await eingespeist()
    const neustart = async (): Promise<void> => { resetForTests(); leereNachzueglerFuerTests(); ladeOffene(); attachClient(pc as never, { mock: true }); await openSession('s1') }
    await neustart()
    expect(getState().session!.messages.at(-1)).toMatchObject({ content: text, delivery: 'failed' })
    applySnapshot(schnapp({ runs: [lauf('running')], steer: { r1: [{ id: 'st1', text }] } })); await warte(5)
    expect(getState().session!.messages.at(-1)!.content).toBe('Mache ich')
    expect(getState().steering['r1']).toHaveLength(1)
    applySnapshot(schnapp({ runs: [lauf('aborted')], steer: {} })); await warte(5)
    expect(draftOf('s1')).toBe('so wie hier')
    expect(anhaengeVon('s1')).toHaveLength(1)
  })
})

describe('für danach eingereiht', () => {
  it('nimmt Bilder mit und sendet sie auch', async () => {
    queueLater('s1', 'Und dann das', undefined, { dateien: ['p/abc.jpg'], bilder: [bild] })
    expect(beigabenZu('Und dann das')).toEqual({ dateien: ['p/abc.jpg'], bilder: [bild] })
    handleEvent({ type: 'done', runId: 'r1', status: 'success' } as never); await warte(10)
    expect(rufe.find(([c]) => c === CH.RUN_START)![1]).toMatchObject({ userInput: 'Und dann das', attachments: ['p/abc.jpg'] })
  })
})

describe('Anhänge am Eingabefeld', () => {
  const platte = new Map<string, unknown>()
  const speicher: AnhangSpeicher = { alle: async () => [...platte] as never, setze: async (c, l) => { if (l.length) platte.set(c, l); else platte.delete(c) } }
  it('überleben den Neustart der App, je Chat, und verschwinden mit dem Chat', async () => {
    platte.clear()
    await ladeAnhaenge(speicher)
    setzeAnhaenge('s1', [ausDatei(new File(['Inhalt'], 'liste.csv', { type: 'text/csv' }), false), ausDatei(new File(['x'], 'foto.png', { type: 'image/png' }), true)])
    holeAnhaenge('s2', ['C:\\Daten\\attachments\\abc.jpg'], [bild])
    expect(JSON.stringify([...platte])).not.toContain('blob:')
    anhaengeVergessen()
    expect(anhaengeVon('s1')).toEqual([])
    await ladeAnhaenge(speicher)
    expect(anhaengeVon('s1').map((a) => [a.name, !!a.bild])).toEqual([['liste.csv', false], ['foto.png', true]])
    expect(anhaengeVon('s2')[0]!.amPc!.bild!.file).toBe('abc.jpg')
    vergissChats(['s1'])
    expect([...platte.keys()]).toEqual(['s2'])
  })
})
