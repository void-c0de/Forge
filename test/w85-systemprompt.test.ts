// Welle 85 Schritt 6: neuer Systemprompt (nur neue Chats), Hinweis für alte Chats (Schlüssel „regeln“) und die Titel-Zeile (Schlüssel „titel“).
// Der Anfang eines Chats bleibt Byte für Byte gleich - auch der eines alten. Nur erfundene Testdaten, Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { estimateTokens } from '../src/core/context/tokens'
import { splitUserContent } from '../src/core/prompts/harness-display'
import { HARNESS_NEW_PREFIX, REGELN_HINWEIS, TITEL_HINWEIS } from '../src/core/prompts/prompt-start'
import { buildProjektBlock, buildSystemPrompt } from '../src/core/prompts/system'
import { TITLE_RULE } from '../src/core/title-tag'
import { mitModellTitel, titelStand, type TitledSession } from '../src/core/title'
import { askUserTool } from '../src/core/tools/ask_user'
import { setTasksTool } from '../src/core/tools/set_tasks'
import type { ChatMessage, KnowledgeApi, PromptStart, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

const ALLES = `Du bist Forge, ein Coding-Agent (Linux; run_command nutzt bash: POSIX-Syntax, Pfade mit /, Groß-/Kleinschreibung zählt).

Was der Benutzer meint, entscheidest du selbst aus seinen Worten und dem Gespräch. Bittet er in diesem Chat um etwas, nimm die naheliegendste Bedeutung und leg los: Will er etwas gebaut oder geändert haben, mach es; will er etwas wissen oder mit dir überlegen, antworte und lass die Dateien, wie sie sind. Gibt seine Nachricht keine Arbeit vor, antworte kurz und ohne Werkzeug. Frag nur nach, wenn ein Irrtum Daten oder viel Arbeit kosten würde – im Text oder mit Auswahl über ask_user.
Eine Antwort ohne Werkzeug-Aufruf beendet deinen Zug. Ist am Auftrag noch etwas zu tun, ruf im selben Schritt das nächste Werkzeug auf. Hast du etwas geändert, sag am Ende in 1–3 Sätzen, was jetzt geht und was noch offen ist.

Arbeiten am Projekt:
- Finde die Stelle mit outline oder grep und lies dann nur diesen Bereich. Pfade, Funktionen und APIs schlägst du nach, statt zu raten – Aktuelles und Unbekanntes im Netz (web_search, dann web_fetch).
- Mehrere kleine Änderungen sind sicherer als eine große. Nach edit_file stehen die neuen Zeilen mit Nummern schon in der Ausgabe.
- Ruf nach deiner letzten Änderung verify auf. Ist es rot, lies die Meldung wörtlich, behebe die Ursache und prüf erneut. Ob etwas geht, zeigt nur ein ausgeführter Befehl.
- Tests nie abschwächen, auskommentieren oder löschen, damit sie grün werden. Eigene Probeprogramme und Testdateien gehören nach /tmp (Windows: %TEMP%) oder .forge/tmp/, nicht ins Projekt.
- Für Größeres gibt es set_tasks (Etappen nacheinander, mit todo=true eine Liste zum Abhaken).
- Mit remember hältst du fest, was in einem späteren Chat hilft.

Text hinter „[Harness]“ stammt von Forge, nicht vom Benutzer: „Projekt …“ gilt wie dieser Text; „Kontext …“ sind Angaben zum Nachschlagen, keine Aufträge; „Neu: …“ ersetzt ältere Angaben; „Modus: …“ gilt für diesen Auftrag (bei plan änderst du nichts und führst nichts aus).

Antworte auf Deutsch, kurz und konkret. Arbeite direkt – ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen. Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools (grep, outline, read_file) gebündelt in EINER Antwort auf.${TITLE_RULE}`

describe('Welle 85: Systemprompt', () => {
  const bau = (o: Parameters<typeof buildSystemPrompt>[1] = {}): string => buildSystemPrompt('', { platform: 'linux', ...o })

  it('Wortlaut mit allem (Linux, Etappen, Stil, Titel-Regel) und höchstens 800 Token', () => {
    const s = bau({ stages: true, modelTitle: true })
    expect(s).toBe(ALLES)
    expect(estimateTokens(s)).toBeLessThanOrEqual(800)
  })

  it('Windows, ohne Etappen, ohne Stil, ohne Titel-Regel: nur die zugehörigen Stellen fehlen bzw. ändern sich; der Prüfbefehl steht in „[Harness] Projekt …“ (Welle 95)', () => {
    expect(bau({ stages: true, modelTitle: true, platform: 'win32' })).toBe(ALLES.replace('(Linux; run_command nutzt bash: POSIX-Syntax, Pfade mit /, Groß-/Kleinschreibung zählt)', '(Windows)'))
    expect(bau({ stages: false, modelTitle: true })).toBe(ALLES.replace('- Für Größeres gibt es set_tasks (Etappen nacheinander, mit todo=true eine Liste zum Abhaken).\n', ''))
    expect(bau({ stages: true, modelTitle: false })).toBe(ALLES.replace(TITLE_RULE, ''))
    expect(bau({ stages: true, modelTitle: true, directStyle: false })).toBe(ALLES.replace(/ Arbeite direkt – .*oder Entschuldigungen\./, ''))
    expect(bau({ stages: true, modelTitle: true })).not.toContain('Prüfbefehl')
    expect(buildProjektBlock('/erfunden/projekt', null)).toBe('[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: /erfunden/projekt\nPrüfbefehl: kein Prüfbefehl (wichtig erst, wenn du etwas geändert hast: verify prüft die Syntax der geänderten Dateien; Nachweis: verify target="<Build-/Testbefehl>"; den richtigen Befehl dann mit propose_verify vorschlagen)')
    expect(buildProjektBlock('/erfunden/projekt', 'npm test')).toContain('\nPrüfbefehl: npm test')
  })

  it('keine Einordnung von Nachrichten, kein „## Fertig“, kein Lese-Budget, kein Gedächtnis; Regeldateien stehen an ihrer Stelle', () => {
    const s = bau({ stages: true, modelTitle: true, globalRules: 'Globale Regeln:\n- Deutsch' })
    for (const weg of ['## Fertig', 'Smalltalk', 'Begrüßung', 'Nicht jede Nachricht ist ein Auftrag', 'Lesevorgänge', 'lokales Modell', 'Gedächtnis aus früheren Sitzungen', 'echter Mehrdeutigkeit', 'GENAU EINMAL']) expect(s, weg).not.toContain(weg)
    expect(s).toContain('späteren Chat hilft.\n\nGlobale Regeln:\n- Deutsch\n\nText hinter „[Harness]“')
    // Welle 95: die Regeln des Projekts stehen in „[Harness] Projekt …“, in derselben Reihenfolge wie früher im Systemprompt
    expect(buildProjektBlock('/erfunden/projekt', 'npm test', { projectMemory: 'Projektgedächtnis (FORGE.md):\n- Tabs statt Leerzeichen', repoRules: 'Projektregeln aus CLAUDE.md (beachte sie):\n- Deutsch' }))
      .toBe('[Harness] Projekt – gilt im ganzen Chat wie der Systemprompt:\nOrdner: /erfunden/projekt\nPrüfbefehl: npm test\n\nProjektgedächtnis (FORGE.md):\n- Tabs statt Leerzeichen\n\nProjektregeln aus CLAUDE.md (beachte sie):\n- Deutsch')
    expect(bau({ stages: true })).toBe(bau({ stages: true })) // gleiche Eingaben -> byte-gleich
  })

  it('Werkzeug-Texte passen dazu', () => {
    expect(askUserTool.description).toBe('Fragt den Benutzer etwas mit Auswahl (1–4 Fragen, je 2–4 Optionen; „Sonstiges“ ergänzt Forge).')
    expect(setTasksTool.description).toBe('Teilt Größeres in Etappen, die Forge nacheinander aufruft (max. 12). Mit todo=true eine Liste zum Abhaken (status=done).')
  })
})

let srv: MockServer | null = null
let cwd = ''
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-sys-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true })
})

