// Relevanz der Auto-Suche (Wissensquellen) und Auswahl des Gedaechtnisses je Auftrag.
// Nur ERFUNDENE Testdaten (Regel 5a): eine ausgedachte Quelle "wetter-sdk" und ausgedachte Gedaechtnis-Punkte.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalKnowledgeProvider } from '@core/knowledge/local'
import { AUTO_MIN_RELEVANCE, codeIdentifiers, isRelevantAutoHit, knowledgePromptParts, queryTerms, KNOWLEDGE_PROMPT_RULE } from '@core/knowledge/index'
import { selectForTask } from '@core/memory/store'
import type { KnowledgeApi, KnowledgeHit, KnowledgeSource, KnowledgeSourceStatus, MemoryPoint } from '@core/types'

let dir = ''
let src = ''
let idx = ''

const KENNZAHLEN_H = `// Erfundene Kennzahlen einer ausgedachten Wetterstation
// wetter sdk, engine fuer Testwerte
namespace kennzahlen {
  constexpr int MESSWERT_TEMPERATUR = 0x10;
  constexpr int MESSWERT_FEUCHTE = 0x14;
  constexpr int stationAdresse = 0x1000;
  constexpr int sensorListe = 0x2000;
  constexpr int funkKanal = 0x3000;
}
`
const FELDER_MD = `# Messfelder

MESSWERT_TEMPERATUR ist die Kennzahl der Temperatur (Zehntelgrad, -1 bei Schaden), MESSWERT_FEUCHTE die der Luftfeuchte.
Die Funktion leseSensor fragt die Station: Kennzahl aus felder.md, Antwort als ganze Zahl.
`
const ANZEIGE_MD = `# Anzeigetafel

anzeigeTafelZeilen nennt die Zeilen der Anzeigetafel; jede Zeile hat Text und Schriftfarbe.
`
const BUILD_MD = `# Bauen

Das Projekt wird mit cl.exe und link.exe (MSVC) gebaut, Konfiguration Release.
`

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-relevanz-'))
  src = join(dir, 'wetter-sdk')
  idx = join(dir, 'index')
  await mkdir(src, { recursive: true })
  await writeFile(join(src, 'kennzahlen.h'), KENNZAHLEN_H)
  await writeFile(join(src, 'felder.md'), FELDER_MD)
  await writeFile(join(src, 'anzeige.md'), ANZEIGE_MD)
  await writeFile(join(src, 'bauen.md'), BUILD_MD)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const source = (): KnowledgeSource => ({ id: 'ws1', name: 'wetter-sdk', path: src, enabled: true, exts: [] })

async function api(over: Partial<KnowledgeApi> = {}): Promise<KnowledgeApi> {
  const p = new LocalKnowledgeProvider(idx)
  await p.index(source(), { chunkChars: 300, maxFileKb: 64, exts: [] })
  const st: KnowledgeSourceStatus = { id: 'ws1', name: 'wetter-sdk', path: src, enabled: true, provider: 'local', files: 4, chunks: 4, indexedAt: 1 }
  return { search: (q, limit) => p.search(q, [source()], limit ?? 6), listSources: () => [st], ...over }
}

const UNRELATED = [
  'Baue eine Mini-Spiel-Engine mit Lebenssystem',
  'Erstelle eine mini game engine with health system in C++',
  'Schreibe eine kleine Spiel-Engine: Spieler haben Lebenspunkte, Gegner machen Schaden',
  'Baue eine Spiel-Engine',
  'Mach mir ein Snake-Spiel in Python mit Highscore'
]
const RELATED = [
  'Welche Kennzahl hat MESSWERT_TEMPERATUR?',
  'Wie lese ich MESSWERT_TEMPERATUR von der Station mit leseSensor?',
  'anzeigeTafelZeilen Anzeigetafel Schriftfarbe setzen'
]

