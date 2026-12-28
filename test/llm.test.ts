import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { startMockServer, type MockServer } from './mock-server'
import { chatCompletion, listModels, probeContextWindow, parseToolCallsFromText, ALL_TOOLS, LlmHttpError } from '@core/index'
import type { ModelConfig } from '@core/types'

let srv: MockServer
const cfg = (url: string): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 0, temperature: 0.2, maxTokens: 512 })

beforeAll(async () => {
  srv = await startMockServer([])
})
afterAll(async () => {
  await srv.close()
})

describe('Streaming-Client', () => {
  it('setzt content, reasoning, tool_calls-Fragmente zusammen und liest usage', async () => {
    srv.push({
      content: 'Ich lese die Datei.',
      reasoning: 'Erst nachsehen, dann aendern.',
      toolCalls: [
        { name: 'read_file', arguments: { path: 'src/a.ts', start_line: 1, end_line: 40 } },
        { name: 'grep', arguments: { pattern: 'foo' } }
      ],
      usage: { prompt_tokens: 321, completion_tokens: 45 }
    })
    const chunks: string[] = []
    const reasoning: string[] = []
    const r = await chatCompletion({ model: cfg(srv.url), messages: [{ role: 'user', content: 'hi', createdAt: 1 }] }, { onContent: (t) => chunks.push(t), onReasoning: (t) => reasoning.push(t) })
    expect(r.content).toBe('Ich lese die Datei.')
    expect(chunks.join('')).toBe('Ich lese die Datei.')
    expect(r.reasoning).toBe('Erst nachsehen, dann aendern.')
    expect(reasoning.length).toBeGreaterThan(1)
    expect(r.toolCalls).toEqual([
      { id: 'call_mock_0', name: 'read_file', arguments: { path: 'src/a.ts', start_line: 1, end_line: 40 } },
      { id: 'call_mock_1', name: 'grep', arguments: { pattern: 'foo' } }
    ])
    expect(r.finishReason).toBe('tool_calls')
    expect(r.usage?.promptTokens).toBe(321)
    expect(r.usage?.completionTokens).toBe(45)
    const sent = srv.requests.at(-1)!
    expect(sent.headers.authorization).toBe('Bearer local')
    expect(sent.body.stream).toBe(true)
  })
  it('Welle 13b: Server-Vorgaben - ohne Denk-Budget kein Feld (Server: 16384), Denk-Aufwand medium, return_progress', async () => {
    srv.push({ content: 'ok', reasoning: 'kurz nachgedacht', usage: { prompt_tokens: 10, completion_tokens: 20 } })
    const r = await chatCompletion({ model: cfg(srv.url), messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    const b = srv.requests.at(-1)!.body
    expect(b.reasoning_budget_tokens).toBeUndefined()
    expect(b.reasoning_budget_message).toBeUndefined()
    expect(b.return_progress).toBe(true)
    expect(b.reasoning_effort).toBe('medium')
    expect(b.chat_template_kwargs).toEqual({ reasoning_effort: 'medium' })
    expect(r.usage?.reasoningTokens).toBe(5) // ceil(16/3.5)
  })
  it('Denk-Budget 0 = Feld nicht senden; Aufwand aus Einstellung; noThinking ergaenzt enable_thinking, Effort bleibt', async () => {
    srv.push({ content: 'ok' }, { content: 'ok' })
    await chatCompletion({ model: { ...cfg(srv.url), reasoningBudget: 0, reasoningEffort: 'low' }, messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    let b = srv.requests.at(-1)!.body
    expect(b.reasoning_budget_tokens).toBeUndefined()
    expect(b.reasoning_budget_message).toBeUndefined()
    expect(b.reasoning_effort).toBe('low')
    expect(b.chat_template_kwargs).toEqual({ reasoning_effort: 'low' })
    await chatCompletion({ model: { ...cfg(srv.url), reasoningBudget: 2048, reasoningEffort: 'xhigh' }, messages: [{ role: 'user', content: 'x', createdAt: 1 }], noThinking: true })
    b = srv.requests.at(-1)!.body
    expect(b.reasoning_budget_tokens).toBe(2048)
    expect(b.reasoning_budget_message).toBe(' Okay, my thinking budget is used up. I will stop thinking now and continue with the next tool call or the final answer.')
    // Effort bleibt auch ohne Nachdenken gleich (stabiler Prompt-Anfang -> KV-Cache-Treffer), nur enable_thinking kommt dazu
    expect(b.reasoning_effort).toBe('xhigh')
    expect(b.chat_template_kwargs).toEqual({ reasoning_effort: 'xhigh', enable_thinking: false })
    expect(b.cache_prompt).toBe(true)
  })
  it('stream:false', async () => {
    srv.push({ content: 'ok' })
    const r = await chatCompletion({ model: cfg(srv.url), messages: [{ role: 'user', content: 'x', createdAt: 1 }], stream: false })
    expect(r.content).toBe('ok')
  })
  it('wirft bei HTTP-Fehler', async () => {
    srv.push({ status: 500 })
    await expect(chatCompletion({ model: cfg(srv.url), messages: [] })).rejects.toBeInstanceOf(LlmHttpError)
  })
  it('listModels und probeContextWindow', async () => {
    expect(await listModels(cfg(srv.url))).toEqual(['Qwen3.8-27B-lokal', 'mock-2'])
    expect(await probeContextWindow(cfg(srv.url))).toBe(98304)
    expect(await probeContextWindow({ ...cfg('http://127.0.0.1:1'), contextWindow: 4096 })).toBe(4096)
  })
})

describe('Text-Fallback-Parser', () => {
  it('ein Block', () => {
    const r = parseToolCallsFromText('Ich lese.\n<tool_call>\n<function=read_file>\n<parameter=path>\nsrc/a.ts\n</parameter>\n<parameter=start_line>\n5\n</parameter>\n</function>\n</tool_call>', ALL_TOOLS)
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0].name).toBe('read_file')
    expect(r.calls[0].arguments).toEqual({ path: 'src/a.ts', start_line: 5 })
    expect(r.cleanedContent).toBe('Ich lese.')
    expect(r.incomplete).toBe(false)
  })
  it('zwei Bloecke + mehrzeiliger Parameter mit innerem Whitespace', () => {
    const txt =
      '<tool_call>\n<function=write_file>\n<parameter=path>\nx.py\n</parameter>\n<parameter=content>\ndef f():\n    return 1\n\n</parameter>\n</function>\n</tool_call>\n<tool_call>\n<function=verify>\n</function>\n</tool_call>'
    const r = parseToolCallsFromText(txt, ALL_TOOLS)
    expect(r.calls.map((c) => c.name)).toEqual(['write_file', 'verify'])
    expect(r.calls[0].arguments.content).toBe('def f():\n    return 1\n')
    expect(r.calls[1].arguments).toEqual({})
    expect(r.cleanedContent).toBe('')
  })
  it('JSON-Variante', () => {
    const r = parseToolCallsFromText('<tool_call>{"name":"grep","arguments":{"pattern":"a|b","max_results":5}}</tool_call>', ALL_TOOLS)
    expect(r.calls[0]).toMatchObject({ name: 'grep', arguments: { pattern: 'a|b', max_results: 5 } })
  })
  it('unvollstaendiger Block bleibt Text', () => {
    const r = parseToolCallsFromText('Text <tool_call>\n<function=verify>\n</function>', ALL_TOOLS)
    expect(r.calls).toHaveLength(0)
    expect(r.incomplete).toBe(true)
    expect(r.cleanedContent).toContain('<tool_call>')
  })
  it('String-Parameter bleiben String, auch wenn sie wie Zahlen aussehen', () => {
    const r = parseToolCallsFromText('<tool_call>\n<function=write_file>\n<parameter=path>\n123\n</parameter>\n<parameter=content>\n42\n</parameter>\n</function>\n</tool_call>', ALL_TOOLS)
    expect(r.calls[0].arguments).toEqual({ path: '123', content: '42' })
  })
})

// ---- Welle 8 (UI-C): Live-Schritt beim Streamen, Drossel, Nachdenken aus ----
describe('Welle 8: Live-Schritt', async () => {
  const { pendingPathFromArgs, createToolDeltaThrottle } = await import('../src/core/llm/openai-client')

  it('pendingPathFromArgs: vollstaendig, abgeschnitten, escaped quotes, kein Pfad', () => {
    expect(pendingPathFromArgs('{"path":"src/main.cpp","content":"x"}')).toBe('src/main.cpp')
    expect(pendingPathFromArgs('{"path": "src/ma')).toBe('src/ma')
    expect(pendingPathFromArgs('{"command":"echo \\"hi\\" && ls"}')).toBe('echo "hi" && ls')
    expect(pendingPathFromArgs('{"pattern":"foo\\\\(')).toBe('foo\\(')
    expect(pendingPathFromArgs('{"query":"qt signals"}')).toBe('qt signals')
    expect(pendingPathFromArgs('{"content":"abc"}')).toBeUndefined()
    expect(pendingPathFromArgs('{"path":"')).toBeUndefined()
    expect(pendingPathFromArgs('')).toBeUndefined()
  })

  it('Drossel: hoechstens alle 150 ms je index und nur bei geaendertem Name/Pfad', () => {
    let t = 0
    const calls: [number, string, string | undefined][] = []
    const f = createToolDeltaThrottle((i, n, a) => calls.push([i, n, pendingPathFromArgs(a)]), () => t)
    f(0, 'write_file', '')
    f(0, 'write_file', '{"pa') // gleicher Schluessel (kein Pfad) -> nichts
    t = 50
    f(0, 'write_file', '{"path":"m') // zu frueh
    f(1, 'read_file', '{"path":"a') // anderer index -> eigene Drossel
    t = 200
    f(0, 'write_file', '{"path":"main.cpp"')
    t = 400
    f(0, 'write_file', '{"path":"main.cpp","content":"int') // unveraendert -> nichts
    expect(calls).toEqual([[0, 'write_file', undefined], [1, 'read_file', 'a'], [0, 'write_file', 'main.cpp']])
  })

  it('onToolCallDelta meldet Name und Teil-JSON waehrend des Streamens', async () => {
    srv.push({ toolCalls: [{ name: 'write_file', arguments: { path: 'main.cpp', content: 'int main(){}' } }] })
    const seen: string[] = []
    await chatCompletion({ model: cfg(srv.url), messages: [{ role: 'user', content: 'x', createdAt: 1 }] }, { onToolCallDelta: (_i, n, a) => seen.push(`${n}:${pendingPathFromArgs(a) ?? ''}`) })
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0].startsWith('write_file:')).toBe(true)
  })

  it('thinking off -> enable_thinking=false im Request', async () => {
    srv.push({ content: 'ok' })
    await chatCompletion({ model: { ...cfg(srv.url), thinking: 'off' }, messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    expect(srv.requests.at(-1)!.body.chat_template_kwargs).toMatchObject({ enable_thinking: false, reasoning_effort: 'medium' })
    srv.push({ content: 'ok' })
    await chatCompletion({ model: { ...cfg(srv.url), thinking: 'auto' }, messages: [{ role: 'user', content: 'x', createdAt: 1 }] })
    expect((srv.requests.at(-1)!.body.chat_template_kwargs as Record<string, unknown>).enable_thinking).toBeUndefined()
  })
})
