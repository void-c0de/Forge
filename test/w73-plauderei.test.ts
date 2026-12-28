// Welle 73: Plaudern ist kein Auftrag. Ein Gruß mit Tippfehler ("hallo moiin") bekam den Hinweis "Kein Tool-Call - schreibe ## Fertig":
// eine Modellrunde extra und "Fertig – verify grün" unter dem Gruß. Nur Mock-Server, erfundene Daten.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { ForgeAgent } from '@core/index'
import { isPlainChat } from '@core/agent'
import { plainFinish } from '@core/run-end'
import type { ChatMessage, RunEvent, RunOptions } from '@core/types'
import { buildItems } from '../src/renderer/src/components/ChatView'

let srv: MockServer | null = null
let cwd = ''
let n = 0
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w73-')); await writeFile(join(cwd, 'a.txt'), 'eins\n') })
afterEach(async () => { await srv?.close(); srv = null; await rm(cwd, { recursive: true, force: true }) })

async function run(userInput: string, script: MockTurn[]): Promise<RunEvent[]> {
  srv = await startMockServer(script)
  const ev: RunEvent[] = []
  const o: RunOptions = {
    runId: `w73-${++n}`, sessionId: 's-w73', cwd, mode: 'auto', messages: [], userInput, maxToolRounds: 10, commandTimeoutSec: 10, maxOutputLines: 60, compressThresholdPct: 90,
    verifyCommand: 'node -e "process.exit(0)"', autoLearn: false, projectMemory: false,
    model: { baseUrl: srv.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }
  }
  await new ForgeAgent().startRun(o, (e) => ev.push(e))
  return ev
}
const nudges = (ev: RunEvent[]): number => ev.filter((e) => e.type === 'loop_guard' && e.kind === 'nudge').length

describe('Plaudern beendet den Lauf mit der ersten Antwort', () => {
  for (const text of ['hallo moiin', 'gut gut gut', 'joa läuft bei mir alles soweit', 'ich bin heute echt müde']) {
    it(text, async () => {
      const ev = await run(text, [{ content: 'Moin! Alles gut bei dir?' }, { content: '## Fertig\n- Geändert: -\n- Prüfbefehl: -\n- Ergebnis: Gruß beantwortet.' }])
      expect(nudges(ev)).toBe(0)
      expect(srv!.requests).toHaveLength(1)
      expect(ev.some((e) => e.type === 'done')).toBe(true)
      expect(ev.some((e) => e.type === 'verify_result')).toBe(false)
    })
  }

  it('ein Auftrag oder eine Ankündigung wird weiter angestupst', async () => {
    expect(nudges(await run('Ergänze in a.txt die Zeile zwei und ändere den Rest nicht.', [{ content: 'Das klingt machbar.' }, { content: '## Fertig\n- Geändert: a.txt\n- Ergebnis: ok' }]))).toBe(1)
    await srv!.close()
    expect(nudges(await run('der knopf ist zu klein', [{ content: 'Ich schaue mir das an und mache ihn größer.' }, { content: '## Fertig\n- Geändert: -\n- Ergebnis: ok' }]))).toBe(1)
  })

  it('isPlainChat: Auftragsverb, höfliche Bitte, leere Antwort und angekündigte Arbeit sind kein Plaudern', () => {
    expect(isPlainChat('hallo moiin', [], 'Moin!')).toBe(true)
    expect(isPlainChat('ändere die Farbe', [], 'Okay.')).toBe(false)
    expect(isPlainChat('kannst du den Server beenden', [], 'Okay.')).toBe(false)
    expect(isPlainChat('der Test ist rot', ['fix'], 'Okay.')).toBe(false)
    expect(isPlainChat('hm', [], '  ')).toBe(false)
    for (const a of ['Ich werde das prüfen.', 'Als Nächstes lese ich die Datei.', "I'll check that."]) expect(isPlainChat('hm', [], a), a).toBe(false)
  })
})

describe('Anzeige: "## Fertig" ohne Arbeit ist eine normale Antwort', () => {
  it('zeigt nur den Text', () => {
    expect(plainFinish('## Fertig\n- Geändert: -\n- Prüfbefehl: -\n- Ergebnis: Beide Grüße beantwortet.', false)).toBe('Beide Grüße beantwortet.')
    expect(plainFinish('## Fertig – alles gut\n- Geändert: keine Dateien\n- Prüfbefehl: keine – Smalltalk\n- Ergebnis: „gut gut gut“ bestätigt.', false)).toBe('„gut gut gut“ bestätigt.')
    expect(plainFinish('Moin!\n\n## Fertig\n- **Geändert:** nichts\n- **Ergebnis:** Alles klar.', false)).toBe('Moin!\n\nAlles klar.')
  })
  it('echte Abschlüsse bleiben: es wurde gearbeitet, oder die Meldung nennt Dateien bzw. einen Befehl', () => {
    const echt = '## Fertig\n- Geändert: src/a.ts\n- Prüfbefehl: npm test → grün\n- Ergebnis: läuft'
    expect(plainFinish(echt, false)).toBeNull()
    expect(plainFinish('## Fertig\n- Geändert: -\n- Ergebnis: ok', true)).toBeNull()
    expect(plainFinish('Nur Text', false)).toBeNull()
    expect(plainFinish('## Fertig\n- Geändert: keinfehler.ts\n- Ergebnis: ok', false)).toBeNull()
  })
  it('die Zeile weiß, ob seit der letzten Nachricht gearbeitet wurde', () => {
    const m = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: 1, ...extra })
    const items = buildItems([
      m('user', 'mach'), m('assistant', '', { toolCalls: [{ id: '1', name: 'edit_file', arguments: { path: 'a' } }] }), m('tool', 'ok', { toolCallId: '1' }), m('assistant', '## Fertig\n- Geändert: a'),
      m('user', 'danke'), m('assistant', '## Fertig\n- Geändert: -')
    ])
    expect(items.filter((x) => x.msg.content.startsWith('## Fertig')).map((x) => x.worked === true)).toEqual([true, false])
  })
})
