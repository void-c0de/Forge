// Welle 72: Modellserver-Attrappe fuer Messungen am KV-Cache (ein Platz, kein RAM-Cache). Rendert jeden Request wie eine Qwen-Vorlage
// (Tools + System vorne, Denkbloecke, Werkzeug-Antworten) und rechnet aus, wie viel schon gelesener Text noch einmal gelesen werden
// muesste. Ausschliesslich erfundene Daten; kein echtes Modell. Token = Zeichen / 4.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { Template } from '@huggingface/jinja'

export interface SimCall { name: string; arguments: Record<string, unknown> }
export interface SimTurn { reasoning?: string; content?: string; calls?: SimCall[]; slowMs?: number; status?: number }
interface WireMsg { role: string; content?: unknown; reasoning_content?: string; tool_calls?: { function: { name: string; arguments: string } }[] }
export interface SimBody {
  model: string
  messages: WireMsg[]
  tools?: object[]
  max_tokens?: number
  stream?: boolean
  reasoning_effort?: string
  reasoning_budget_tokens?: number
  chat_template_kwargs?: { reasoning_effort?: string; enable_thinking?: boolean; preserve_thinking?: boolean }
  add_generation_prompt?: boolean
}
export interface SimReq { label: string; kind: 'main' | 'nebenbei' | 'vorwaermen'; body: SimBody; prompt: string; gen: string }
/** thinking: keep = Vorlage behaelt alten Denktext, ask = nur mit preserve_thinking, drop = nie. */
export interface SimTemplate { thinking: 'keep' | 'ask' | 'drop'; effortEarly: boolean }

const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: { text?: string }) => p.text ?? '<bild>').join('') : '')
const callText = (name: string, args: Record<string, unknown>): string =>
  `<tool_call>\n<function=${name}>\n${Object.entries(args).map(([k, v]) => `<parameter=${k}>\n${typeof v === 'string' ? v : JSON.stringify(v)}\n</parameter>\n`).join('')}</function>\n</tool_call>`
const noThink = (b: SimBody): boolean => b.chat_template_kwargs?.enable_thinking === false || b.reasoning_effort === 'none' || b.reasoning_budget_tokens === 0

export function renderPrompt(b: SimBody, t: SimTemplate): string {
  const keepAll = t.thinking === 'keep' || (t.thinking === 'ask' && b.chat_template_kwargs?.preserve_thinking === true)
  const out: string[] = ['<|im_start|>system\n']
  if (t.effortEarly) out.push(`Reasoning effort: ${b.chat_template_kwargs?.reasoning_effort ?? b.reasoning_effort ?? ''}\n\n`)
  if (b.tools?.length) out.push('# Tools\n<tools>', ...b.tools.map((x) => `\n${JSON.stringify(x)}`), '\n</tools>\n\n')
  const m = b.messages
  if (m[0]?.role === 'system') out.push(text(m[0].content).trim())
  out.push('<|im_end|>\n')
  const lastUser = m.map((x) => x.role).lastIndexOf('user')
  m.forEach((x, i) => {
    if (x.role === 'user') out.push(`<|im_start|>user\n${text(x.content).trim()}<|im_end|>\n`)
    else if (x.role === 'tool') {
      if (m[i - 1]?.role !== 'tool') out.push('<|im_start|>user')
      out.push(`\n<tool_response>\n${text(x.content).trim()}\n</tool_response>`)
      if (m[i + 1]?.role !== 'tool') out.push('<|im_end|>\n')
    } else if (x.role === 'assistant') {
      const think = keepAll || i > lastUser ? `<think>\n${(x.reasoning_content ?? '').trim()}\n</think>\n\n` : ''
      const body = [text(x.content).trim(), ...(x.tool_calls ?? []).map((c) => callText(c.function.name, JSON.parse(c.function.arguments) as Record<string, unknown>))].filter(Boolean).join('\n\n')
      out.push(`<|im_start|>assistant\n${think}${body}<|im_end|>\n`)
    }
  })
  if (b.add_generation_prompt !== false) out.push(`<|im_start|>assistant\n<think>\n${noThink(b) ? '\n</think>\n\n' : ''}`)
  return out.join('')
}

function generated(b: SimBody, t: SimTurn): string {
  const body = [(t.content ?? '').trim(), ...(t.calls ?? []).map((c) => callText(c.name, c.arguments))].filter(Boolean).join('\n\n')
  return `${noThink(b) ? '' : `${(t.reasoning ?? '').trim()}\n</think>\n\n`}${body}<|im_end|>\n`
}

/** Welle 78: Strata mit der echten Vorlage von NemoChonk - wie dessen Server: "none" bzw. enable_thinking=false nimmt die Stufe vorne heraus und
 *  haengt einen leeren Denkblock an, sonst gilt die Stufe der Anfrage bzw. die Vorgabe "high". */
