// @vitest-environment happy-dom
// Welle 52: Pruefer-Hinweis ("Unterbrochen ...") weg-x-bar und nach neuem Lauf automatisch weg (ausschliesslich erfundene Testdaten)
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import PrueferCard, { isPrueferNotice, isStalePrueferNotice } from '../src/renderer/src/components/PrueferCard'
import { setStateForTests } from '../src/renderer/src/state/store'
import { PrueferManager } from '../src/main/pruefer-flow'
import type { PrueferState, TrustReport } from '../src/core/types'

let host: HTMLDivElement | null = null
let root: Root | null = null
const tmpDirs: string[] = []

afterEach(() => {
  if (root) { act(() => { root!.unmount() }); root = null }
  if (host) { host.remove(); host = null }
  localStorage.clear()
  setStateForTests({ pruefer: {} })
  while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true })
})

describe('Welle 52 – Prüfer-Hinweis schließbar & nicht mehr klebend', () => {
  it('PrueferCard zeigt bei phase=fehler aufgeklappt „Ausblenden“ und schliesst den Hinweis dauerhaft', () => {
    const st: PrueferState = {
      sessionId: 'sess-w52',
      trigger: 'automatisch',
      phase: 'fehler',
      progress: 'Unterbrochen (Forge wurde beendet oder die Prüfung abgebrochen).',
      round: 1,
      startedAt: 1000,
      updatedAt: 2000,
      runId: 'run-old'
    }
    setStateForTests({ pruefer: { 'sess-w52': st } })

    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => { root!.render(React.createElement(PrueferCard, { sessionId: 'sess-w52' })) })

    expect(host.textContent).toContain('Unterbrochen')
    act(() => { host!.querySelector<HTMLButtonElement>('.schritt')!.click() })
    const closeBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ausblenden')
    expect(closeBtn).toBeTruthy()

    act(() => { closeBtn!.click() })
    expect(host.textContent).toBe('')
    expect(host.querySelector('.schritt')).toBeNull()
  })

  it('isStalePrueferNotice blendet alte Fehler-Hinweise bei neuem Lauf aus, aktive/Berichte bleiben sichtbar', () => {
    const errSt: PrueferState = {
      sessionId: 's1', trigger: 'automatisch', phase: 'fehler',
      progress: 'Unterbrochen', round: 0, startedAt: 1000, updatedAt: 1500, runId: 'r1'
    }
    expect(isPrueferNotice(errSt)).toBe(true)
    expect(isStalePrueferNotice(errSt, { busy: false, lastRunId: 'r1', lastRunStartedAt: 1000 })).toBe(false)
    expect(isStalePrueferNotice(errSt, { busy: true })).toBe(true)
    expect(isStalePrueferNotice(errSt, { busy: false, lastRunId: 'r2', lastRunStartedAt: 2000 })).toBe(true)
    expect(isStalePrueferNotice(errSt, { busy: false, lastRunStartedAt: 2500 })).toBe(true)

    const runningSt: PrueferState = { ...errSt, phase: 'laeuft' }
    expect(isPrueferNotice(runningSt)).toBe(false)
    expect(isStalePrueferNotice(runningSt, { busy: true })).toBe(false)
  })

  it('PrueferManager.onRunEnd raeumt veralteten Unterbrochen-Stand nach einem neuen Lauf von der Platte auf', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forge-w52-'))
    tmpDirs.push(dir)
    const stateDir = join(dir, 'pruefer')

    const mgr = new PrueferManager({
      stateDir: () => stateDir,
      broadcast: () => {},
      getSession: () => ({ cwd: dir, messages: [], mode: 'auto' }),
      runFlow: async () => ({} as TrustReport),
      startFix: () => ({ runId: 'fix-1' }),
      waitRun: async () => ({ status: 'success' }),
      autoEnabled: () => false
    })

    // Simuliere gespeicherten "laeuft"-Rest von vor einem Neustart -> state() macht daraus phase='fehler'
    ;(mgr as unknown as { set: (s: PrueferState) => void }).set({
      sessionId: 's-old', trigger: 'automatisch', phase: 'laeuft',
      progress: 'Läuft …', round: 1, startedAt: 100, updatedAt: 200, runId: 'run-1'
    })
    expect(mgr.state('s-old')?.phase).toBe('fehler')
    expect(existsSync(join(stateDir, 's-old.json'))).toBe(true)

    // Ein neuer normaler Lauf endet -> alter Unterbrochen-Stand wird entfernt
    mgr.onRunEnd({
      runId: 'run-2', sessionId: 's-old', mode: 'auto',
      userInput: 'Kurze Frage', status: 'success', verifyGreen: true,
      files: 0, changedFiles: [], stages: 0
    })
    expect(mgr.state('s-old')).toBeNull()
    expect(existsSync(join(stateDir, 's-old.json'))).toBe(false)
  })
})
