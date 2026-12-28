// Welle 11 CORE-A: Lernen aus Dateien - Lesen, Chunking, URL-Extraktion, Parser, learnFromFile gegen den Mock-Server, Tool ueber Ordner.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { MemoryStore } from '@core/memory/store'
import {
  readLearnable,
  chunkText,
  extractUrls,
  parseLearnLines,
  buildLearnPrompt,
  learnFromFile,
  linkFallbackTitle,
  type FetchPageFn
} from '@core/memory/learn-files'
import { learnFromFileTool } from '@core/tools/learn_from_file'
import type { LearnProgress, ModelConfig, ToolContext } from '@core/types'
import { LEARN_CHUNK_CHARS } from '@core/types'

let srv: MockServer | undefined
let dir: string
let memDir: string
let mem: MemoryStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-lf-'))
  memDir = await mkdtemp(join(tmpdir(), 'forge-lf-mem-'))
  mem = new MemoryStore(() => memDir)
})
afterEach(async () => {
  await srv?.close()
  srv = undefined
  await rm(dir, { recursive: true, force: true })
  await rm(memDir, { recursive: true, force: true })
})

function model(url: string): ModelConfig {
  return { baseUrl: url, apiKey: 'local', model: 'm', family: 'qwen3', contextWindow: 32768, temperature: 0.7, maxTokens: 4096, reasoningBudget: 0, reasoningEffort: 'low', thinking: 'adaptive' }
}

// Zwei Abschnitte (zwei Ueberschriften, zusammen > 1 Chunk waere nicht noetig: wir erzwingen 2 Chunks durch Laenge)
const SECTION_FILL = 'Ein Satz mit Inhalt, der den Abschnitt fuellt. '.repeat(60) // ~2800 Zeichen
const MD = `# Qwen lokal betreiben

${SECTION_FILL}
Siehe [llama-swap Doku](https://github.com/mostlygeek/llama-swap) und https://example.org/leitfaden/kv-cache.

# Zweiter Teil

${SECTION_FILL}
Noch ein Absatz.
`

const ANSWER_1 =
  'REGEL: Vor jedem Modellstart pruefen, ob bereits ein llama-server auf Port 8080 laeuft, sonst entsteht ein GPU-Konflikt.\n' +
  'FAKT: llama-swap lauscht standardmaessig auf 127.0.0.1:8080 und verwaltet mehrere Modelle (Quelle: notizen.md#1)\n' +
  'LINK: https://github.com/mostlygeek/llama-swap – Projektseite mit Konfigurationsbeispielen\n' +
  'LINK: https://example.org/leitfaden/kv-cache – Erklaerung des KV-Cache'

