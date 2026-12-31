// Welle 88 (Schritt 12): der echte Weg agent.ts -> ordner-frage.ts gegen die Server-Attrappe, im Modus auto. Ein Befehl, der ausserhalb
// des Projekts loescht, loest eine Frage mit dem Befehl aus; ohne Ja laeuft er nicht. Alles spielt in einem eigenen Temp-Ordner: „ausserhalb“ ist
// der Nachbarordner dort (die Temp-Ausnahme ist fuer diesen Test abgeschaltet), nichts ausserhalb dieses Ordners wird je angefasst.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '@core/index'
import { mitNamen, type OrdnerSatz } from '@core/ordner'
import { befehlFrageKarte, ordnerFragen } from '@core/tools/ordner-frage'
import type { AskAnswer, AskQuestion, ChatMessage, ProjectFolder, RunEvent } from '@core/types'
import { startMockServer, type MockServer } from './mock-server'

const WIN = process.platform === 'win32'
let root = ''
let app = ''
let andere = ''
let srv: MockServer
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'forge-w88-aussen-')))
  app = join(root, 'projekt')
  andere = join(root, 'andere')
  for (const d of [join(app, 'dist'), andere]) mkdirSync(d, { recursive: true })
  writeFileSync(join(app, 'dist', 'a.js'), '1\n')
  writeFileSync(join(andere, 'behalten.txt'), 'wichtig\n')
})
afterEach(async () => { await srv?.close(); rmSync(root, { recursive: true, force: true }) })

/** Ordner des Laufs; temp: [] = hier gilt kein Temp-Ordner als frei (sonst laege der ganze Test in der Ausnahme). */
function satz(): { folders: OrdnerSatz; dazu: ProjectFolder[] } {
  const dazu: ProjectFolder[] = []
  return { dazu, folders: { cwd: app, temp: [], home: join(root, 'heim'), list: () => mitNamen([{ path: app, access: 'aendern' }, ...dazu]) } }
}
const loesche = (ziel: string): string => (WIN ? `rd /s /q ${ziel.replace(/\//g, '\\')}` : `rm -rf ${ziel}`)

async function lauf(befehle: string[], antwort: (q: AskQuestion) => number | null): Promise<{ fragen: AskQuestion[]; ausgaben: string[]; freigaben: number }> {
  srv = await startMockServer([...befehle.map((command) => ({ toolCalls: [{ name: 'run_command', arguments: { command } }] })), { content: 'Fertig.' }])
  const events: RunEvent[] = []
  const fragen: AskQuestion[] = []
  let freigaben = 0
  const { folders, dazu } = satz()
  await new ForgeAgent().startRun({
    runId: 'r-w88a', sessionId: 's-w88a', cwd: app, mode: 'auto', messages: [], userInput: 'Aufgabe.', maxToolRounds: 8, commandTimeoutSec: 20, maxOutputLines: 60, autoVerify: false,
    folders, addFolder: (f) => { dazu.push(f) },
    askPermission: async () => { freigaben++; return true },
    askUser: async ({ questions }): Promise<AskAnswer[] | null> => { fragen.push(questions[0]!); const a = antwort(questions[0]!); return a === null ? null : [{ selected: [a] }] },
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, maxTokens: 512 }
  }, (e) => events.push(e))
  return { fragen, freigaben, ausgaben: events.flatMap((e) => (e.type === 'message' && e.message.role === 'tool' ? [(e.message as ChatMessage).content] : [])) }
}

