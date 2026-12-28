// Welle 6 (CORE-A): Wissensquellen - Chunking, Dateifilter, BM25-Index, Suche, search_docs-Tool, Systemprompt-Block.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chunkText, collectFiles, tokenize, termFrequencies, normalizeExts, SOURCE_TOO_LARGE, MAX_BYTES_PER_SOURCE } from '@core/knowledge/chunk'
import { LocalKnowledgeProvider, bm25Scores, indexFileName, type LocalIndex } from '@core/knowledge/local'
import { getKnowledgeProvider, registerKnowledgeProvider, listKnowledgeProviders } from '@core/knowledge/provider'
import { knowledgePromptBlock, formatKnowledgePromptBlock, KNOWLEDGE_PROMPT_RULE } from '@core/knowledge/index'
import { searchDocsTool, formatDocHits, formatScore } from '@core/tools/search_docs'
import { dispatchTool, estimateTokens } from '@core/index'
import { buildSystemPrompt } from '@core/prompts/system'
import type { KnowledgeApi, KnowledgeHit, KnowledgeProvider, KnowledgeSource, KnowledgeSourceStatus, ToolContext } from '@core/types'
import { KNOWLEDGE_DEFAULT_EXTS } from '@core/types'

let dir: string
let src: string
let idx: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-knw-'))
  src = join(dir, 'quelle')
  idx = join(dir, 'index')
  await mkdir(src, { recursive: true })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const VULKAN_H = `#ifndef VULKAN_CORE_H_
#define VULKAN_CORE_H_ 1

typedef struct VkDeviceCreateInfo {
    VkStructureType             sType;
    const void*                 pNext;
    VkDeviceCreateFlags         flags;
    uint32_t                    queueCreateInfoCount;
} VkDeviceCreateInfo;

// Erzeugt ein logisches Geraet (Device) aus einem physischen Geraet.
VKAPI_ATTR VkResult VKAPI_CALL vkCreateDevice(
    VkPhysicalDevice                            physicalDevice,
    const VkDeviceCreateInfo*                   pCreateInfo,
    const VkAllocationCallbacks*                pAllocator,
    VkDevice*                                   pDevice);

VKAPI_ATTR void VKAPI_CALL vkDestroyDevice(
    VkDevice                                    device,
    const VkAllocationCallbacks*                pAllocator);

VKAPI_ATTR VkResult VKAPI_CALL vkCreateInstance(
    const VkInstanceCreateInfo*                 pCreateInfo,
    const VkAllocationCallbacks*                pAllocator,
    VkInstance*                                 pInstance);
#endif
`

const README_MD = `# Projekt-Doku

Dieses Projekt rendert mit Vulkan. Die Fenster kommen von GLFW.

## Bauen

cmake -B build && cmake --build build
Die Tests laufen mit ctest.
`