describe('learn-files: reine Funktionen', () => {
  it('readLearnable: JSON wird formatiert, Binaer/leer/fremde Endung -> Fehler', async () => {
    await writeFile(join(dir, 'd.json'), '{"a":1,"b":[1,2]}')
    const j = await readLearnable(join(dir, 'd.json'))
    expect(j.text).toBe('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}')
    await writeFile(join(dir, 'bin.txt'), Buffer.from([0x41, 0x00, 0x42, 0x00]))
    await expect(readLearnable(join(dir, 'bin.txt'))).rejects.toThrow(/Binärdatei/)
    await writeFile(join(dir, 'leer.md'), '')
    await expect(readLearnable(join(dir, 'leer.md'))).rejects.toThrow(/leer/)
    await writeFile(join(dir, 'x.exe'), 'abc')
    await expect(readLearnable(join(dir, 'x.exe'))).rejects.toThrow(/wird nicht gelernt/)
    await writeFile(join(dir, 's.html'), '<html><head><title>Seite</title></head><body><p>Hallo &amp; Welt</p></body></html>')
    const h = await readLearnable(join(dir, 's.html'))
    expect(h.text).toContain('# Seite')
    expect(h.text).toContain('Hallo & Welt')
  })

  it('chunkText: schneidet an Ueberschriften, meldet Rest statt still zu verwerfen', () => {
    const { chunks, dropped } = chunkText(MD)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].startsWith('# Qwen lokal betreiben')).toBe(true)
    expect(chunks[1].startsWith('# Zweiter Teil')).toBe(true)
    expect(dropped).toBe(0)
    const small = chunkText('# A\n\nx\n\n# B\n\ny\n\n# C\n\nz', 6, 2)
    expect(small.chunks).toHaveLength(2)
    expect(small.dropped).toBe(1)
    // kurze Abschnitte werden zusammengefuegt
    expect(chunkText('# A\n\nkurz\n\n# B\n\nauch kurz').chunks).toHaveLength(1)
    // Absatz laenger als die Grenze wird hart geteilt
    expect(chunkText('a'.repeat(LEARN_CHUNK_CHARS * 2 + 10)).chunks).toHaveLength(3)
  })

  it('extractUrls: Kontext, Markdown-Linktext, Dubletten raus, Satzzeichen abgeschnitten', () => {
    const urls = extractUrls(MD + '\nhttps://example.org/leitfaden/kv-cache nochmal\n')
    expect(urls.map((u) => u.url)).toEqual(['https://github.com/mostlygeek/llama-swap', 'https://example.org/leitfaden/kv-cache'])
    expect(urls[0].description).toBe('llama-swap Doku')
    expect(urls[1].description).toBeUndefined()
    expect(urls[0].context).toContain('Siehe')
    expect(urls[0].context.length).toBeLessThanOrEqual(200)
    expect(linkFallbackTitle('https://www.example.org/leitfaden/kv-cache/')).toBe('example.org/leitfaden/kv-cache')
  })

  it('parseLearnLines: REGEL/FAKT/LINK, Quelle ergaenzt, KEINE -> leer, Fakt ohne Quelle ohne Default verworfen', () => {
    const p = parseLearnLines('<think>…</think>\n' + ANSWER_1 + '\nFAKT: Ohne Quelle aber vier Woerter hier\n', 'notizen.md#1')
    expect(p.rules).toHaveLength(1)
    expect(p.rules[0]).toMatch(/^Vor jedem Modellstart/)
    expect(p.facts).toEqual([
      { fact: 'llama-swap lauscht standardmaessig auf 127.0.0.1:8080 und verwaltet mehrere Modelle', source: 'notizen.md#1' },
      { fact: 'Ohne Quelle aber vier Woerter hier', source: 'notizen.md#1' }
    ])
    expect(p.links).toEqual([
      { url: 'https://github.com/mostlygeek/llama-swap', description: 'Projektseite mit Konfigurationsbeispielen' },
      { url: 'https://example.org/leitfaden/kv-cache', description: 'Erklaerung des KV-Cache' }
    ])
    expect(parseLearnLines('KEINE')).toEqual({ rules: [], facts: [], links: [] })
    expect(parseLearnLines('FAKT: Ohne Quelle aber vier Woerter').facts).toEqual([])
    expect(parseLearnLines('- **REGEL:** Zu kurz.').rules).toEqual([])
  })

  it('buildLearnPrompt: Modus fakten verlangt keine REGEL-Zeilen, Quellenangabe steht drin', () => {
    const p = buildLearnPrompt('Text', 'n.md', 'fakten', 2, 3)
    expect(p).toContain('n.md#2')
    expect(p).toContain('keine REGEL-Zeilen')
    expect(buildLearnPrompt('Text', 'n.md', 'regeln')).toContain('keine FAKT-Zeilen')
  })
})

