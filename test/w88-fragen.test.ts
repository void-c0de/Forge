// Welle 88 (Schritt 11): Fragen nur dort, wo sie etwas schuetzen. Harmlose, nur anzeigende Befehle („git status“, „git log -5“, „ls src“)
// fragen in keinem Frage-Modus und laufen im Modus plan. Der echte Weg durch agent.ts gegen die Server-Attrappe; gezaehlt werden die
// Freigabe-Fragen. Erfundene Testdaten; es laeuft nur, was nichts aendert.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '@core/index'
import { fragtNieBefehl } from '@core/permissions'
import type { ChatMessage, RunEvent, RunOptions, ToolCall } from '@core/types'
import { startMockServer, type MockServer } from './mock-server'

let cwd: string
let srv: MockServer
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'forge-w88-fragen-'))
  await mkdir(join(cwd, 'src'))
  await writeFile(join(cwd, 'src', 'a.txt'), 'eins\n')
})
afterEach(async () => { await srv?.close(); await rm(cwd, { recursive: true, force: true }) })

async function lauf(befehle: string[], mode: RunOptions['mode']): Promise<{ fragen: string[]; ausgaben: string[] }> {
  srv = await startMockServer([{ toolCalls: befehle.map((command) => ({ name: 'run_command', arguments: { command } })) }, { content: 'Fertig.' }])
  const events: RunEvent[] = []
  const fragen: string[] = []
  await new ForgeAgent().startRun({
    runId: 'r-w88', sessionId: 's-w88', cwd, mode, messages: [], userInput: 'Aufgabe.', maxToolRounds: 4, commandTimeoutSec: 10, maxOutputLines: 60, autoVerify: false,
    askPermission: async (c: ToolCall) => { fragen.push(String(c.arguments.command)); return false },
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, maxTokens: 512 }
  }, (e) => events.push(e))
  return { fragen, ausgaben: events.flatMap((e) => (e.type === 'message' && e.message.role === 'tool' ? [(e.message as ChatMessage).content] : [])) }
}

const HARMLOS = ['git status', 'git log -5', 'ls src']

describe('w88: nur anzeigende Befehle fragen nicht', () => {
  for (const mode of ['manual', 'accept_edits'] as const) {
    it(`Modus ${mode}: 0 Fragen, die Befehle laufen`, async () => {
      const { fragen, ausgaben } = await lauf(HARMLOS, mode)
      expect(fragen).toEqual([])
      expect(ausgaben).toHaveLength(3)
      expect(ausgaben.filter((a) => /abgelehnt|Gesperrt/i.test(a))).toEqual([])
    })
  }
  it('Modus plan: erlaubt, nichts wird gefragt, nichts entsteht', async () => {
    const { fragen, ausgaben } = await lauf(HARMLOS, 'plan')
    expect(fragen).toEqual([])
    expect(ausgaben.filter((a) => a.startsWith('Gesperrt'))).toEqual([])
    expect((await readdir(cwd)).sort()).toEqual(['src'])
  })
})

describe('w88: die Regel selbst', () => {
  const ja = ['git status', 'git log -5', 'ls src', 'git diff', 'git log main..thema', 'git show HEAD~2:src/a.txt', 'git log --pretty=format:%h', 'cat src/a.txt', 'grep -rn eins src', 'head -n 5 src/a.txt', 'git branch -a', 'node --version', 'npm ls', 'echo hallo']
  const nein = ['cat ../x', 'npm view x', 'npm outdated', 'npm audit', 'cat /etc/hosts', 'cat ~/x', 'ls ..', 'type C:\\Windows\\win.ini', 'dir \\\\rechner\\freigabe', 'cat $HOME/x', 'type %USERPROFILE%\\x', 'echo $(whoami)', 'git status; rm -rf x', 'ls src > liste.txt', 'cat src/../../x', 'cat "../x"', 'ls --color=../x', 'cat {.,}./x', 'cat .*/x', 'cat x\\..\\y', 'npm test', 'rm -rf src', 'tsc --noEmit', 'cargo metadata', 'pip list --outdated', 'git branch neu', '']
  for (const win of [false, true]) {
    it(`${win ? 'Windows' : 'Linux'}: harmlos`, () => { for (const b of ja) expect(fragtNieBefehl(b, win), b).toBe(true) })
    it(`${win ? 'Windows' : 'Linux'}: fragt weiter`, () => { for (const b of nein) expect(fragtNieBefehl(b, win), b).toBe(false) })
  }
  it('Schalter der Eingabeaufforderung zaehlen nur unter Windows nicht als Pfad', () => {
    for (const b of ['dir /s /b', 'findstr /s /i eins *.txt', 'tree /f', 'dir /a:h src']) {
      expect(fragtNieBefehl(b, true), b).toBe(true)
      expect(fragtNieBefehl(b, false), b).toBe(false)
    }
    for (const b of ['dir /etc', 'type /s', 'dir C:', 'dir D:src']) expect(fragtNieBefehl(b, true), b).toBe(false)
  })
})