async function writeSource(): Promise<void> {
  await mkdir(join(src, 'include', 'vulkan'), { recursive: true })
  await mkdir(join(src, 'node_modules', 'x'), { recursive: true })
  await mkdir(join(src, '.git'), { recursive: true })
  await mkdir(join(src, 'build'), { recursive: true })
  await writeFile(join(src, 'include', 'vulkan', 'vulkan_core.h'), VULKAN_H)
  await writeFile(join(src, 'README.md'), README_MD)
  await writeFile(join(src, 'node_modules', 'x', 'index.js'), 'vkCreateDevice vkCreateDevice vkCreateDevice')
  await writeFile(join(src, '.git', 'HEAD.md'), 'vkCreateDevice')
  await writeFile(join(src, 'build', 'gen.h'), 'vkCreateDevice')
  await writeFile(join(src, 'bild.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  await writeFile(join(src, 'binaer.json'), Buffer.from([0x7b, 0x00, 0x01, 0x7d]))
  await writeFile(join(src, 'gross.txt'), 'x'.repeat(3000))
}

const source = (over: Partial<KnowledgeSource> = {}): KnowledgeSource => ({ id: 'q1', name: 'Vulkan-SDK', path: src, enabled: true, exts: [], ...over })
const indexOpts = { chunkChars: 400, maxFileKb: 2, exts: [] as string[] }

describe('chunk.ts: Abschnitte', () => {
  it('teilt an Zeilengrenzen, haelt die Groesse ein und zaehlt Zeilen 1-basiert durch', () => {
    const text = Array.from({ length: 10 }, (_, i) => `zeile ${i + 1} ${'a'.repeat(20)}`).join('\n') + '\n'
    const chunks = chunkText(text, 100)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(100)
      expect(c.text.endsWith('\n')).toBe(false)
      expect(c.text.split('\n').length).toBe(c.endLine - c.startLine + 1)
    }
    expect(chunks[0].startLine).toBe(1)
    expect(chunks[chunks.length - 1].endLine).toBe(10)
    // lueckenlos
    for (let i = 1; i < chunks.length; i++) expect(chunks[i].startLine).toBe(chunks[i - 1].endLine + 1)
    expect(chunks.map((c) => c.text).join('\n')).toBe(text.trimEnd())
  })

  it('teilt eine ueberlange Zeile hart und laesst leere Abschnitte weg', () => {
    const chunks = chunkText('kurz\n' + 'y'.repeat(250) + '\n\n\n', 100)
    expect(chunks[0]).toEqual({ startLine: 1, endLine: 1, text: 'kurz' })
    const long = chunks.filter((c) => c.startLine === 2)
    expect(long).toHaveLength(3)
    expect(long.every((c) => c.endLine === 2 && c.text.length <= 100)).toBe(true)
    expect(chunks.some((c) => !c.text.trim())).toBe(false)
  })

  it('tokenize zerlegt Bezeichner (camelCase, snake_case, Ziffern) und behaelt den ganzen Namen', () => {
    expect(tokenize('vkCreateDevice')).toEqual(['vkcreatedevice', 'vk', 'create', 'device'])
    expect(tokenize('VK_SUCCESS')).toEqual(['vk_success', 'vk', 'success'])
    expect(tokenize('HTMLElement x')).toEqual(['htmlelement', 'html', 'element'])
    expect(tokenize('uint32_t queueCreateInfoCount;')).toEqual(['uint32_t', 'uint', '32', 'queuecreateinfocount', 'queue', 'create', 'info', 'count'])
    expect(tokenize('Die Fenster kommen von GLFW.')).toEqual(['die', 'fenster', 'kommen', 'von', 'glfw'])
    expect(termFrequencies(['a1', 'b2', 'a1'])).toEqual({ a1: 2, b2: 1 })
  })

  it('normalizeExts: leer = Standardliste, sonst klein mit Punkt', () => {
    expect(normalizeExts([])).toEqual(KNOWLEDGE_DEFAULT_EXTS)
    expect(normalizeExts(undefined)).toEqual(KNOWLEDGE_DEFAULT_EXTS)
    expect(normalizeExts(['H', ' .md', 'txt', ''])).toEqual(['.h', '.md', '.txt'])
  })
})

describe('chunk.ts: Dateien einsammeln', () => {
  it('filtert nach Endung, Groesse und Ignore-Ordnern; Pfade relativ mit /', async () => {
    await writeSource()
    const files = await collectFiles(src, { exts: [], maxFileKb: 2 })
    const rels = files.map((f) => f.rel)
    expect(rels).toEqual(['README.md', 'binaer.json', 'include/vulkan/vulkan_core.h'])
    expect(rels).not.toContain('gross.txt') // > 2 KB
    expect(rels.some((r) => r.includes('node_modules') || r.includes('.git') || r.startsWith('build/'))).toBe(false)
    expect(files.find((f) => f.rel === 'README.md')?.bytes).toBe(Buffer.byteLength(README_MD))
  })

  it('eigene Endungsliste und einzelne Datei als Quelle', async () => {
    await writeSource()
    expect((await collectFiles(src, { exts: ['.md'], maxFileKb: 512 })).map((f) => f.rel)).toEqual(['README.md'])
    expect((await collectFiles(join(src, 'README.md'), { exts: ['.md'], maxFileKb: 512 })).map((f) => f.rel)).toEqual(['README.md'])
  })

  it('bricht mit deutschem Fehlertext ab, wenn die Gesamtmenge an Text die Grenze je Quelle ueberschreitet', async () => {
    await writeSource()
    expect(MAX_BYTES_PER_SOURCE).toBe(100 * 1024 * 1024)
    await expect(collectFiles(src, { exts: [], maxFileKb: 512, maxTotalBytes: 100 })).rejects.toThrow(SOURCE_TOO_LARGE)
    // Unter der Grenze bleibt alles wie zuvor
    expect((await collectFiles(src, { exts: ['.md'], maxFileKb: 512, maxTotalBytes: 1024 * 1024 })).map((f) => f.rel)).toEqual(['README.md'])
  })
})

describe('local.ts: BM25-Index', () => {
  it('schreibt <indexDir>/<sourceId>.json atomar (kein .tmp bleibt), liest ihn wieder und meldet Zaehler', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    const r = await p.index(source(), indexOpts)
    expect(r.files).toBe(2) // README.md + vulkan_core.h; binaer.json (NUL) wird ausgelassen
    expect(r.chunks).toBeGreaterThanOrEqual(3)
    expect(indexFileName('q1')).toBe('q1.json')
    expect(indexFileName('../x')).toBe('___x.json')
    const names = await readdir(idx)
    expect(names).toEqual(['q1.json'])
    const json = JSON.parse(await readFile(join(idx, 'q1.json'), 'utf8')) as LocalIndex
    expect(json.version).toBe(1)
    expect(json.sourceId).toBe('q1')
    expect(json.files.map((f) => f.rel)).toEqual(['README.md', 'include/vulkan/vulkan_core.h'])
    expect(json.chunks[0]).toMatchObject({ file: 0, startLine: 1 })
    expect(json.df['vkcreatedevice']).toBe(1)

    const fresh = new LocalKnowledgeProvider(idx)
    expect(await fresh.status(source())).toMatchObject({ files: 2, chunks: r.chunks })
    expect((await fresh.status(source())).indexedAt).toBeGreaterThan(0)
    expect(await fresh.status(source({ id: 'gibtsnicht' }))).toEqual({ files: 0, chunks: 0, indexedAt: null })
  })

  it('findet den Bezeichner vkCreateDevice in der .h mit Zeilenbereich, relativem Pfad und Score 1', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), indexOpts)
    const hits = await p.search('vkCreateDevice', [source()], 5)
    expect(hits.length).toBeGreaterThan(0)
    const top = hits[0]
    expect(top.sourceId).toBe('q1')
    expect(top.sourceName).toBe('Vulkan-SDK')
    expect(top.file).toBe('include/vulkan/vulkan_core.h')
    expect(top.text).toContain('vkCreateDevice(')
    expect(top.score).toBe(1)
    expect(top.startLine).toBeGreaterThanOrEqual(1)
    expect(top.endLine).toBeGreaterThanOrEqual(top.startLine)
    const lines = VULKAN_H.split('\n').slice(top.startLine - 1, top.endLine).join('\n')
    expect(lines).toBe(top.text)
  })

  it('ordnet nach Score absteigend (0..1 relativ) und begrenzt auf limit', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), indexOpts)
    const hits = await p.search('cmake build ctest', [source()], 10)
    expect(hits[0].file).toBe('README.md')
    expect(hits[0].score).toBe(1)
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i].score).toBeLessThanOrEqual(hits[i - 1].score)
      expect(hits[i].score).toBeGreaterThan(0)
      expect(hits[i].score).toBeLessThanOrEqual(1)
    }
    expect((await p.search('vk device create', [source()], 1)).length).toBe(1)
  })

  it('bm25Scores: seltener Begriff zaehlt mehr als haeufiger; unbekannte Begriffe -> leer', () => {
    const mk = (tokens: string[], i: number) => ({ file: 0, startLine: i, endLine: i, text: tokens.join(' '), tf: termFrequencies(tokens), len: tokens.length })
    const chunks = [mk(['device', 'create', 'vk'], 1), mk(['device', 'vk'], 2), mk(['device', 'other'], 3)]
    const df: Record<string, number> = {}
    for (const c of chunks) for (const t of Object.keys(c.tf)) df[t] = (df[t] ?? 0) + 1
    const index: LocalIndex = { version: 1, sourceId: 's', path: '', indexedAt: 0, chunkChars: 100, files: [{ rel: 'a', bytes: 0 }], chunks, df }
    const scored = bm25Scores(index, ['create', 'device']).sort((a, b) => b.score - a.score)
    expect(scored[0].chunk.startLine).toBe(1)
    expect(scored).toHaveLength(3)
    expect(bm25Scores(index, ['nichtda'])).toEqual([])
    expect(bm25Scores(index, [])).toEqual([])
  })

  it('sucht ueber mehrere Quellen, ignoriert Quellen ohne Index und loescht Indizes mit remove', async () => {
    await writeSource()
    const src2 = join(dir, 'quelle2')
    await mkdir(src2)
    await writeFile(join(src2, 'glfw.md'), '# GLFW\nglfwCreateWindow erzeugt ein Fenster.\n')
    const p = new LocalKnowledgeProvider(idx)
    const s2 = source({ id: 'q2', name: 'GLFW', path: src2 })
    await p.index(source(), indexOpts)
    await p.index(s2, indexOpts)
    const hits = await p.search('Fenster', [source(), s2, source({ id: 'q3', name: 'ohne Index' })], 5)
    expect(new Set(hits.map((h) => h.sourceName))).toEqual(new Set(['Vulkan-SDK', 'GLFW']))
    expect(hits.some((h) => h.sourceId === 'q3')).toBe(false)
    await p.remove('q2')
    expect(existsSync(join(idx, 'q2.json'))).toBe(false)
    expect((await p.search('glfwCreateWindow', [s2], 5))).toEqual([])
    await p.remove('q2') // zweites Loeschen wirft nicht
  })

  it('leere Suche oder leere Quellenliste -> keine Treffer; fehlender Ordner -> deutscher Fehler', async () => {
    const p = new LocalKnowledgeProvider(idx)
    expect(await p.search('', [source()], 5)).toEqual([])
    expect(await p.search('x', [], 5)).toEqual([])
    await expect(p.index(source({ path: join(dir, 'fehlt') }), indexOpts)).rejects.toThrow(/Ordner nicht gefunden/)
  })

  it('Index nach erneutem Indizieren aktualisiert (Cache nach Aenderungszeit)', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), indexOpts)
    expect((await p.search('zzqqTerminate', [source()], 5)).length).toBe(0)
    await writeFile(join(src, 'neu.md'), 'zzqqTerminate raeumt auf.\n')
    const other = new LocalKnowledgeProvider(idx)
    await other.index(source(), indexOpts)
    const hits = await p.search('zzqqTerminate', [source()], 5)
    expect(hits.length).toBe(1)
    expect(hits[0].file).toBe('neu.md')
  })
})