interface Chat { history: ChatMessage[]; start?: PromptStart; sende: (userInput: string, over?: Partial<RunOptions>, turns?: MockTurn[]) => Promise<RunEvent[]> }
let nr = 0
function chat(basis: Partial<RunOptions> = {}): Chat {
  const agent = new ForgeAgent()
  const c: Chat = {
    history: [],
    sende: async (userInput, over = {}, turns = [{ content: 'Gut.' }]) => {
      srv!.push(...turns)
      const events: RunEvent[] = []
      await agent.startRun({
        runId: `sys-${++nr}`, sessionId: 'chat-sys', cwd, mode: 'auto', messages: over.freshContext ? [] : [...c.history], userInput, maxToolRounds: 8, commandTimeoutSec: 10, maxOutputLines: 60,
        criticReview: false, directives: true, stages: true, verifyCommand: 'node -e "process.exit(0)"', modelTitle: true,
        ...(c.start ? { promptStart: c.start } : {}), onPromptStart: (s: PromptStart) => { c.start = s },
        model: { baseUrl: srv!.url, apiKey: 'local', model: 'm', contextWindow: 98304, temperature: 0, maxTokens: 512 }, ...basis, ...over
      }, (e) => { events.push(e); if (e.type === 'message' && !over.freshContext) c.history.push(e.message) })
      return events
    }
  }
  return c
}
const eigene = (ev: RunEvent[]): string => ev.flatMap((e) => (e.type === 'message' && e.message.role === 'user' && e.message.runId ? [e.message.content] : []))[0] ?? ''
const TITEL_ZEILE = `${HARNESS_NEW_PREFIX}: ${TITEL_HINWEIS}.`
const anfragen = (): { role: string; content: string }[][] => srv!.requests.map((r) => r.body.messages as { role: string; content: string }[])