export function strataPrompt(b: SimBody, vorlage: string): string {
  const k = b.chat_template_kwargs ?? {}
  const wort = k.reasoning_effort ?? b.reasoning_effort ?? 'high'
  const stufe = { low: 'low', medium: 'high', high: 'high', xhigh: 'max', max: 'max' }[wort] ?? 'high'
  const aus = k.enable_thinking === false || wort === 'none'
  const p = new Template(vorlage).render({ messages: b.messages, ...(b.tools ? { tools: b.tools } : {}), reasoning_effort: aus ? null : stufe, bos_token: '<s>', eos_token: '</s>' })
  return aus ? `${p}[THINK][/THINK]` : p
}
const strataAntwort = (t: SimTurn): string => `${t.reasoning ? `[THINK]${t.reasoning}[/THINK]` : ''}${t.content ?? ''}${(t.calls ?? []).map((c) => `[TOOL_CALLS]${c.name}[ARGS]${JSON.stringify(c.arguments)}`).join('')}</s>`

const common = (a: string, b: string): number => {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

export interface SimRow { label: string; kind: SimReq['kind']; prompt: number; fresh: number; reread: number }
/** Ein Cache-Platz: was der Server je Anfrage neu liest (fresh) und was davon er schon einmal gelesen hatte (reread), in Tokens. */
export function measure(reqs: readonly SimReq[]): SimRow[] {
  let slot = ''
  return reqs.map((r) => {
    const c = common(slot, r.prompt)
    const reread = Math.max(0, Math.min(slot.length, r.prompt.length) - c)
    slot = r.prompt + r.gen
    return { label: r.label, kind: r.kind, prompt: Math.round(r.prompt.length / 4), fresh: Math.round((r.prompt.length - c) / 4), reread: Math.round(reread / 4) }
  })
}
export const sum = (rows: readonly SimRow[], k: 'fresh' | 'reread'): number => rows.reduce((a, r) => a + r[k], 0)

export interface KvSim {
  url: string
  reqs: SimReq[]
  template: SimTemplate
  nCtx: number
  model: string
  loaded: boolean
  label: string
  /** Naechste Antworten der Arbeitsrunden (leer = "## Fertig"). */
  turns: SimTurn[]
  /** Welle 78: gesetzt = der Server ist Strata mit dieser Chat-Vorlage (nennt sie in /props, kein apply-template). */
  vorlage?: string
  /** Welle 81: „metadata:“ dieses Modells in der Modell-Liste (llama-swap reicht es unter meta.llamaswap durch). */
  liste?: Record<string, unknown>
  /** Antwort eines Nebenaufrufs (Kritiker, Lernen, Zusammenfassung). */
  side: (lastMessage: string) => SimTurn
  close(): Promise<void>
}

export async function startKvSim(o: Partial<Pick<KvSim, 'template' | 'nCtx' | 'model' | 'vorlage' | 'liste'>> = {}): Promise<KvSim> {
  const sim: KvSim = {
    url: '', reqs: [], template: { thinking: 'keep', effortEarly: true }, nCtx: 98304, model: 'm', loaded: true, label: '', turns: [],
    side: (l) => (/Kritiker-Runde/.test(l) ? { reasoning: 'Der Diff passt.', content: 'KRITIK OK' } : /Zusammenfassung des Verlaufs/.test(l) ? { content: `Ziel: erfundene Aufgabe. ${'Stand notiert. '.repeat(30)}` } : { content: '[]' }),
    close: async () => undefined, ...o
  }
  let slot = ''
  const srv = http.createServer((q, r) => void (async () => {
    let raw = ''
    q.setEncoding('utf8') // Umlaute an der Grenze zweier Pakete nicht zerreissen (saehe sonst wie ein geaenderter Prompt aus)
    for await (const c of q) raw += String(c)
    const json = (st: number, x: unknown): void => { r.writeHead(st, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(x)) }
    const url = q.url ?? ''
    if (sim.vorlage) {
      if (url === '/running') return json(200, { running: sim.loaded ? [{ model: sim.model, state: 'ready', cmd: 'python /opt/strata/strata.py serve --port 9001' }] : [] })
      if (/props$/.test(url)) return json(200, { default_generation_settings: { n_ctx: sim.nCtx, params: { temperature: 1, top_p: 1, min_p: 0.004999999888241291, repeat_penalty: 1, n_predict: -1 } }, chat_template: sim.vorlage, chat_template_caps: { supports_preserve_reasoning: true }, modalities: { vision: false }, build_info: 'Strata 0.1.50' })
      if (/apply-template$/.test(url)) return json(404, {})
    }
    if (url === '/running') return json(200, { running: sim.loaded ? [{ model: sim.model, state: 'ready', cmd: `llama-server -m erfunden.gguf -c ${sim.nCtx} --parallel 1 --cache-ram 0` }] : [] })
    if (/props$/.test(url)) return json(200, { default_generation_settings: { n_ctx: sim.nCtx }, 'general.architecture': 'qwen35', chat_template_caps: { supports_preserve_reasoning: sim.template.thinking === 'keep' } })
    if (/apply-template$/.test(url)) return json(200, { prompt: renderPrompt(JSON.parse(raw) as SimBody, sim.template) })
    if (url === '/v1/models') return json(200, { data: [{ id: sim.model, ...(sim.liste ? { meta: { llamaswap: sim.liste } } : {}) }] })
    if (url !== '/v1/chat/completions') return json(404, {})
    const body = JSON.parse(raw) as SimBody
    const last = text(body.messages.at(-1)?.content)
    const isSide = /\[Harness\] Kritiker-Runde|\[Harness\] Lernspeicher|\[Harness\] Zusammenfassung des Verlaufs/.test(last.slice(Math.max(0, last.lastIndexOf('[Harness] '))))
    const kind = body.max_tokens === 1 ? 'vorwaermen' : isSide ? 'nebenbei' : 'main'
    const turn: SimTurn = kind === 'vorwaermen' ? { content: 'a' } : kind === 'nebenbei' ? sim.side(last) : sim.turns.shift() ?? { content: '## Fertig\n- ok' }
    if (turn.status) return json(turn.status, { error: { message: 'erfundener Fehler' } })
    const prompt = sim.vorlage ? strataPrompt(body, sim.vorlage) : renderPrompt(body, sim.template)
    const req: SimReq = { label: sim.label, kind, body, prompt, gen: sim.vorlage ? strataAntwort(turn) : generated(body, turn) }
    sim.reqs.push(req)
    const cached = common(slot, prompt)
    slot = prompt + req.gen
    const pt = Math.ceil(prompt.length / 4)
    const cn = Math.min(pt, Math.floor(cached / 4))
    const timings = { cache_n: cn, prompt_n: pt - cn, prompt_ms: (pt - cn) / 10 }
    const usage = { prompt_tokens: pt, completion_tokens: Math.ceil(req.gen.length / 4), total_tokens: pt }
    if (body.stream === false) return json(200, { choices: [{ index: 0, message: { role: 'assistant', content: turn.content ?? '' }, finish_reason: 'stop' }], timings, usage })
    r.writeHead(200, { 'Content-Type': 'text/event-stream' })
    let closed = false
    r.on('close', () => { closed = true })
    const send = (x: object): void => { if (!closed) r.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', ...x })}\n\n`) }
    const delta = (d: object): void => send({ choices: [{ index: 0, delta: d, finish_reason: null }] })
    if (turn.slowMs) {
      let out = ''
      for (const w of (turn.reasoning ?? turn.content ?? '').match(/[\s\S]{1,40}/g) ?? []) {
        if (closed) { req.gen = out; slot = prompt + out; return }
        delta(turn.reasoning ? { reasoning_content: w } : { content: w })
        out += w
        await new Promise((x) => setTimeout(x, turn.slowMs))
      }
    } else if (turn.reasoning && !noThink(body)) delta({ reasoning_content: turn.reasoning })
    if (turn.content && !(turn.slowMs && !turn.reasoning)) delta({ content: turn.content })
    turn.calls?.forEach((c, i) => delta({ tool_calls: [{ index: i, id: `call_${sim.reqs.length}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } }] }))
    send({ choices: [{ index: 0, delta: {}, finish_reason: turn.calls?.length ? 'tool_calls' : 'stop' }], timings })
    send({ choices: [], usage })
    r.write('data: [DONE]\n\n')
    r.end()
  })().catch(() => { try { r.destroy() } catch { /* zu */ } }))
  await new Promise<void>((x) => srv.listen(0, '127.0.0.1', () => x()))
  sim.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
  sim.close = () => new Promise<void>((x) => { srv.closeAllConnections(); srv.close(() => x()) })
  return sim
}

/** Erfundene Quelldatei: `lines` Zeilen, alle 12 Zeilen eine Funktion. */
export const sourceFile = (k: number, lines: number): string =>
  Array.from({ length: lines }, (_, i) => (i % 12 === 0 ? `export function rechne${k}_${i}(a, b) {` : i % 12 === 11 ? '}' : `  const wert${i} = a * ${i + k} + b - ${k * i} // erfundene Zeile ${i} in Modul ${k}`)).join('\n') + '\n'
/** Erfundener Denktext mit etwa n Zeichen. */
export const thought = (about: string, n = 1500): string => {
  let t = ''
  for (let i = 1; t.length < n; i++) t += `${about} (Gedanke ${i}: erfundene Ueberlegung zu diesem Schritt.) `
  return t.slice(0, n)
}
