// Welle 19 Punkte 4-5: Vertrauensbericht-Karte und Knopf "Unabhängig prüfen" (PC) sowie die gleiche Anzeige-Logik der App.
// DOM-Test ohne Browser (React-Server-Rendering). Nur erfundene Testdaten.
import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import PrueferCard, { TrustReportView } from '../src/renderer/src/components/PrueferCard'
import { setStateForTests } from '../src/renderer/src/state/store'
import { trustFacts, statusText } from '../src/renderer/src/lib/trust'
import * as appTrust from '../mobile/src/lib/trust'
import type { TrustReport } from '../src/core/types'

const report: TrustReport = {
  task: 'Wortzähler', at: 1, level: 'teilweise', levelText: 'teilweise belegt', summary: '1 von 2 unabhängigen Testdatei(en) sind grün, 1 rot.',
  tests: 2, green: 1, red: 1, cases: 4, edgeCases: ['leer', '0'], found: 1, fixed: 0, rounds: 2,
  verdicts: [{ file: '.forge/pruefer/a.pruefer.mjs', verdict: 'code_falsch', reason: 'leer muss 0 liefern', round: 1 }],
  discarded: [{ file: '.forge/pruefer/b.pruefer.mjs', reason: 'Schiedsrichter: falscher Import' }],
  notChecked: [{ what: 'C-Tests kompilieren', why: 'konnte nicht ausgeführt werden, weil gcc fehlt. Installieren: sudo apt install gcc' }],
  checklist: ['Fenster lässt sich verkleinern'],
  files: [{ file: '.forge/pruefer/a.pruefer.mjs', status: 'rot', reason: 'Exit-Code 1' }]
}

describe('Welle 19: Vertrauensbericht-Karte', () => {
  it('Einstufung, Kennzahlen, Checkliste, nicht geprueft, verworfen', () => {
    const html = renderToStaticMarkup(<TrustReportView report={report} />)
    expect(html).toContain('Vertrauensbericht: <b>teilweise belegt</b>')
    expect(html).toContain('2 unabhängige Testdatei(en): 1 grün, 1 rot')
    expect(html).toContain('Sonderfälle: leer, 0')
    expect(html).toContain('1 Fehler gefunden, 0 behoben (2 Runden)')
    expect(html).toContain('Fenster lässt sich verkleinern')
    expect(html).toContain('sudo apt install gcc')
    expect(html).toContain('falscher Import')
    expect(html).toContain('trust-teilweise')
  })

  it('Karte zeigt Fortschritt, Frage und Bericht je Chat; Laufendes als Zeile „Prüft unabhängig“', () => {
    setStateForTests({ pruefer: { s1: { sessionId: 's1', trigger: 'knopf', phase: 'frage', progress: 'Frage zu a', round: 1, startedAt: 1, updatedAt: 1, question: { id: '1:a', file: '.forge/pruefer/a.pruefer.mjs', question: 'Soll leer 0 liefern?', reason: 'offen', excerpt: 'test(...)' } } } })
    const q = renderToStaticMarkup(<PrueferCard sessionId="s1" />)
    expect(q).toContain('Soll leer 0 liefern?')
    expect(q).toContain('Test hat recht – Code anpassen')
    expect(q).toContain('Test ist falsch')
    expect(q).toContain('Runde 1/3')
    expect(renderToStaticMarkup(<PrueferCard sessionId="s2" />)).toBe('')
    setStateForTests({ pruefer: {} }) // Knopf „Unabhängig prüfen“: im „⋯“ der Endzeile (test/w74-schritte.test.tsx)
  })

  it('App nutzt dieselbe Anzeige-Logik und dieselben Kanaele', () => {
    expect(appTrust.trustFacts(report)).toEqual(trustFacts(report))
    expect(appTrust.statusText('nicht_ausgefuehrt')).toBe(statusText('nicht_ausgefuehrt'))
    // Bedienung in der App (starten, Frage beantworten, Bericht): mobile/test/w74-handy-bedienung.test.tsx
    const types = readFileSync(join(process.cwd(), 'mobile', 'src', 'lib', 'types.ts'), 'utf8')
    for (const ch of ['pruefer:start', 'pruefer:state', 'pruefer:answer', 'pruefer:stop', 'pruefer:changed']) expect(types).toContain(`'${ch}'`)
  })
})
