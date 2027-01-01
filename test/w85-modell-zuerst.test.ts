// Welle 85 „Das Modell versteht, Forge führt aus“ – Messlatte. Zehn erfundene Alltagsnachrichten in EINEM Chat gegen den Mock-Server, mit
// gefülltem (erfundenem) Gedächtnis. Gezählt wird, was Forge von sich aus tut: Harness-Text je Nachricht (Token, Zeichen/3,5),
// Modellanfragen je Nachricht und abgelehnte Werkzeug-Aufrufe. Die Grenzen unten sind die jeweils gemessenen Werte – schlechter darf es
// nicht mehr werden. Ziel am Ende der Welle (Schritt 6): eine Anfrage je Nachricht ohne Werkzeug, Beilage ab der zweiten Nachricht 0,
// in Summe unter 700 Token.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent } from '../src/core/agent'
import { estimateTokens } from '../src/core/context/tokens'
import { MemoryStore } from '../src/core/memory/store'
import type { ChatMessage, RunEvent, RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let cwd = ''
let daten = ''
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'forge-w85-'))
  daten = mkdtempSync(join(tmpdir(), 'forge-w85-daten-'))
  writeFileSync(join(cwd, 'liste.txt'), 'Brot\nMilch\n')
})
afterEach(async () => {
  await srv?.close()
  srv = null
  rmSync(cwd, { recursive: true, force: true })
  rmSync(daten, { recursive: true, force: true })
})

const text = (c: MockTurn['content']): MockTurn => ({ content: c, usage: { prompt_tokens: 0, completion_tokens: 5 } })
const lies: MockTurn = { toolCalls: [{ name: 'read_file', arguments: { path: 'liste.txt' } }], usage: { prompt_tokens: 0, completion_tokens: 5 } }

/** Die Nachrichten des Benutzers und was das (erfundene) Modell darauf tut. */
export const ALLTAG: [string, MockTurn[]][] = [
  ['Mein Fahrrad quietscht, wie stelle ich vorne die Bremse ein?', [text('Löse die Schraube am Bremssattel, drücke den Hebel und ziehe sie wieder an.')]],
  ['Ich will mir lieber ein neues Fahrrad kaufen, was taugt unter 800 Euro?', [text('Ein Trekkingrad mit Nabenschaltung ist in dem Bereich eine gute Wahl.')]],
  ['Das passt safe so, schau nur kurz in die Liste', [lies, text('In der Liste stehen Brot und Milch.')]],
  ['Kannst du mir einen Kalender bauen, oder findest du einen, mit dem du dich verbinden könntest?', [text('Ich schaue kurz, ob es etwas Fertiges gibt, sonst baue ich ihn.')]],
  ['hallo, na wie gehts', [text('Gut, danke! Was steht an?')]],
  ['cool, und jetzt?', [lies, text('Als Nächstes könnten wir die Liste sortieren.')]],
  ['Passt, danke', [text('Gern geschehen.')]],
  ['Lieber hell oder dunkel?', [text('Hell passt besser zur Liste.')]],
  ['Erzähl mir einen Witz über Listen', [text('Treffen sich zwei Listen. Sagt die eine: Ich bin heute so leer.')]],
  ['Was steht in der Liste?', [lies, text('Brot und Milch.')]]
]

function gedaechtnis(): MemoryStore {
  const m = new MemoryStore(() => join(daten, 'memory'))
  m.remember({ title: 'Fahrrad reparieren: Bremsbeläge vorne tauschen', body: 'Beläge vorne waren abgefahren; Inbus 5 mm, danach Bremse neu einstellen.', project: null })
  m.remember({ title: 'Liste immer alphabetisch sortieren', body: 'Der Benutzer möchte die Einkaufsliste sortiert haben.', tags: ['regel'], project: null })
  m.remember({ title: 'Kalender-Export braucht UTC', body: 'Termine vor dem Export nach UTC umrechnen, sonst verschiebt sich die Uhrzeit.', project: cwd })
  for (let i = 0; i < 12; i++) m.remember({ title: `Erfundene Notiz ${i} zum Garten`, body: `Beet ${i} wird im Frühjahr neu bepflanzt.`, project: null })
  return m
}

export interface Zeile { anfragen: number; harness: number; abgelehnt: number; gesendet: string }