describe('learn-files: learnFromFile gegen Mock-Server', () => {
  async function start(script: MockTurn[]): Promise<ModelConfig> {
    srv = await startMockServer(script)
    return model(srv.url)
  }

  it('.md mit 2 Abschnitten und 2 URLs: Punkte mit Tags, Link mit Beschreibung, Dedup beim zweiten Lauf', async () => {
    const file = join(dir, 'notizen.md')
    await writeFile(file, MD)
    const m = await start([{ content: ANSWER_1 }, { content: 'KEINE' }])
    const progress: LearnProgress[] = []
    const r = await learnFromFile(mem, m, file, { project: null }, (p) => progress.push(p))
    expect(r.error).toBeUndefined()
    expect(r.chunks).toBe(2)
    expect(srv!.remaining()).toBe(0)
    // Lern-Aufruf: ohne Nachdenken, Temperatur 0, 600 Token, keine Tools, Abschnitt im Prompt
    const req = srv!.requests[0].body
    expect(req.chat_template_kwargs).toMatchObject({ enable_thinking: false })
    expect(req.max_tokens).toBe(600)
    expect(req.temperature).toBe(0)
    expect(req.tools).toBeUndefined()
    expect(String((req.messages as { content: string }[])[1].content)).toContain('# Qwen lokal betreiben')
    expect(String((srv!.requests[1].body.messages as { content: string }[])[1].content)).toContain('# Zweiter Teil')

    expect(r.rules).toBe(1)
    expect(r.facts).toBe(1)
    expect(r.links).toBe(2)
    expect(r.urlsFollowed).toBe(0)
    expect(r.skippedDuplicates).toBe(0)
    expect(r.points).toHaveLength(4)
    const all = mem.list()
    const rule = all.find((p) => p.tags.includes('regel'))!
    expect(rule.tags).toEqual(expect.arrayContaining(['importiert', 'datei:notizen.md', 'regel']))
    expect(rule.title).toMatch(/^Vor jedem Modellstart/)
    const fact = all.find((p) => p.tags.includes('fakt'))!
    expect(fact.tags).toEqual(expect.arrayContaining(['importiert', 'datei:notizen.md', 'fakt', 'unverifiziert']))
    expect(fact.body).toContain('Quelle: notizen.md#1')
    const link = all.find((p) => p.body.includes('URL: https://github.com/mostlygeek/llama-swap'))!
    expect(link.title).toBe('Projektseite mit Konfigurationsbeispielen')
    expect(link.tags).toEqual(expect.arrayContaining(['importiert', 'link', 'quelle:github.com', 'datei:notizen.md']))
    expect(link.body).toContain('Kontext: Siehe')
    expect(link.body).toContain('Aus Datei: notizen.md')
    const link2 = all.find((p) => p.body.includes('URL: https://example.org/leitfaden/kv-cache'))!
    expect(link2.title).toBe('Erklaerung des KV-Cache')
    expect(progress.map((p) => p.phase)).toEqual(['lesen', 'lernen', 'lernen', 'fertig'])
    expect(progress[1]).toMatchObject({ chunk: 1, chunks: 2, fileIndex: 1, fileCount: 1 })
    expect(progress.at(-1)!.message).toContain('1 Regeln, 1 Fakten, 2 Links')

    // Zweiter Lauf, gleiche Antworten: nichts Neues, alles Dubletten
    await srv!.close()
    const m2 = await start([{ content: ANSWER_1 }, { content: 'KEINE' }])
    const r2 = await learnFromFile(mem, m2, file, {})
    expect(r2.points).toHaveLength(0)
    expect(r2.rules + r2.facts + r2.links).toBe(0)
    expect(r2.skippedDuplicates).toBe(4)
    expect(mem.list()).toHaveLength(4)
  })

  it('Modus fakten laesst REGEL weg; JSON wird gelernt', async () => {
    const file = join(dir, 'daten.json')
    await writeFile(file, JSON.stringify({ hinweis: 'llama-swap Port 8080', url: 'https://example.org/a' }))
    const m = await start([{ content: ANSWER_1 }])
    const r = await learnFromFile(mem, m, file, { mode: 'fakten' })
    expect(r.error).toBeUndefined()
    expect(r.chunks).toBe(1)
    expect(String((srv!.requests[0].body.messages as { content: string }[])[1].content)).toContain('"hinweis": "llama-swap Port 8080"')
    expect(r.rules).toBe(0)
    expect(r.facts).toBe(1)
    expect(mem.list().some((p) => p.tags.includes('regel'))).toBe(false)
    // Link: URL aus der Datei, Beschreibung des Modells gilt nur fuer URLs, die im Abschnitt stehen -> Host+Pfad
    const link = mem.list().find((p) => p.tags.includes('link'))!
    expect(link.title).toBe('example.org/a')
    expect(r.links).toBe(1)
  })

  it('Binaerdatei -> Fehler im Ergebnis, kein Modellaufruf', async () => {
    const file = join(dir, 'bin.txt')
    await writeFile(file, Buffer.from([0x00, 0x01, 0x02]))
    const m = await start([])
    const r = await learnFromFile(mem, m, file)
    expect(r.error).toMatch(/Binärdatei/)
    expect(r.points).toHaveLength(0)
    expect(srv!.requests).toHaveLength(0)
  })

  it('followUrls mit gestubbtem fetchPage: Fakt mit Quelle <url> und Tag quelle:<host>, Fehler nur gezaehlt', async () => {
    const file = join(dir, 'links.md')
    await writeFile(file, 'Lesen: https://docs.example.org/api/v2 und https://kaputt.example.org/x\n')
    const fetched: string[] = []
    const fetchPage: FetchPageFn = async (url) => {
      fetched.push(url)
      if (url.includes('kaputt')) throw new Error('Timeout')
      return { url, finalUrl: url, title: 'API', text: 'Die Funktion open(path, flags) gibt bei Fehler -1 zurück.', truncated: false, status: 200 }
    }
    const m = await start([
      { content: 'KEINE' }, // Datei-Abschnitt
      { content: 'FAKT: open(path, flags) gibt bei Fehler -1 zurück und setzt errno (Quelle: https://docs.example.org/api/v2)' } // Seite
    ])
    const r = await learnFromFile(mem, m, file, { followUrls: true, maxUrls: 5 }, undefined, fetchPage)
    expect(r.error).toBeUndefined()
    expect(fetched).toEqual(['https://docs.example.org/api/v2', 'https://kaputt.example.org/x'])
    expect(r.urlsFollowed).toBe(1)
    expect(r.links).toBe(2)
    expect(r.facts).toBe(1)
    expect(srv!.remaining()).toBe(0)
    const pageReq = String((srv!.requests[1].body.messages as { content: string }[])[1].content)
    expect(pageReq).toContain('Datei: https://docs.example.org/api/v2')
    expect(pageReq).toContain('gibt bei Fehler -1')
    const fact = mem.list().find((p) => p.tags.includes('fakt'))!
    expect(fact.body).toContain('Quelle: https://docs.example.org/api/v2')
    expect(fact.tags).toEqual(expect.arrayContaining(['quelle:docs.example.org', 'unverifiziert', 'datei:links.md']))
    // ohne followUrls wird nichts geladen
    await srv!.close()
    const m2 = await start([{ content: 'KEINE' }])
    fetched.length = 0
    const r2 = await learnFromFile(mem, m2, file, {}, undefined, fetchPage)
    expect(fetched).toEqual([])
    expect(r2.urlsFollowed).toBe(0)
  })

  it('Link gleicher URL schon vorhanden: Dublette, vorhandener Punkt bekommt die Datei im Body', async () => {
    mem.remember({ title: 'Alte Doku', body: 'URL: https://example.org/doku\nKontext: alt\nAus Datei: alt.md', tags: ['link'] })
    const file = join(dir, 'neu.md')
    await writeFile(file, 'Siehe https://example.org/doku\n')
    const m = await start([{ content: 'KEINE' }])
    const r = await learnFromFile(mem, m, file)
    expect(r.links).toBe(0)
    expect(r.skippedDuplicates).toBe(1)
    expect(mem.list()).toHaveLength(1)
    expect(mem.list()[0].body).toContain('Aus Datei: alt.md')
    expect(mem.list()[0].body).toContain('Aus Datei: neu.md')
    expect(mem.list()[0].tags).toContain('datei:neu.md')
  })

  it('maxPoints deckelt neue Punkte', async () => {
    const file = join(dir, 'viel.md')
    await writeFile(file, 'Text mit https://a.example.org und https://b.example.org und https://c.example.org\n')
    const m = await start([{ content: 'KEINE' }])
    const r = await learnFromFile(mem, m, file, { maxPoints: 2 })
    expect(r.links).toBe(2)
    expect(r.points).toHaveLength(2)
  })
})

