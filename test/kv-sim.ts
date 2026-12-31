// Welle 72: Modellserver-Attrappe fuer Messungen am KV-Cache (ein Platz, kein RAM-Cache). Rendert jeden Request wie eine Qwen-Vorlage
// (Tools + System vorne, Denkbloecke, Werkzeug-Antworten) und rechnet aus, wie viel schon gelesener Text noch einmal gelesen werden
// muesste. Ausschliesslich erfundene Daten; kein echtes Modell. Token = Zeichen / 4.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { Template } from '@huggingface/jinja'
import { oeffneVorlage } from '../src/core/llm/vorlage'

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
export interface SimReq { label: string; kind: 'main' | 'nebenbei' | 'vorwaermen'; body: SimBody; prompt: string; gen: string; /** Welle 84: der Client hat mitten in der Antwort aufgehoert */ abgebrochen?: true }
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
  /** Welle 84: Anfrage bzw. (mit antwort) Anfrage samt Antwort mit der echten Chat-Vorlage zeichnen (echteVorlage unten). Hat Vorrang. */
  zeichne?: (b: SimBody, antwort?: SimTurn) => Promise<string>
  /** Welle 84: false = die Vorlage laeuft auf llama-server statt auf Strata. */
  strata?: boolean
  /** Welle 84: Antwort auf die versteckte Titel-Nachfrage (fehlt = sie bekommt wie bisher die naechste Runde). */
  titel?: string
  /** Welle 84: so viele Anfragen waren hoechstens zugleich offen (eine Grafikkarte, ein Platz: es darf nie mehr als eine sein). */
  zugleich: number
  /** Welle 81: „metadata:“ dieses Modells in der Modell-Liste (llama-swap reicht es unter meta.llamaswap durch). */
  liste?: Record<string, unknown>
  /** Antwort eines Nebenaufrufs (Kritiker, Lernen, Zusammenfassung). */
  side: (lastMessage: string) => SimTurn
  close(): Promise<void>
}

