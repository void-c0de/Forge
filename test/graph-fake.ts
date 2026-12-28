// Erfundene Wissenspunkte fuer die Graph-Tests (keine echten Daten).
import type { MemoryPoint } from '../src/core/types'

const TOPICS: { tags: string[]; words: string[] }[] = [
  { tags: ['c++', 'stl'], words: ['vector', 'span', 'initializer', 'iterator', 'template', 'allocator'] },
  { tags: ['cmake', 'build'], words: ['ninja', 'release', 'generator', 'target', 'toolchain', 'cache'] },
  { tags: ['electron', 'typescript'], words: ['preload', 'fenster', 'ipc', 'renderer', 'contextbridge', 'gpu'] },
  { tags: ['vitest', 'typescript'], words: ['mock', 'timer', 'snapshot', 'stub', 'fixture', 'watch'] },
  { tags: ['llm', 'gpu'], words: ['kontext', 'cache', 'quant', 'vram', 'sampler', 'prompt'] },
  { tags: ['react', 'css'], words: ['hook', 'state', 'layout', 'animation', 'theme', 'portal'] }
]

export function fakePoints(n: number, opts: { start?: number; step?: number } = {}): MemoryPoint[] {
  const start = opts.start ?? Date.UTC(2026, 0, 1, 8, 0)
  const step = opts.step ?? 3600000
  return Array.from({ length: n }, (_, i) => {
    const t = TOPICS[i % TOPICS.length]
    const sub = Math.floor(i / TOPICS.length)
    const w1 = t.words[sub % t.words.length], w2 = t.words[(sub * 5 + 3) % t.words.length]
    const tags = [...t.tags]
    if (i % 5 === 0) tags.push('regel')
    if (i % 17 === 0) tags.push('fehler:test' + (i % 3))
    return {
      id: 'p' + String(i).padStart(5, '0'), title: `Test ${w1} mit ${w2} Nummer ${i}`, body: 'erfunden', tags, links: [],
      project: i % 2 ? null : 'C:/demo/projekt', createdAt: start + i * step, updatedAt: start + i * step, uses: i % 4
    }
  })
}