describe('provider.ts: Registrierung', () => {
  it("'local' ist vorregistriert, unbekannter Name faellt auf local zurueck, eigene Provider steckbar", () => {
    expect(listKnowledgeProviders()).toContain('local')
    const a = getKnowledgeProvider('local', idx)
    expect(a).toBeInstanceOf(LocalKnowledgeProvider)
    expect(getKnowledgeProvider('local', idx)).toBe(a)
    expect(getKnowledgeProvider('gibtsnicht', idx)).toBe(a)
    const fake: KnowledgeProvider = {
      name: 'test',
      index: async () => ({ files: 0, chunks: 0 }),
      search: async () => [],
      remove: async () => undefined,
      status: async () => ({ files: 0, chunks: 0, indexedAt: null })
    }
    registerKnowledgeProvider('test', () => fake)
    expect(getKnowledgeProvider('test', idx)).toBe(fake)
    expect(listKnowledgeProviders()).toContain('test')
  })
})

// ---- search_docs-Tool und Systemprompt-Block (mit echtem lokalem Provider hinter einer KnowledgeApi) ----

function makeApi(p: LocalKnowledgeProvider, sources: KnowledgeSource[], over: Partial<KnowledgeApi & { autoSearch?: boolean }> = {}): KnowledgeApi & { autoSearch?: boolean } {
  const status = (s: KnowledgeSource): KnowledgeSourceStatus => ({ id: s.id, name: s.name, path: s.path, enabled: s.enabled, provider: 'local', files: 1, chunks: 1, indexedAt: 1 })
  return {
    search: (q, limit, sourceId) => p.search(q, sources.filter((s) => s.enabled && (!sourceId || s.id === sourceId)), limit ?? 6),
    listSources: () => sources.filter((s) => s.enabled).map(status),
    ...over
  }
}

