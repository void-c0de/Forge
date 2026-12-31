// Welle 47: Etappen-Karte nach jeder beendeten Etappe (PC und App) und Etappen-Pille waehrend des Laufs.
// Reine Anzeige aus dem gespeicherten Verlauf - nichts davon geht ans Modell. Nur erfundene Testdaten.
import Etappen from '../src/renderer/src/components/eingabe/Etappen'
import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import type { ChatMessage, RunTask } from '../src/core/types'
import { stageNote } from '../src/core/agent'
import { stageCards, stageCardText, stageCardsByEntry } from '../src/core/stage-cards'

vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import ChatView from '../src/renderer/src/components/ChatView'
import { setStateForTests } from '../src/renderer/src/state/store'
import { stuecke } from '../mobile/src/lib/stuecke'

const titles = ['Parser anlegen', 'Lexer anpassen', 'Tests ergänzen']
const task = (i: number, status: RunTask['status'] = 'running'): RunTask => ({ id: `t${i + 1}`, title: titles[i], files: [`src/teil${i}.ts`], status })
let t = 1000
const m = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ role, content, createdAt: ++t, ...extra })

/** Erfundener Lauf mit drei Etappen (Format der Hinweise wie im Agenten: stageNote). */
function etappenLauf(fertig: boolean): ChatMessage[] {
  const out: ChatMessage[] = [
    m('user', 'Erfundener Auftrag: Rechner mit Parser bauen'),
    m('assistant', '', { toolCalls: [{ id: 'c-plan', name: 'set_tasks', arguments: { tasks: titles.map((x) => ({ title: x, files: [] })) } }] }),
    m('tool', 'Etappen angelegt', { toolCallId: 'c-plan', toolName: 'set_tasks' })
  ]
  for (let i = 0; i < 3; i++) {
    out.push(m('user', stageNote(i + 1, 3, task(i), titles.slice(0, i).map((_, k) => task(k, 'done')))))
    out.push(m('assistant', `## Fertig\nEtappe ${i + 1} erledigt.`))
    if (!fertig && i === 1) {
      out.push(m('assistant', `## Abgebrochen – Etappe 3/3 nicht abgeschlossen: ${titles[2]}`))
      return out
    }
  }
  out.push(m('assistant', `## Fertig – 3 Etappen\n- t1 ${titles[0]}: ok`))
  return out
}

describe('Etappen-Karten aus dem Verlauf', () => {
  it('nach jeder Etappe eine Karte an der richtigen Stelle, mit ✓/▶/○', () => {
    const msgs = etappenLauf(true)
    const cards = stageCards(msgs)
    expect(cards.map(stageCardText)).toEqual([
      'Etappe 1/3 fertig – weiter mit 2: Lexer anpassen',
      'Etappe 2/3 fertig – weiter mit 3: Tests ergänzen',
      'Alle 3 Etappen fertig'
    ])
    // Karte steht hinter der letzten Nachricht der Etappe (vor dem naechsten Etappen-Hinweis)
    expect(msgs[cards[0].at].content).toContain('Etappe 1 erledigt')
    expect(msgs[cards[0].at + 1].content).toMatch(/^\[Harness\] Etappe 2\/3/)
    expect(cards[0].tasks.map((x) => x.status)).toEqual(['done', 'running', 'open'])
    expect(cards[2].tasks.every((x) => x.status === 'done')).toBe(true)
  })
  it('Abbruch: Karte mit ✗, neuer Auftrag beginnt von vorn, Todo-Listen ohne Karten', () => {
    const msgs = etappenLauf(false)
    const cards = stageCards(msgs)
    expect(cards.map(stageCardText)).toEqual(['Etappe 1/3 fertig – weiter mit 2: Lexer anpassen', 'Etappe 3/3 nicht abgeschlossen'])
    expect(cards[1].tasks.map((x) => x.status)).toEqual(['done', 'done', 'failed'])
    const todo = [m('user', 'Erfundene kleine Aufgabe'), m('assistant', '', { toolCalls: [{ id: 'c-todo', name: 'set_tasks', arguments: { todo: true, tasks: [{ title: 'a' }] } }] }), m('assistant', '## Fertig\nok')]
    expect(stageCards(todo)).toEqual([])
    // Wiederholung derselben Etappe (zweiter Versuch) erzeugt keine Karte
    const retry = etappenLauf(true)
    retry.splice(5, 0, m('user', stageNote(2, 3, task(1), [task(0, 'done')], { retry: 'erfundener Grund' })))
    expect(stageCards(retry).length).toBe(3)
  })
  it('Zuordnung zu angezeigten Eintraegen und Pille', () => {
    const map = stageCardsByEntry(stageCards(etappenLauf(true)), [0, 1, 4, 6, 8, 9])
    expect([...map.keys()]).toEqual([2, 3, 4])
  })
  it('reine Anzeige: der Agent bekommt nichts davon (kein Import im Kern ausser der Anzeige-Datei)', () => {
    for (const f of ['src/core/agent.ts', 'src/core/llm/client.ts']) {
      try { expect(readFileSync(f, 'utf8')).not.toContain('stage-cards') } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
    }
  })
})

