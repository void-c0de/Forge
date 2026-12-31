// Welle 91 (Fahrplan Schritt 23): Kürzen ohne Modell. (a) Alte, gelungene write_file-Aufrufe mit großem Inhalt werden zu einer Zeile
// „geschrieben: pfad (N Zeilen)“; kleine Änderungen und Fehlschläge bleiben stehen. (b) Der Pfad zur vollen Ausgabe eines Befehls
// bleibt im Ersatztext. Nur erfundene Testdaten, kein Modell, echte Kürz-Funktionen.
import { describe, expect, it } from 'vitest'
import { WRITE_LOG_PREFIX, compactHistory, dropToolOutputs } from '../src/core/context/compressor'
import { estimateMessagesTokens } from '../src/core/context/tokens'
import { logNote } from '../src/core/tools/output'
import type { ChatMessage, ToolCall } from '../src/core/types'

let t = 1
const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: t++ })
function runde(name: string, args: Record<string, unknown>, ausgabe: string, ok = true): ChatMessage[] {
  const call: ToolCall = { id: `c${t}`, name, arguments: args }
  return [{ role: 'assistant', content: '', toolCalls: [call], createdAt: t++ }, { role: 'tool', content: ausgabe, toolCallId: call.id, ok, createdAt: t++ }]
}
const inhalt = (i: number, zeilen = 300): string => Array.from({ length: zeilen }, (_, k) => `export const wert_${i}_${k} = ${k} // erfundene Zeile`).join('\n')
const ende = (): ChatMessage[] => [...runde('run_command', { command: 'node pruefe.mjs' }, 'exit 0\nalles gut'), ...runde('run_command', { command: 'node fertig.mjs' }, 'exit 0\nfertig')]

describe('Welle 91: Protokollpfad bleibt beim Kürzen', () => {
  it('10 von 10 alten Befehlsausgaben behalten den Pfad zur vollen Ausgabe', () => {
    const pfade = Array.from({ length: 10 }, (_, i) => `.forge/tmp/befehl-abc${i}-0f0f0f.log`)
    const messages: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user('Baue die Lagerliste.')]
    pfade.forEach((p, i) => messages.push(...runde('run_command', { command: `node bau${i}.mjs` }, `exit ${i % 2}\nZeile A\n… 900 Zeilen ausgelassen …\nZeile Z\n${logNote(p, 904)}`, i % 2 === 0)))
    for (let i = 0; i < 4; i++) messages.push(...runde('run_command', { command: `node spaet${i}.mjs` }, 'exit 0\nok'))
    const kurz = dropToolOutputs(messages)
    const alt = kurz.filter((m) => m.role === 'tool').slice(0, 10)
    expect(alt.every((m) => m.content.startsWith('[Ausgabe entfernt'))).toBe(true)
    expect(alt.every((m) => !m.content.includes('\n'))).toBe(true)
    expect(pfade.filter((p, i) => alt[i]!.content.includes(p)).length).toBe(10)
    // ohne Protokoll bleibt der Ersatztext Zeichen für Zeichen wie bisher
    const ohne = dropToolOutputs([user('x'), ...runde('run_command', { command: 'a' }, 'exit 0\neins\nzwei'), ...ende(), ...ende()])
    expect(ohne[2]!.content).toBe('[Ausgabe entfernt – 3 Zeilen, ok]')
    // zweimal kürzen ändert nichts mehr (sonst läse das Modell den Anfang neu ein)
    expect(dropToolOutputs(kurz)).toEqual(kurz)
  })
})