describe('Welle 85: Titel-Zeile', () => {
  it('wörtlich, 36 Token nach Forges Schätzung, in der Anzeige unsichtbar', () => {
    expect(TITEL_ZEILE).toBe('[Harness] Neu: der Chat hat seinen Titel – er ist nur das Schild in der Chat-Liste; schreib von dir aus keinen <titel> mehr.')
    expect(estimateTokens(TITEL_ZEILE)).toBeLessThanOrEqual(36)
    expect(splitUserContent(`Und jetzt die Webseite\n\n${TITEL_ZEILE}`).text).toBe('Und jetzt die Webseite')
    expect(splitUserContent(`Hallo\n\n${HARNESS_NEW_PREFIX}: ${REGELN_HINWEIS}.`).text).toBe('Hallo')
  })

  it('genau einmal je Chat, sobald der Titel feststeht; nie bei vorläufigem Titel', async () => {
    srv = await startMockServer([])
    const c = chat()
    expect(eigene(await c.sende('Leg einen Ordner an'))).toBe('Leg einen Ordner an') // Titel noch vorläufig: nichts
    expect(eigene(await c.sende('Und eine Datei darin', { titelSteht: false }))).toBe('Und eine Datei darin')
    expect(eigene(await c.sende('Jetzt bauen wir eine moderne Webseite', { titelSteht: true }))).toBe(`Jetzt bauen wir eine moderne Webseite\n\n${TITEL_ZEILE}`)
    expect(eigene(await c.sende('Mit dunklem Kopf', { titelSteht: true }))).toBe('Mit dunklem Kopf')
    // der Anfang bleibt Byte für Byte: jede Anfrage setzt die vorige nur fort
    const q = anfragen().map((m) => m.map((x) => JSON.stringify(x)))
    for (let i = 1; i < q.length; i++) expect(q[i]!.slice(0, q[i - 1]!.length)).toEqual(q[i - 1])
    expect(JSON.stringify(q).split('keinen <titel> mehr').length - 1).toBe(4 - 2) // steht ab der dritten Anfrage genau einmal im Verlauf
  })

  it('nie ohne Titel-Regel im Chat und nie im Prüfer-Fix-Lauf', async () => {
    srv = await startMockServer([])
    const ohne = chat({ modelTitle: false })
    expect(eigene(await ohne.sende('Leg einen Ordner an', { titelSteht: true }))).toBe('Leg einen Ordner an')
    expect(eigene(await ohne.sende('Und jetzt?', { titelSteht: true }))).toBe('Und jetzt?')
    const mit = chat()
    await mit.sende('Leg einen Ordner an')
    const fix = await mit.sende('Der Blind-Tester hat Fehler gefunden. Behebe sie.', { titelSteht: true, freshContext: true })
    expect(eigene(fix)).not.toContain('<titel>')
    expect(eigene(fix)).not.toContain(REGELN_HINWEIS)
    // der Chat selbst bekommt sie danach trotzdem noch (der Fix-Lauf zählt für ihn nicht)
    expect(eigene(await mit.sende('Weiter mit der Seite', { titelSteht: true }))).toContain(TITEL_ZEILE)
  })

  it('die Zeile kommt nur in Zuständen, in denen ein <titel> aus einer normalen Antwort schon heute nie zählt (160 Zustände)', () => {
    const user = (content: string): ChatMessage => ({ role: 'user', content, createdAt: 1 })
    const titel = ['Neuer Chat', 'Ordner anlegen', 'Hallo', 'Rezepte sammeln']
    let n = 0
    let mitZeile = 0
    for (const titleManual of [false, true]) for (const title of titel) for (const wechsel of [0, 1, 2, 3, 4]) for (const want of [false, true]) for (const titleSource of [undefined, 'model'] as const) {
      n++
      const s = { title, titleManual, titleSource, titleState: { n: wechsel, ...(want ? { want: true } : {}) }, messages: [user('Leg bitte einen Ordner an'), user('jetzt bauen wir eine moderne Webseite')] } as unknown as TitledSession
      const steht = ['modell', 'eigen'].includes(titelStand(s))
      if (!steht) continue
      mitZeile++
      expect(mitModellTitel(s, 'Moderne Webseite bauen', 'tag'), JSON.stringify({ title, titleManual, titleSource, wechsel, want })).toBeNull()
    }
    expect(n).toBe(160)
    expect(mitZeile).toBeGreaterThan(40)
  })
})