describe('w88: Loeschen ausserhalb des Projekts fragt auch im Modus auto', () => {
  it('im Projekt: keine Frage, der Befehl laeuft', async () => {
    const { fragen, freigaben } = await lauf([loesche('dist')], () => 2)
    expect(fragen).toEqual([])
    expect(freigaben).toBe(0)
    expect(existsSync(join(app, 'dist'))).toBe(false)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
  })
  it('ausserhalb, Antwort Nein: eine Frage mit dem Befehl, er laeuft nicht, die zweite Nennung fragt nicht noch einmal', async () => {
    const { fragen, ausgaben } = await lauf([loesche('../andere'), loesche('../andere')], () => 1)
    expect(fragen).toHaveLength(1)
    expect(fragen[0]!.folder).toBeUndefined() // der Ordner soll nicht ins Projekt kommen
    expect(fragen[0]!.question).toBe(`Dieser Befehl löscht oder ändert etwas außerhalb des Projekts: ${andere}. Darf er laufen? – ${loesche('../andere')}`)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
    expect(ausgaben).toHaveLength(2)
    for (const a of ausgaben) expect(a).toContain('Er wurde nicht ausgeführt')
  })
  it('ausserhalb, niemand antwortet: der Befehl laeuft nicht', async () => {
    const { fragen, ausgaben } = await lauf([loesche('../andere')], () => null)
    expect(fragen).toHaveLength(1)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
    expect(ausgaben[0]).toContain('blieb unbeantwortet')
  })
  it('ausserhalb, Ja: genau dieser Befehl laeuft; eine andere Stelle fragt neu, kein Ordner kommt dazu', async () => {
    for (const d of ['alt', 'alt2']) mkdirSync(join(andere, d))
    const { fragen } = await lauf([loesche('../andere/alt'), loesche('../andere/alt2')], (q) => (q.question.includes('alt2') ? 1 : 0))
    expect(fragen).toHaveLength(2)
    expect(existsSync(join(andere, 'alt'))).toBe(false)
    expect(existsSync(join(andere, 'alt2'))).toBe(true)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
  })
  it('Verknuepfung im Projekt nach aussen: sie selbst entfernen fragt nicht; durch sie hindurch loeschen fragt nach dem Ziel', async () => {
    symlinkSync(andere, join(app, 'link'), WIN ? 'junction' : 'dir')
    const durch = WIN ? 'del /q link\\*' : 'rm -rf link/'
    const r1 = await lauf([durch], () => 1)
    expect(r1.fragen).toHaveLength(1)
    expect(r1.fragen[0]!.question).toContain(andere)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
    await srv.close()
    const r2 = await lauf([WIN ? 'rd link' : 'rm link'], () => 2)
    expect(r2.fragen).toEqual([])
    expect(existsSync(join(app, 'link'))).toBe(false)
    expect(existsSync(join(andere, 'behalten.txt'))).toBe(true)
  })
})