const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  cwd: dir,
  commandTimeoutSec: 10,
  maxOutputLines: 120,
  verifyCommand: null,
  signal: new AbortController().signal,
  ...over
})

describe('search_docs-Tool', () => {
  it('ist registriert (kind read) und meldet ohne Wissensquellen einen Hinweis auf die Einstellungen', async () => {
    expect(searchDocsTool.kind).toBe('read')
    const r = await dispatchTool('search_docs', { query: 'vkCreateDevice' }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('keine Wissensquellen konfiguriert')
    expect(r.output).toContain('Gedächtnis → Quellen')
  })

  it('formatiert Treffer als "1. <Quelle>/<datei>:<a>-<b> (Score 0,83)\\n<Abschnitt>"', async () => {
    const hits: KnowledgeHit[] = [
      { sourceId: 'q1', sourceName: 'Vulkan-SDK', file: 'include/vulkan_core.h', startLine: 10, endLine: 16, score: 1, text: 'VkResult vkCreateDevice(...);\n' },
      { sourceId: 'q1', sourceName: 'Vulkan-SDK', file: 'README.md', startLine: 1, endLine: 3, score: 0.8349, text: '# Doku' }
    ]
    expect(formatScore(0.8349)).toBe('0,83')
    expect(formatScore(1)).toBe('1,00')
    const out = formatDocHits(hits)
    expect(out).toBe('1. Vulkan-SDK/include/vulkan_core.h:10-16 (Score 1,00)\nVkResult vkCreateDevice(...);\n\n2. Vulkan-SDK/README.md:1-3 (Score 0,83)\n# Doku')
  })

  it('findet vkCreateDevice ueber die KnowledgeApi und beachtet max_results und source', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), indexOpts)
    const knowledge = makeApi(p, [source()])
    const r = await dispatchTool('search_docs', { query: 'vkCreateDevice', max_results: 1 }, ctx({ knowledge }))
    expect(r.ok).toBe(true)
    expect(r.output).toMatch(/^1\. Vulkan-SDK\/include\/vulkan\/vulkan_core\.h:\d+-\d+ \(Score 1,00\)\n/)
    expect(r.output).toContain('vkCreateDevice(')
    expect(r.output).not.toContain('\n2. ')

    const byName = await searchDocsTool.run({ query: 'vkCreateDevice', source: 'vulkan-sdk' }, ctx({ knowledge }))
    expect(byName.ok).toBe(true)
    const byId = await searchDocsTool.run({ query: 'vkCreateDevice', source: 'q1' }, ctx({ knowledge }))
    expect(byId.ok).toBe(true)
  })

  it('Fehlertexte: keine aktive Quelle, unbekannte Quelle, keine Treffer (mit Quellenzahl), query fehlt', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), indexOpts)
    const second = source({ id: 'q2', name: 'Zweite', path: join(dir, 'leer') })
    const knowledge = makeApi(p, [source(), second])

    const none = await searchDocsTool.run({ query: 'x' }, ctx({ knowledge: makeApi(p, [source({ enabled: false })]) }))
    expect(none.ok).toBe(false)
    expect(none.output).toContain('keine aktive Wissensquelle')

    const unknown = await searchDocsTool.run({ query: 'x', source: 'Nirgendwo' }, ctx({ knowledge }))
    expect(unknown.ok).toBe(false)
    expect(unknown.output).toContain('Quelle „Nirgendwo“ unbekannt')
    expect(unknown.output).toContain('Vulkan-SDK, Zweite')

    const miss = await searchDocsTool.run({ query: 'zzqq_nirgends xyzzy' }, ctx({ knowledge }))
    expect(miss.ok).toBe(false)
    expect(miss.output).toBe('Keine Treffer in 2 Quellen – andere Begriffe (englische Bezeichner) probieren.')

    const missOne = await searchDocsTool.run({ query: 'zzqq_nirgends xyzzy', source: 'q1' }, ctx({ knowledge }))
    expect(missOne.output).toBe('Keine Treffer in 1 Quelle – andere Begriffe (englische Bezeichner) probieren.')

    const empty = await searchDocsTool.run({ query: '  ' }, ctx({ knowledge }))
    expect(empty.ok).toBe(false)
    expect(empty.output).toContain('query fehlt')
  })
})