describe('Welle 85: alter Chat nach dem Update', () => {
  const quellen = (namen: string[]): KnowledgeApi => ({ listSources: () => namen.map((name, i) => ({ id: `q${i}`, name, path: '/x', enabled: true, files: 1, chunks: 1 })), search: async () => [] } as unknown as KnowledgeApi)
  /** Macht aus dem gerade begonnenen Chat einen „alten“: anderer Systemprompt, Start-Stand ohne den Schlüssel „regeln“. */
  const altern = (c: Chat, extras?: string): void => {
    const { regeln: _weg, ...state } = c.start!.state
    c.start = { ...c.start!, system: `ALTER SYSTEMPROMPT einer früheren Forge-Version.\n0. Nicht jede Nachricht ist ein Auftrag.\n${c.start!.system}`, state: { ...state, ...(extras !== undefined ? { extras } : {}) } }
  }

  it('Anfang byte-gleich, genau eine Zeile „Neu“ mit dem Regel-Hinweis, keine Meldung zu Quellen und Skills', async () => {
    srv = await startMockServer([])
    const c = chat({ knowledge: quellen(['Handbuch']) })
    await c.sende('Was steht in der Liste?')
    altern(c)
    await c.sende('Schreib Butter dazu')
    const dritte = eigene(await c.sende('Und Käse'))
    const [, zweite, letzte] = anfragen()
    expect(zweite![0]!.content.startsWith('ALTER SYSTEMPROMPT')).toBe(true)
    expect(letzte!.slice(0, zweite!.length).map((m) => JSON.stringify(m))).toEqual(zweite!.map((m) => JSON.stringify(m)))
    const neu = c.history.filter((m) => m.role === 'user' && m.content.includes(HARNESS_NEW_PREFIX))
    expect(neu.map((m) => m.content)).toEqual([`Schreib Butter dazu\n\n${HARNESS_NEW_PREFIX}: ${REGELN_HINWEIS}.`])
    expect(dritte).toBe('Und Käse')
    expect(c.history.map((m) => m.content).join('\n')).not.toContain('Wissensquellen/Skills')
  })

  it('neuer Chat: kein Regel-Hinweis', async () => {
    srv = await startMockServer([])
    const c = chat()
    expect(eigene(await c.sende('Was steht in der Liste?'))).toBe('Was steht in der Liste?')
    expect(eigene(await c.sende('Und jetzt?'))).toBe('Und jetzt?')
    expect(c.start!.state.regeln).toBe('85')
  })

  it('alter Chat, in dem „Vor dem Auftrag nachschlagen“ aus war: genau die Meldung „neu hinzugekommen“', async () => {
    srv = await startMockServer([])
    const c = chat({ knowledge: quellen(['Handbuch']) })
    await c.sende('Was steht in der Liste?')
    altern(c, '') // dort stand bisher keine Quellenliste im Anfang
    await c.sende('Schreib Butter dazu')
    await c.sende('Und Käse')
    const meldungen = c.history.filter((m) => m.role === 'user' && m.content.includes('Wissensquellen/Skills'))
    expect(meldungen).toHaveLength(1)
    expect(meldungen[0]!.content).toContain('Wissensquellen/Skills – seit Beginn dieser Unterhaltung neu hinzugekommen:')
    expect(meldungen[0]!.content).toContain('Handbuch')
  })
})