// Ab hier laeuft kein Befehl: nur die Entscheidung von ordner-frage.ts (klaeren).
describe('w88: Stellen, die nie zum Projekt gehoeren koennen, und rohe Laufwerke: Frage nach dem Befehl', () => {
  const fs = { realpath: (x: string) => x, exists: () => true }
  // erfundene Pfade; refusal = keiner dieser Orte kann zum Projekt kommen (wie Laufwerk, Benutzerordner, Systemordner)
  const linux: OrdnerSatz = { cwd: '/p/app', platform: 'linux', fs, home: '/home/u', temp: ['/tmp'], list: () => mitNamen([{ path: '/p/app', access: 'aendern' }], () => false, 'linux') }
  const fragen = (antwort: (q: AskQuestion) => AskAnswer[] | null, o: { ask?: boolean; folders?: OrdnerSatz; dazu?: ProjectFolder[]; refusal?: (p: string) => string | null } = {}): { f: ReturnType<typeof ordnerFragen>; gestellt: AskQuestion[]; dazu: ProjectFolder[] } => {
    const gestellt: AskQuestion[] = []
    const dazu: ProjectFolder[] = o.dazu ?? []
    const f = ordnerFragen({ folders: o.folders ?? linux, signal: new AbortController().signal, add: (x) => { dazu.push(x) }, refusal: o.refusal ?? (() => 'geht nicht'),
      ask: o.ask !== false ? async (q: AskQuestion[]) => { gestellt.push(q[0]!); return antwort(q[0]!) } : undefined })
    return { f, gestellt, dazu }
  }
  const run = (command: string): [string, Record<string, unknown>, 'exec'] => ['run_command', { command }, 'exec']

  it('Wurzel und Heimordner: Ja laesst den Befehl laufen und gilt fuer diese Stelle, es kommt kein Ordner dazu', async () => {
    const { f, gestellt, dazu } = fragen(() => [{ selected: [0] }])
    expect(await f.klaeren(...run('rm -rf ~'))).toBeNull()
    expect(await f.klaeren(...run('rm -rf $HOME'))).toBeNull()
    expect(gestellt).toEqual([befehlFrageKarte({ pfad: '/home/u', art: 'pfad' }, 'rm -rf ~')])
    expect(gestellt[0]!.question).toBe('Dieser Befehl löscht oder ändert etwas außerhalb des Projekts: /home/u. Darf er laufen? – rm -rf ~')
    expect(gestellt[0]!.folder).toBeUndefined()
    expect(dazu).toEqual([])
    expect(await f.klaeren(...run('rm -rf /'))).toBeNull()
    expect(gestellt).toHaveLength(2)
  })
  it('Nein: der Befehl laeuft nicht, zaehlt als abgelehnt und wird fuer diese Stelle nicht noch einmal gefragt', async () => {
    const { f, gestellt } = fragen(() => [{ selected: [1], other: 'lass das' }])
    const satz = await f.klaeren(...run('rm -rf /'))
    expect(satz).toBe('Der Benutzer möchte nicht, dass dieser Befehl außerhalb des Projekts etwas ändert (/). Er wurde nicht ausgeführt – versuche es dort nicht noch einmal. Er schreibt dazu: lass das')
    expect(f.neinGesagt()).toBe(true)
    expect(await f.klaeren(...run('sudo rm -rf /'))).toBe(satz)
    expect(gestellt).toHaveLength(1)
    expect(await f.klaeren(...run('npm test'))).toBeNull()
    expect(f.neinGesagt()).toBe(false)
  })
  it('keine Antwort oder niemand zu fragen: der Befehl laeuft nicht', async () => {
    expect(await fragen(() => null).f.klaeren(...run('rm -rf ~'))).toBe('Die Frage zu diesem Befehl blieb unbeantwortet – er wurde nicht ausgeführt. Arbeite ohne ihn weiter.')
    expect(await fragen(() => null, { ask: false }).f.klaeren(...run('rm -rf ~'))).toMatch(/hier kann niemand gefragt werden\. Er wurde nicht ausgeführt\.$/)
  })
  it('rohes Laufwerk: eigene Frage, Nein haelt den Befehl auf', async () => {
    const { f, gestellt } = fragen(() => [{ selected: [1] }])
    expect(await f.klaeren(...run('mkfs.ext4 /dev/sdb1'))).toBe('Der Benutzer möchte nicht, dass dieser Befehl direkt auf ein Laufwerk zugreift. Er wurde nicht ausgeführt – versuche es dort nicht noch einmal.')
    expect(gestellt[0]!.question).toBe('Dieser Befehl greift direkt auf ein Laufwerk zu. Darf er laufen? – mkfs.ext4 /dev/sdb1')
  })
  it('gewoehnliche Ordner ausserhalb (echte Ordner im Temp-Ordner dieses Tests): ein Befehl, eine Frage, auch bei mehreren Zielen', async () => {
    for (const d of ['eins', 'zwei']) mkdirSync(join(root, d))
    const befehl = `${WIN ? 'rd /s /q' : 'rm -rf'} ${join(root, 'eins')} ${join(root, 'zwei')}`
    const ja = fragen(() => [{ selected: [0] }], { folders: satz().folders, refusal: () => null })
    expect(await ja.f.klaeren(...run(befehl))).toBeNull()
    expect(ja.gestellt).toHaveLength(1)
    expect(ja.dazu).toEqual([])
    const nein = fragen(() => [{ selected: [1] }], { folders: satz().folders, refusal: () => null })
    expect(await nein.f.klaeren(...run(befehl))).toContain('Er wurde nicht ausgeführt')
    expect(nein.gestellt).toHaveLength(1)
    expect(nein.f.neinGesagt()).toBe(true)
    expect(await fragen(() => null, { ask: false, folders: satz().folders, refusal: () => null }).f.klaeren(...run(befehl))).toMatch(/hier kann niemand gefragt werden/)
  })
})