describe('Auto-Suche: Relevanz-Schwelle', () => {
  it('queryTerms ohne Fuellwoerter, Auftragsverben und Zahlen', () => {
    expect(queryTerms('Baue eine Mini-Spiel-Engine mit Lebenssystem')).toEqual(['mini', 'spiel', 'engine', 'lebenssystem'])
    expect(queryTerms('the 42 with and')).toEqual([])
  })

  it('fremde Auftraege (Spiel-Engine, Snake) bekommen KEINE Treffer aus der erfundenen Quelle wetter-sdk', async () => {
    const knowledge = await api()
    for (const q of UNRELATED) {
      const kp = await knowledgePromptParts({ userInput: q, cwd: dir, knowledge })
      expect(kp.hits, q).toBe('')
      // der statische Teil (Systemprompt) bleibt: Quellenliste + fester Satz
      expect(kp.statik).toContain(KNOWLEDGE_PROMPT_RULE)
      expect(kp.statik).toContain('Verfügbare Quellen: wetter-sdk')
    }
  })

  it('passende Fragen bekommen die richtigen Abschnitte', async () => {
    const knowledge = await api()
    const a = await knowledgePromptParts({ userInput: RELATED[0], cwd: dir, knowledge })
    expect(a.hits).toContain('MESSWERT_TEMPERATUR')
    const b = await knowledgePromptParts({ userInput: RELATED[1], cwd: dir, knowledge })
    expect(b.hits).toContain('leseSensor')
    const c = await knowledgePromptParts({ userInput: RELATED[2], cwd: dir, knowledge })
    expect(c.hits).toContain('anzeige.md')
  })

  it('Messung: Relevanz passender Fragen >= 0,5, fremder Auftraege < Schwelle (Abstand zur Schwelle)', async () => {
    const knowledge = await api()
    const best = async (q: string): Promise<number> => Math.max(0, ...(await knowledge.search(q, 10)).map((h) => h.relevance ?? 0))
    for (const q of RELATED) expect(await best(q), q).toBeGreaterThanOrEqual(0.5)
    for (const q of UNRELATED) expect(await best(q), q).toBeLessThan(AUTO_MIN_RELEVANCE)
  })

  it('locker (autoSearchStrict=false): ein gemeinsamer Begriff reicht; Fuellwoerter allein nie', async () => {
    const knowledge = await api({ autoSearchStrict: false })
    const kp = await knowledgePromptParts({ userInput: 'Baue eine Spiel-Engine', cwd: dir, knowledge })
    expect(kp.hits).toContain('engine')
    const none = await knowledgePromptParts({ userInput: 'the with and in', cwd: dir, knowledge })
    expect(none.hits).toBe('')
  })

  it('isRelevantAutoHit: Provider ohne relevance -> Anteil gemeinsamer Begriffe; Ein-Wort-Anfrage braucht 1 Treffer', () => {
    const hit = (text: string, relevance?: number): KnowledgeHit => ({ sourceId: 'x', sourceName: 'X', file: 'a.md', startLine: 1, endLine: 2, score: 1, text, relevance })
    expect(isRelevantAutoHit('vkCreateDevice', hit('VkResult vkCreateDevice(...)'))).toBe(true)
    expect(isRelevantAutoHit('Spiel engine Lebenssystem', hit('engine build kennzahlen'))).toBe(false)
    expect(isRelevantAutoHit('Spiel engine Lebenssystem', hit('Spiel engine mit Lebenssystem'))).toBe(true)
    // Provider-Relevanz hat Vorrang
    expect(isRelevantAutoHit('Spiel engine', hit('Spiel engine', 0.2))).toBe(false)
    expect(isRelevantAutoHit('', hit('x'))).toBe(false)
    // woertlich genannter Code-Bezeichner reicht, auch wenn viele deutsche Woerter fehlen
    expect(isRelevantAutoHit('Bitte vkCreateDevice aufrufen und das Device anlegen', hit('VkResult vkCreateDevice(VkDevice*)', 0.3))).toBe(true)
  })

  it('codeIdentifiers: nur echte Bezeichner, keine Markennamen oder Bindestrich-Woerter', () => {
    expect(codeIdentifiers('vkCreateDevice m_iWert LeseSensorBlock base64 JavaScript GitHub Mini-Spiel-Engine C++ x86')).toEqual(['vkcreatedevice', 'm_iwert', 'lesesensorblock', 'base64'])
  })

  it('der feste Satz ist optional formuliert und bleibt je Anfrage gleich (KV-Cache)', async () => {
    const knowledge = await api()
    const a = await knowledgePromptParts({ userInput: UNRELATED[0], cwd: dir, knowledge })
    const b = await knowledgePromptParts({ userInput: RELATED[0], cwd: dir, knowledge })
    expect(a.statik).toBe(b.statik)
    expect(KNOWLEDGE_PROMPT_RULE).toContain('optional')
    expect(KNOWLEDGE_PROMPT_RULE).toContain('erwähne sie nicht')
  })
})