describe('knowledgePromptBlock (Auto-Suche im Systemprompt)', () => {
  it('leer ohne Api, ohne aktive Quelle oder bei autoSearch=false', async () => {
    const p = new LocalKnowledgeProvider(idx)
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir })).toBe('')
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir, knowledge: makeApi(p, []) })).toBe('')
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir, knowledge: makeApi(p, [source({ enabled: false })]) })).toBe('')
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir, knowledge: makeApi(p, [source()], { autoSearch: false }) })).toBe('')
  })

  it('enthaelt den Pflichtsatz, die Quellen und bis zu 3 passende Abschnitte; landet ueber extras im Systemprompt', async () => {
    await writeSource()
    const p = new LocalKnowledgeProvider(idx)
    await p.index(source(), { ...indexOpts, chunkChars: 200 })
    const knowledge = makeApi(p, [source()], { autoSearch: true })
    const block = await knowledgePromptBlock({ userInput: 'Bitte vkCreateDevice aufrufen und das Device anlegen', cwd: dir, knowledge })
    expect(block).toContain(KNOWLEDGE_PROMPT_RULE)
    expect(block).toContain('Wissensquellen (optional, nur Nachschlagewerk): nur wenn die aktuelle Aufgabe zu einer Quelle passt, nutze search_docs')
    expect(block).toContain('Verfügbare Quellen: Vulkan-SDK')
    expect(block).toContain('[1] Vulkan-SDK/include/vulkan/vulkan_core.h:')
    expect(block).toContain('vkCreateDevice')
    expect(block).not.toContain('[4]')
    expect(estimateTokens(block)).toBeLessThan(1500)
    const sys = buildSystemPrompt(dir, null, '', block)
    expect(sys.trimEnd().endsWith(block)).toBe(true)
  })

  it('ohne Treffer bleibt der Hinweis auf search_docs; Fehler der Suche werfen nie', async () => {
    const p = new LocalKnowledgeProvider(idx)
    const quiet = makeApi(p, [source()])
    const block = await knowledgePromptBlock({ userInput: 'xyzzy', cwd: dir, knowledge: quiet })
    expect(block).toContain(KNOWLEDGE_PROMPT_RULE)
    expect(block).not.toContain('Passende Abschnitte')
    const broken = makeApi(p, [source()], { search: async () => { throw new Error('kaputt') } })
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir, knowledge: broken })).toContain(KNOWLEDGE_PROMPT_RULE)
    const broken2 = makeApi(p, [source()], { listSources: () => { throw new Error('kaputt') } })
    expect(await knowledgePromptBlock({ userInput: 'x', cwd: dir, knowledge: broken2 })).toBe('')
  })

  it('haelt das Budget (< 1,5k Token) auch bei riesigen Abschnitten und maximal 3 Treffern', () => {
    const big = (i: number): KnowledgeHit => ({ sourceId: 'q', sourceName: 'Q', file: `f${i}.md`, startLine: 1, endLine: 999, score: 1, text: 'wort '.repeat(3000) })
    const srcs: KnowledgeSourceStatus[] = [{ id: 'q', name: 'Q', path: '/q', enabled: true, provider: 'local', files: 1, chunks: 1, indexedAt: 1 }]
    const block = formatKnowledgePromptBlock(srcs, [big(1), big(2), big(3), big(4), big(5)])
    expect(estimateTokens(block)).toBeLessThan(1500)
    expect(block).toContain('[1] Q/f1.md:1-999')
    expect(block).not.toContain('[4]')
    expect(formatKnowledgePromptBlock([], [big(1)])).toBe('')
  })
})