describe('learn_from_file Tool', () => {
  function ctx(cwd: string, m: ModelConfig, over: Partial<ToolContext> = {}): ToolContext {
    return { cwd, commandTimeoutSec: 10, maxOutputLines: 200, verifyCommand: null, signal: new AbortController().signal, memory: mem, model: m, ...over }
  }

  it('lernt ueber einen Ordner (nur lernbare Dateien, nicht rekursiv) und meldet je Datei eine Zeile + Titel', async () => {
    const folder = join(dir, 'wissen')
    await mkdir(join(folder, 'unter'), { recursive: true })
    await writeFile(join(folder, 'a.md'), '# A\n\nhttps://a.example.org/seite ist hilfreich.\n')
    await writeFile(join(folder, 'b.txt'), 'Notiz ohne Link.\n')
    await writeFile(join(folder, 'c.exe'), 'nicht lernbar')
    await writeFile(join(folder, 'unter', 'd.md'), 'nicht rekursiv')
    srv = await startMockServer([
      { content: 'REGEL: Bei jedem Build zuerst den Cache leeren, sonst bleiben alte Objektdateien im Weg.' }, // a.md
      { content: 'KEINE' } // b.txt
    ])
    const r = await learnFromFileTool.run({ path: 'wissen' }, ctx(dir, model(srv.url)))
    expect(r.ok).toBe(true)
    expect(srv.remaining()).toBe(0)
    expect(r.output).toContain('a.md: 1 Regeln, 0 Fakten, 1 Links (0 URLs gelesen), 0 Dubletten')
    expect(r.output).toContain('b.txt: 0 Regeln, 0 Fakten, 0 Links (0 URLs gelesen), 0 Dubletten')
    expect(r.output).toContain('Neue Punkte:')
    expect(r.output).toContain('- Bei jedem Build zuerst den Cache leeren')
    expect(r.output).toContain('- a.example.org/seite')
    expect(r.memory).toBeDefined()
    expect(mem.list()).toHaveLength(2)
    expect(mem.list().every((p) => p.project === dir)).toBe(true)
  })

  it('ohne Modell/Gedaechtnis oder bei fehlendem Pfad -> verstaendlicher Fehler; follow_urls aus learnOptions', async () => {
    srv = await startMockServer([{ content: 'KEINE' }])
    const m = model(srv.url)
    expect((await learnFromFileTool.run({ path: 'x.md' }, ctx(dir, m, { memory: undefined }))).output).toMatch(/Gedächtnis/)
    expect((await learnFromFileTool.run({ path: 'x.md' }, ctx(dir, m, { model: undefined }))).output).toMatch(/Kein Modell/)
    expect((await learnFromFileTool.run({ path: 'fehlt.md' }, ctx(dir, m))).output).toMatch(/nicht gefunden/)
    await writeFile(join(dir, 'leer'), '')
    await mkdir(join(dir, 'nix'))
    expect((await learnFromFileTool.run({ path: 'nix' }, ctx(dir, m))).output).toMatch(/keine lernbare Datei/)
    // Binaerdatei: ok=false mit Fehlerzeile
    await writeFile(join(dir, 'bin.txt'), Buffer.from([0, 1, 2]))
    const rb = await learnFromFileTool.run({ path: 'bin.txt' }, ctx(dir, m))
    expect(rb.ok).toBe(false)
    expect(rb.output).toContain('bin.txt: Fehler – ')
    // learnOptions.followUrls greift, follow_urls=false im Aufruf gewinnt
    const fetched: string[] = []
    const origFetch = globalThis.fetch
    globalThis.fetch = (async (u: unknown, init?: RequestInit) => {
      if (String(u).startsWith(srv!.url)) return origFetch(u as string, init) // Modellaufruf durchlassen
      fetched.push(String(u))
      return new Response('Seite', { status: 200, headers: { 'content-type': 'text/plain' } })
    }) as typeof fetch
    try {
      await writeFile(join(dir, 'l.md'), 'https://example.org/p\n')
      const r = await learnFromFileTool.run({ path: 'l.md', follow_urls: false }, ctx(dir, m, { learnOptions: { followUrls: true, maxUrls: 3 } }))
      expect(r.ok).toBe(true)
      expect(fetched).toEqual([])
      srv.push({ content: 'KEINE' }, { content: 'KEINE' })
      const r2 = await learnFromFileTool.run({ path: 'l.md' }, ctx(dir, m, { learnOptions: { followUrls: true, maxUrls: 3 } }))
      expect(r2.ok).toBe(true)
      expect(fetched).toEqual(['https://example.org/p'])
      expect(r2.output).toContain('(1 URLs gelesen)')
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