describe('Gedaechtnis: selectForTask', () => {
  const pt = (id: string, title: string, body: string, tags: string[], project: string | null): MemoryPoint => ({ id, title, body, tags, links: [], project, createdAt: 1, updatedAt: 1, uses: 0 })
  const points = [
    pt('a1', 'Wetter-Projekt baut mit cl und link (MSVC)', 'Im Wetter-Projekt immer cl.exe /EHsc und link.exe nutzen.', ['c++', 'msvc', 'regel'], 'C:\\proj\\wetter-tool'),
    pt('a2', 'Kennzahlen aus wetter-sdk lesen', 'stationAdresse und MESSWERT_TEMPERATUR gehoeren zusammen.', ['c++', 'wetter'], 'C:\\proj\\wetter-tool'),
    pt('a3', 'initializer_list braucht #include', 'Bei std::initializer_list den Header <initializer_list> einbinden.', ['c++', 'g++', 'compiler'], null),
    pt('a4', 'Spiel-Engine: Lebenssystem als Komponente', 'Lebenspunkte als eigene Komponente mit Schaden und Heilung.', ['c++', 'spiel'], null),
    pt('a5', 'Projekt nutzt CMake Presets', 'cmake --preset debug', ['c++', 'cmake'], 'C:\\proj\\engine'),
    pt('a6', 'Engine-Projekt: Lebenssystem liegt in health.cpp', 'Die Klasse Health verwaltet Lebenspunkte.', ['c++'], 'C:\\proj\\engine')
  ]

  it('Spiel-Engine-Auftrag: keine Punkte aus dem fremden Wetter-Projekt, allgemeine Regeln bleiben', () => {
    const out = selectForTask(points, 'Baue eine Mini-Spiel-Engine mit Lebenssystem', 'C:\\proj\\engine').map((p) => p.id)
    expect(out).not.toContain('a1')
    expect(out).not.toContain('a2')
    expect(out).toContain('a3') // allgemeine Compiler-Regel (immer)
    expect(out).toContain('a4') // passt zur Aufgabe
    expect(out).toContain('a6') // eigenes Projekt, passt zur Aufgabe
    expect(out).not.toContain('a5') // eigenes Projekt, aber nichts mit der Aufgabe zu tun
  })

  it('fremde Projekt-Punkte kommen nur bei deutlicher Ueberschneidung mit der Aufgabe', () => {
    const out = selectForTask(points, 'Wie lese ich stationAdresse und MESSWERT_TEMPERATUR aus wetter-sdk?', 'C:\\proj\\engine').map((p) => p.id)
    expect(out).toContain('a2')
  })

  it('Projektpfad: Gross/Klein und Schraegstriche egal; hoechstens max Punkte und hoechstens 6 Regeln', () => {
    expect(selectForTask(points, 'Lebenssystem health', 'c:/PROJ/engine/').map((p) => p.id)).toContain('a6')
    const rules = Array.from({ length: 9 }, (_, i) => pt(`r${i}`, `Regel ${i}`, 'x', ['compiler'], null))
    expect(selectForTask(rules, 'irgendwas', null)).toHaveLength(6)
    expect(selectForTask(points, 'Lebenssystem Lebenspunkte Spiel-Engine health wetter kennzahlen stationAdresse', 'C:\\proj\\engine', 2)).toHaveLength(2)
  })
})
