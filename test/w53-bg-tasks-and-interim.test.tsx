// @vitest-environment happy-dom
// Welle 53: Hintergrund-Aufgaben mit Hauptchat-Vorrang + voll lesbare Zwischentexte (ausschliesslich erfundene Testdaten)
import { describe, it, expect } from 'vitest'
import { buildItems } from '../src/renderer/src/components/ChatView'
import { parseSlashCommand } from '../src/renderer/src/lib/commands'
import { createGpuSlot } from '../src/main/gpu-slot'
import { BgTaskManager } from '../src/main/bg-tasks'
import { HintergrundSpur } from '../src/main/hintergrund-spur'
import type { ChatMessage } from '../src/core/types'

describe('Welle 53 – Zwischentexte & Hintergrund-Aufgaben', () => {
  it('groupMessages schluckt echten Text vor einem Tool-Call NICHT in die vorige Schrittgruppe', () => {
    const msgs: ChatMessage[] = [
      { role: 'user', content: 'Installiere die Demo-App', createdAt: 1 },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'run_command', arguments: { command: 'echo build' } }], createdAt: 2 },
      { role: 'tool', toolCallId: 'c1', toolName: 'run_command', ok: true, content: 'ok', createdAt: 3 },
      // Stummer Tool-Zug -> darf in dieselbe Schrittgruppe
      { role: 'assistant', content: '', reasoning: 'Kurz pruefen', toolCalls: [{ id: 'c2', name: 'read_file', arguments: { path: 'a.txt' } }], createdAt: 4 },
      { role: 'tool', toolCallId: 'c2', toolName: 'read_file', ok: true, content: 'inhalt', createdAt: 5 },
      // Echter Text an den Benutzer + Tool-Call -> MUSS eigene volle Nachricht bleiben!
      {
        role: 'assistant',
        content: 'Jetzt auf dem Handy:\n1. Tippen\n2. Bestätigen',
        reasoning: 'Benutzer muss jetzt tippen',
        toolCalls: [{ id: 'c3', name: 'read_output', arguments: { id: 'bg1' } }],
        createdAt: 6
      },
      { role: 'tool', toolCallId: 'c3', toolName: 'read_output', ok: true, content: 'fertig', createdAt: 7 }
    ]

    const items = buildItems(msgs, false)
    // user + stumme Schrittgruppe (c1, c2) + eigene volle Nachricht mit c3
    expect(items.length).toBe(3)
    expect(items[1].msg.toolCalls?.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(items[2].msg.content).toContain('Jetzt auf dem Handy:')
    expect(items[2].msg.toolCalls?.map((c) => c.id)).toEqual(['c3'])
  })

  it('parseSlashCommand erkennt /bg und Alias /hintergrund', () => {
    expect(parseSlashCommand('/bg Schreibe Tests fuer parser.ts')).toEqual({
      name: 'bg',
      arg: 'Schreibe Tests fuer parser.ts',
      known: true
    })
    expect(parseSlashCommand('/hintergrund Refactoring pruefen')).toEqual({
      name: 'bg',
      arg: 'Refactoring pruefen',
      known: true
    })
  })

  it('Hintergrund wartet bei belegtem GPU-Slot des Chats und rechnet nach der Freigabe zu Ende', async () => {
    const gpuSlot = createGpuSlot()
    const releaseMain = await gpuSlot.acquire('Auftrag') // der Chat vorne rechnet gerade
    const steps: string[] = []
    const w = new HintergrundSpur({ gpuSlot, onState: (_id, z) => steps.push(`${z.status}: ${z.step}`) }).weiche('b1', true)
    const p = w.gate(async () => { expect(gpuSlot.holder()).toBe('Hintergrund'); return 'Alles geprueft.' }, new AbortController().signal)
    await new Promise((r) => setTimeout(r, 20))
    expect(steps.at(-1)).toContain('paused: Pausiert – dein Chat hat Vorrang')
    releaseMain()
    expect(await p).toBe('Alles geprueft.')
    expect(steps.at(-1)).toContain('running')
    expect(gpuSlot.holder()).toBeNull()

    const gemeldet: number[] = []
    const mgr = new BgTaskManager({ broadcast: (l) => gemeldet.push(l.length) })
    const t = mgr.anlegen({ id: 'b1', sessionId: 's-bg', cwd: '/tmp', prompt: 'Pruefe das Modul', startedAt: 1 })
    expect(mgr.dismiss(t.id)).toBe(false) // laeuft noch
    mgr.fertig('b1', { status: 'done', step: 'Fertig' })
    expect(mgr.dismiss(t.id)).toBe(true)
    expect(mgr.list('s-bg')).toEqual([])
    expect(gemeldet).toEqual([1, 1, 0])
  })
})