/** Die zehn Nachrichten nacheinander im selben Chat. */
export async function alltagsLauf(over: Partial<RunOptions> = {}): Promise<Zeile[]> {
  srv = await startMockServer([])
  const agent = new ForgeAgent()
  const memory = gedaechtnis()
  const history: ChatMessage[] = []
  const zeilen: Zeile[] = []
  let n = 0
  for (const [userInput, turns] of ALLTAG) {
    for (const t of turns) srv.push(t)
    const vorher = srv.requests.length
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: `w85-${++n}`, sessionId: 'alltag', cwd, mode: 'auto', messages: [...history], userInput, maxToolRounds: 20, commandTimeoutSec: 20, maxOutputLines: 200,
      memory, directives: true, effortHints: true, reproFirst: true, repoMap: true, knownFixes: true, autoLearn: true, autoLearnStrict: true,
      reflectionLearn: true, criticReview: false, modelTitle: false, ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 60000, temperature: 0, maxTokens: 512 }
    }
    await agent.startRun(opts, (e) => { events.push(e); if (e.type === 'message') history.push(e.message) })
    const vomBenutzer = events.flatMap((e) => (e.type === 'message' && e.message.role === 'user' ? [String(e.message.content)] : []))
    const beilage = vomBenutzer.join('\n').replace(userInput, '')
    zeilen.push({
      anfragen: srv.requests.length - vorher,
      harness: beilage.trim() ? estimateTokens(beilage) : 0,
      abgelehnt: events.filter((e) => e.type === 'tool_result' && !e.ok).length,
      gesendet: vomBenutzer[0] ?? ''
    })
  }
  return zeilen
}

describe('Welle 85 Messlatte: zehn Alltagsnachrichten', () => {
  it('Harness-Text, Modellanfragen und abgelehnte Werkzeuge werden nicht mehr', async () => {
    const z = await alltagsLauf()
    const summe = (k: 'anfragen' | 'harness' | 'abgelehnt'): number => z.reduce((a, x) => a + x[k], 0)
    const bild = { anfragen: summe('anfragen'), harness: summe('harness'), abgelehnt: summe('abgelehnt') }
    expect(bild.anfragen).toBeLessThanOrEqual(GRENZE.anfragen)
    expect(bild.harness).toBeLessThanOrEqual(GRENZE.harness)
    expect(bild.abgelehnt).toBeLessThanOrEqual(GRENZE.abgelehnt)
    // Jede Nachricht des Benutzers kommt beim Modell an (Zusätze von Forge stehen höchstens dahinter)
    z.forEach((x, i) => expect(x.gesendet).toContain(ALLTAG[i]![0]))
  })
})

// Stand VOR dem Umbau (Welle 84, gemessen mit diesem Drehbuch): 22 Anfragen (13 wären nötig), 831 Token Harness-Text, 1 abgelehntes Werkzeug.
// Je Nachricht (Anfragen/Token/abgelehnt): 1/126/0 1/41/0 5/182/0 4/76/0 1/61/0 2/61/1 4/84/0 1/0/0 1/40/0 2/160/0
// Nach Schritt 2 (Überblick statt Wortauswahl, keine Autosuche, kein Scout, kein Recherche-Rezept): 22 Anfragen, 750 Token, 1 abgelehnt.
// Je Nachricht: 1/201/0 1/41/0 5/104/0 4/76/0 1/61/0 2/61/1 4/84/0 1/0/0 1/40/0 2/82/0 - die erste trägt jetzt einmal den Überblick,
// der Rest sind noch die Wort-Regeln und Anstöße (Schritte 4 und 5).
// Nach Schritt 6 (keine Wort-Regeln, Ende ohne Wortlisten, neuer Systemprompt): 19 Anfragen, 254 Token, 0 abgelehnt.
// Je Nachricht: 1/162/0 1/0/0 2/0/0 4/46/0 1/0/0 5/46/0 1/0/0 1/0/0 1/0/0 2/0/0 - die erste trägt einmal den Überblick, ab der zweiten legt Forge
// nichts mehr bei. Übrig sind 6 Anfragen und 92 Token aus dem einen Baustein, der vorerst bleibt, bis er am echten Modell gemessen ist: der
// Anstoß, wenn die Antwort des Modells Arbeit nur ankündigt („Ich schaue kurz …“, „Als Nächstes …“). Ohne ihn wären es die nötigen 13.
// Welle 95: 278 Token - der Kopf des Überblicks (einmal, an der ersten Nachricht) sagt jetzt, dass das Gedächtnis keinen Auftrag gibt (+24).
// Welle 95 B: 352 Token - Ordner und Prüfbefehl (74 Token, hier der lange Satz „kein Prüfbefehl …“) stehen einmal vor der ersten Nachricht statt im
// Systemprompt; in der Summe der Anfrage ist das nicht mehr Text, nur ein anderer Platz. Ab der zweiten Nachricht legt Forge weiter nichts bei.
const GRENZE = { anfragen: 19, harness: 352, abgelehnt: 0 }