describe('Anzeige PC und App', () => {
  it('PC: Karten im Chat (auch nach dem Neuladen = nur aus dem Verlauf) und Etappen-Zeile über dem Eingabefeld im laufenden Auftrag', () => {
    const session = { id: 's-erfunden-etappen', title: 'x', cwd: '/tmp/erfunden', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: etappenLauf(true), stats: null }
    setStateForTests({ session: session as never, activeRunId: null, runs: [], tasks: {}, todoRuns: {} })
    let html = renderToStaticMarkup(<ChatView />)
    // Je abgeschlossener Etappe eine ruhige Zeile im Verlauf (Stufen stecken hinter dem Pfeil)
    expect(html.match(/data-schritt="etappe"/g)?.length).toBe(3)
    expect(html).toContain('Etappe fertig')
    expect(html).toContain('Lexer anpassen')
    expect(html).toContain('2 von 3')
    expect(renderToStaticMarkup(<Etappen />)).toBe('')
    setStateForTests({ activeRunId: 'r-erfunden', tasks: { 'r-erfunden': [task(0, 'done'), task(1, 'running'), task(2, 'open')] } })
    html = renderToStaticMarkup(<Etappen />)
    expect(html).toContain('aria-label="Etappe 2 von 3: Lexer anpassen"') // Welle 91: Karte am Eingabefeld
    expect(html).toContain('<span class="stg-zahl">2 von 3</span>')
    expect(html).toContain('Lexer anpassen')
    setStateForTests({ activeRunId: null, tasks: {} })
  })
  it('App: derselbe Stand als Schritt in der ruhigen Zeile, aufgeklappt mit allen Etappen', () => {
    const l = stuecke({ messages: etappenLauf(true) as never }).flatMap((x) => (x.art === 'gruppe' ? x.schritte : []))
    const e = l.find((x) => x.etappen)!
    expect(e.satz).toContain('Etappe 1/3 fertig – weiter mit 2: Lexer anpassen')
    expect(e.etappen!.map((t) => [t.title, t.status])).toEqual([['Parser anlegen', 'done'], ['Lexer anpassen', 'running'], ['Tests ergänzen', 'open']])
  })
})

describe('stage-cards ohne PC-Abhängigkeiten (App-Build)', () => {
  it('Konstanten gleich wie in types.ts', async () => {
    const sc = await import('../src/core/stage-cards')
    const t = await import('../src/core/types')
    expect(sc.HARNESS_STAGE_PREFIX).toBe(t.HARNESS_STAGE_PREFIX)
    expect(sc.TASKS_TOOL).toBe(t.TASKS_TOOL)
  })
})
