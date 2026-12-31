// Welle 87 (Schritt 8): Skill-Anleitungen und MCP-Antworten kommen ganz an. Bisher kappte dispatchTool JEDE Zeile über 300 Zeichen - ein
// langer Absatz einer Anleitung oder eine einzeilige JSON-Antwort eines MCP-Werkzeugs war damit still abgeschnitten.
// Ausschließlich frei erfundene Testdaten (Regel 5a).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_TOOLS, dispatchTool, toOpenAiTools } from '@core/tools/registry'
import { jsonUmbrechen } from '@core/tools/output'
import type { ToolContext } from '@core/types'

let cwd: string
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), 'forge-w87-')) })
afterEach(async () => { await rm(cwd, { recursive: true, force: true }) })

const ctxMit = (extra: Record<string, unknown>): ToolContext => ({ cwd, commandTimeoutSec: 15, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, readCache: new Map(), ...extra }) as ToolContext

/** Erfundener Absatz mit genau n Zeichen (eine Zeile). */
const absatz = (n: number): string => 'Prüfe zuerst die Vorlage und trage dann jedes Feld der Reihe nach ein. '.repeat(Math.ceil(n / 70)).slice(0, n - 1) + '.'
const skills = (text: string): unknown => ({ list: () => [{ name: 'formular' }], read: () => text })
const mcp = (antwort: string): unknown => ({ call: async () => ({ ok: true, output: antwort }) })

describe('w87 Schritt 8: Skill-Anleitungen und MCP-Antworten kommen ganz an', () => {
  it('w87: ein Skill-Absatz mit 814 Zeichen kommt mit 814 Zeichen an (bisher 300)', async () => {
    const p = absatz(814)
    expect(p.length).toBe(814)
    const r = await dispatchTool('use_skill', { name: 'formular' }, ctxMit({ skills: skills(`Kurze Zeile.\n\n${p}\n\nEnde.`) }))
    expect(r.ok).toBe(true)
    expect(r.output).toContain(p)
    expect(r.output).not.toContain('…')
  })

  it('w87: eine einzeilige MCP-Antwort mit 2.331 Zeichen kommt ohne Verlust an (bisher 300)', async () => {
    const eintraege = Array.from({ length: 50 }, (_, i) => ({ id: i, title: 'Eintrag ' + i, state: 'offen' }))
    let big = JSON.stringify(eintraege)
    eintraege[0]!.title += 'x'.repeat(2331 - big.length) // genau die Länge der Probe
    big = JSON.stringify(eintraege)
    expect(big.length).toBe(2331)
    const r = await dispatchTool('mcp', { action: 'call', server: 'demo', tool: 'liste' }, ctxMit({ mcp: mcp(big) }))
    expect(r.ok).toBe(true)
    expect(JSON.parse(r.output)).toEqual(eintraege) // kein Zeichen fehlt
    expect(r.output.split('\n').length).toBeGreaterThan(40) // umbrochen: je Eintrag eine Zeile
  })

  it('w87: einzeiliges JSON wird umbrochen, anderes bleibt Zeichen für Zeichen', () => {
    expect(jsonUmbrechen('[{"a":1},{"a":2}]')).toBe('[\n{"a":1},\n{"a":2}\n]')
    expect(jsonUmbrechen('{"x":[1,2],"y":"z"}')).toBe('{\n"x":[1,2],\n"y":"z"\n}')
    for (const t of ['kein JSON', '[1,2', '{"a":1}\n{"a":2}', '"nur Text"', '[]', '{}', '42']) expect(jsonUmbrechen(t)).toBe(t)
  })

  it('w87: über 12.000 Zeichen liegt die volle Antwort in der Auslagerungsdatei, der Pfad steht im Ergebnis', async () => {
    const big = JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ id: i, text: 'Erfundener Eintrag Nummer ' + i + ' mit etwas Text dahinter.' })))
    expect(big.length).toBeGreaterThan(12_000)
    const r = await dispatchTool('mcp', { action: 'call', server: 'demo', tool: 'liste' }, ctxMit({ mcp: mcp(big) }))
    expect(r.output.length).toBeLessThanOrEqual(12_000)
    const pfad = /\.forge\/tmp\/mcp-[^\s]+\.log/.exec(r.output)?.[0]
    expect(pfad).toBeTruthy()
    expect(JSON.parse(await readFile(join(cwd, pfad!), 'utf8'))).toHaveLength(400)
    expect(r.output).toContain('"id":399') // das Ende bleibt im Ergebnis
    // abgeschaltet (agent.outputToFile aus): nur gekürzt, keine Datei
    const ohne = await dispatchTool('mcp', { action: 'call', server: 'demo', tool: 'liste' }, ctxMit({ mcp: mcp(big), spillLogs: false }))
    expect(ohne.output).not.toContain('.forge/tmp')
    expect(ohne.output.length).toBeLessThanOrEqual(12_000)
  })

  it('w87: eine lange Skill-Anleitung bleibt unter 12.000 Zeichen und nennt die Datei mit dem ganzen Text', async () => {
    const lang = Array.from({ length: 40 }, (_, i) => `Schritt ${i + 1}: ${absatz(500)}`).join('\n\n')
    const r = await dispatchTool('use_skill', { name: 'formular' }, ctxMit({ skills: skills(lang) }))
    expect(r.output.length).toBeLessThanOrEqual(12_000)
    const pfad = /\.forge\/tmp\/skill-[^\s]+\.log/.exec(r.output)?.[0]
    expect(await readFile(join(cwd, pfad!), 'utf8')).toContain('Schritt 40: ')
  })

  it('w87: alle anderen Werkzeuge kürzen lange Zeilen wie bisher, und das neue Feld geht nicht ans Modell', async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(cwd, 'lang.txt'), 'a'.repeat(900) + '\n', 'utf8')
    const r = await dispatchTool('grep', { pattern: 'aaa' }, ctxMit({}))
    expect(r.output).toContain('…')
    expect(r.output.length).toBeLessThan(400)
    expect(ALL_TOOLS.filter((t) => t.ganzeZeilen).map((t) => t.name)).toEqual(['use_skill', 'mcp'])
    expect(JSON.stringify(toOpenAiTools(ALL_TOOLS))).not.toContain('ganzeZeilen')
  })
})