describe('Welle 91: große Schreib-Aufrufe falten', () => {
  const lang = (): ChatMessage[] => {
    const messages: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user('Lege 15 Module an.')]
    for (let i = 0; i < 15; i++) messages.push(...runde('write_file', { path: `src/modul${i}.ts`, content: inhalt(i) }, `geschrieben: src/modul${i}.ts (300 Zeilen)`))
    messages.push(...ende())
    return messages
  }

  it('15 write_file-Runden schrumpfen auf höchstens 12.000 Token, jeder Pfad bleibt genannt', () => {
    const messages = lang()
    expect(estimateMessagesTokens(messages)).toBeGreaterThan(40_000)
    const out = compactHistory(messages, 2000)
    expect(estimateMessagesTokens(out)).toBeLessThanOrEqual(12_000)
    const zeilen = out.filter((m) => m.role === 'user' && m.content.startsWith(WRITE_LOG_PREFIX))
    expect(zeilen.length).toBe(1)
    for (let i = 0; i < 15; i++) expect(zeilen[0]!.content).toContain(`- geschrieben: src/modul${i}.ts (300 Zeilen)`)
    // der Auftrag und die letzte Runde bleiben, wie sie sind
    expect(out[1]).toEqual(messages[1])
    expect(out.at(-1)).toEqual(messages.at(-1))
    // kein Aufruf ohne Antwort und keine Antwort ohne Aufruf
    const ids = new Set(out.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => c.id) : [])))
    const antworten = out.filter((m) => m.role === 'tool').map((m) => m.toolCallId)
    expect(antworten.every((id) => ids.has(id!))).toBe(true)
    expect(antworten.length).toBe(ids.size)
    // erneutes Kürzen lässt den gefalteten Anfang stehen
    expect(compactHistory(out, 2000)).toEqual(out)
  })

  it('kleine Änderungen, kleine Dateien und Fehlschläge bleiben als Aufruf stehen', () => {
    const messages: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user('Ändere drei Dinge.')]
    messages.push(...runde('edit_file', { path: 'src/a.ts', old_string: 'alt', new_string: 'neu' }, 'geändert: src/a.ts'))
    messages.push(...runde('write_file', { path: 'src/klein.ts', content: 'export const a = 1\n' }, 'geschrieben: src/klein.ts (1 Zeilen)'))
    messages.push(...runde('write_file', { path: 'src/kaputt.ts', content: inhalt(1) }, 'Nicht geschrieben: src/kaputt.ts. Pfad außerhalb', false))
    messages.push(...runde('edit_file', { path: 'src/b.ts', old_string: inhalt(2, 40), new_string: inhalt(3, 40) }, 'geändert: src/b.ts'))
    messages.push(...ende())
    const out = compactHistory(messages, 100)
    const namen = out.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => `${c.name} ${String(c.arguments.path ?? '')}`) : []))
    expect(namen).toContain('edit_file src/a.ts')
    expect(namen).toContain('write_file src/klein.ts')
    expect(namen).toContain('write_file src/kaputt.ts')
    expect(namen).toContain('edit_file src/b.ts')
    expect(out.some((m) => m.content.startsWith(WRITE_LOG_PREFIX))).toBe(false)
  })

  it('eine Runde mit Lesen und Schreiben zugleich bleibt stehen; Lese-Runden falten wie bisher', () => {
    const messages: ChatMessage[] = [{ role: 'system', content: 'sys', createdAt: 0 }, user('Gemischt.')]
    const a: ToolCall = { id: 'm1', name: 'write_file', arguments: { path: 'src/x.ts', content: inhalt(4) } }
    const b: ToolCall = { id: 'm2', name: 'grep', arguments: { pattern: 'wert', path: 'src' } }
    messages.push({ role: 'assistant', content: '', toolCalls: [a, b], createdAt: t++ }, { role: 'tool', content: 'geschrieben: src/x.ts (300 Zeilen)', toolCallId: 'm1', ok: true, createdAt: t++ }, { role: 'tool', content: 'src/x.ts:1: wert', toolCallId: 'm2', ok: true, createdAt: t++ })
    messages.push(...runde('grep', { pattern: 'lager', path: 'src' }, 'src/y.ts:3: lager'))
    messages.push(...runde('write_file', { path: 'src/z.ts', content: inhalt(5) }, 'geschrieben: src/z.ts (300 Zeilen)'))
    messages.push(...ende())
    const out = compactHistory(messages, 100)
    expect(out.some((m) => m.role === 'assistant' && m.toolCalls?.some((c) => c.id === 'm1'))).toBe(true)
    const lesen = out.findIndex((m) => m.role === 'user' && m.content.includes('- grep lager in src'))
    const schreiben = out.findIndex((m) => m.role === 'user' && m.content.startsWith(WRITE_LOG_PREFIX))
    expect(lesen).toBeGreaterThan(0)
    expect(schreiben).toBe(lesen + 1)
    expect(out[lesen]!.content).not.toContain('geschrieben')
  })
})
