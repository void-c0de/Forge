// Welle 8 (Agent UI-C): reine Funktionen der Etappen-Karte, des Live-Schritts und des Schleifen-Waechters. Ohne DOM.
import { describe, it, expect } from 'vitest'
import { loopNoteText, liveStepCall } from './components/TaskList'

describe('Welle 8 UI', () => {
  it('loopNoteText', () => {
    expect(loopNoteText('reread', 'src/a.ts')).toBe('Schleifen-Wächter: erneutes Lesen abgefangen – src/a.ts')
    expect(loopNoteText('read_budget', '')).toContain('Lese-Budget')
  })
  it('liveStepCall legt den Wert ins passende Feld', () => {
    expect(liveStepCall({ name: 'write_file', path: 'main.cpp' }).arguments).toEqual({ path: 'main.cpp' })
    expect(liveStepCall({ name: 'run_command', path: 'npm test' }).arguments).toEqual({ command: 'npm test' })
    expect(liveStepCall({ name: 'grep', path: 'foo' }).arguments).toEqual({ pattern: 'foo' })
    expect(liveStepCall({ name: 'write_file' }).arguments).toEqual({})
  })
})