export async function startKvSim(o: Partial<Pick<KvSim, 'template' | 'nCtx' | 'model' | 'vorlage' | 'liste' | 'zeichne' | 'strata' | 'titel'>> = {}): Promise<KvSim> {
  const sim: KvSim = {
    url: '', reqs: [], template: { thinking: 'keep', effortEarly: true }, nCtx: 98304, model: 'm', loaded: true, label: '', turns: [], zugleich: 0,
    side: (l) => (/Kritiker-Runde/.test(l) ? { reasoning: 'Der Diff passt.', content: 'KRITIK OK' } : /Zusammenfassung des Verlaufs/.test(l) ? { content: `Ziel: erfundene Aufgabe. ${'Stand notiert. '.repeat(30)}` } : { content: '[]' }),
    close: async () => undefined, ...o
  }
  let slot = ''
  const offen = new Set<object>()
  const srv = http.createServer((q, r) => void (async () => {
    let raw = ''
    q.setEncoding('utf8') // Umlaute an der Grenze zweier Pakete nicht zerreissen (saehe sonst wie ein geaenderter Prompt aus)
    for await (const c of q) raw += String(c)
    const json = (st: number, x: unknown): void => { r.writeHead(st, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(x)) }
    const url = q.url ?? ''
    if (sim.vorlage && sim.strata !== false) {
      if (url === '/running') return json(200, { running: sim.loaded ? [{ model: sim.model, state: 'ready', cmd: 'python /opt/strata/strata.py serve --port 9001' }] : [] })
      if (/props$/.test(url)) return json(200, { default_generation_settings: { n_ctx: sim.nCtx, params: { temperature: 1, top_p: 1, min_p: 0.004999999888241291, repeat_penalty: 1, n_predict: -1 } }, chat_template: sim.vorlage, chat_template_caps: { supports_preserve_reasoning: true }, modalities: { vision: false }, build_info: 'Strata 0.1.50' })
      if (/apply-template$/.test(url)) return json(404, {})
    }
    if (url === '/running') return json(200, { running: sim.loaded ? [{ model: sim.model, state: 'ready', cmd: `llama-server -m erfunden.gguf -c ${sim.nCtx} --parallel 1 --cache-ram 0` }] : [] })
    if (/props$/.test(url)) return json(200, { default_generation_settings: { n_ctx: sim.nCtx }, 'general.architecture': 'qwen35', ...(sim.vorlage ? { chat_template: sim.vorlage } : {}), chat_template_caps: { supports_preserve_reasoning: sim.template.thinking === 'keep' } })
    if (/apply-template$/.test(url) && sim.zeichne) return json(200, { prompt: await sim.zeichne(JSON.parse(raw) as SimBody) })
    if (/apply-template$/.test(url)) return json(200, { prompt: renderPrompt(JSON.parse(raw) as SimBody, sim.template) })
    if (url === '/v1/models') return json(200, { data: [{ id: sim.model, ...(sim.liste ? { meta: { llamaswap: sim.liste } } : {}) }] })
    if (url !== '/v1/chat/completions') return json(404, {})
    const body = JSON.parse(raw) as SimBody
    const last = text(body.messages.at(-1)?.content)
    const isSide = /\[Harness\] Kritiker-Runde|\[Harness\] Lernspeicher|\[Harness\] Zusammenfassung des Verlaufs/.test(last.slice(Math.max(0, last.lastIndexOf('[Harness] '))))
    const kind = body.max_tokens === 1 ? 'vorwaermen' : isSide ? 'nebenbei' : 'main'
    const roh: SimTurn = kind === 'vorwaermen' ? { content: 'a' } : kind === 'nebenbei' ? sim.side(last) : sim.titel && /^\[Harness\] Gib diesem Chat einen Titel/.test(last) ? { content: `<titel>${sim.titel}</titel>` } : sim.turns.shift() ?? { content: '## Fertig\n- ok' }
    // Mit echter Vorlage: ist das Nachdenken in dieser Runde aus, denkt das Modell auch nicht
    const turn: SimTurn = sim.zeichne && noThink(body) ? { ...roh, reasoning: undefined } : roh
    if (turn.status) return json(turn.status, { error: { message: 'erfundener Fehler' } })
    offen.add(r)
    r.on('close', () => offen.delete(r))
    // Kurz warten: eine eben abgebrochene Anfrage meldet ihr Ende manchmal erst nach der naechsten
    if (sim.zeichne) { for (let i = 0; offen.size > 1 && i < 20; i++) await new Promise((x) => setTimeout(x, 15)); sim.zugleich = Math.max(sim.zugleich, offen.size) }
    const prompt = sim.zeichne ? await sim.zeichne(body) : sim.vorlage ? strataPrompt(body, sim.vorlage) : renderPrompt(body, sim.template)
    const antwortText = async (t: SimTurn, ganz = true): Promise<string> => {
      if (!sim.zeichne) return ganz ? (sim.vorlage ? strataAntwort(t) : generated(body, t)) : (t.reasoning ?? '') + (t.content ?? '')
      const alles = await sim.zeichne(body, t)
      if (!alles.startsWith(prompt)) throw new Error('Antwort setzt die Anfrage nicht fort')
      const letztes = t.content?.trim() || t.reasoning?.trim() || ''
      return ganz ? alles.slice(prompt.length) : alles.slice(prompt.length, alles.lastIndexOf(letztes) + letztes.length)
    }
    const req: SimReq = { label: sim.label, kind, body, prompt, gen: await antwortText(turn) }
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
        if (closed) {
          req.gen = await antwortText(turn.reasoning ? { reasoning: out } : { content: out }, false)
          req.abgebrochen = true
          slot = prompt + req.gen
          return
        }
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

/**
 * Welle 84: Zeichner mit einer echten Chat-Vorlage (test/vorlagen), wie ihn llama-server und Strata nutzen: Angaben der Anfrage als Felder, Werkzeug-
 * Angaben als Objekt. Kann das Jinja-Paket die Werkzeugliste einer Vorlage nicht zeichnen (Muse), steht sie woertlich davor - sie ist ja in jeder
 * Anfrage dieselbe. ende() raeumt den Thread weg.
 */
export async function echteVorlage(vorlage: string): Promise<{ zeichne: NonNullable<KvSim['zeichne']>; ende: () => void }> {
  const v = await oeffneVorlage(vorlage, 300_000)
  let kette: Promise<unknown> = Promise.resolve()
  const zeichne: NonNullable<KvSim['zeichne']> = (b, antwort) => {
    const lies = (m: WireMsg): object => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((c) => ({ ...c, function: { ...c.function, arguments: JSON.parse(c.function.arguments) as object } })) } : m)
    const messages = b.messages.map(lies)
    if (antwort) messages.push({ role: 'assistant', content: antwort.content ?? '', ...(antwort.reasoning ? { reasoning_content: antwort.reasoning } : {}), ...(antwort.calls ? { tool_calls: antwort.calls.map((c, i) => ({ id: `neu_${i}`, type: 'function', function: c })) } : {}) })
    const stufe = b.chat_template_kwargs?.reasoning_effort ?? b.reasoning_effort
    const auftrag = { messages, ...(b.tools ? { tools: b.tools } : {}), add_generation_prompt: !antwort && b.add_generation_prompt !== false, felder: { ...b.chat_template_kwargs, ...(stufe ? { reasoning_effort: stufe } : {}) } }
    const { tools: _t, ...ohne } = auftrag
    const r = kette.then(() => v.zeichne([auftrag as never])).then(async ([t]) => {
      const text = t ?? (b.tools ? (await v.zeichne([ohne as never]))[0] : null)
      if (text === null || text === undefined) throw new Error('Vorlage lehnt die Anfrage ab')
      return t === null && b.tools ? JSON.stringify(b.tools) + text : text
    })
    kette = r.catch(() => undefined)
    return r
  }
  return { zeichne, ende: v.ende }
}
