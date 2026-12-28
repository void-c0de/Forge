// Welle 72: Ein-Slot-Server fuer Tests (kein Modell): rechnet Anfragen strikt nacheinander und haelt genau EINEN Prompt samt erzeugter
// Antwort - wie llama-server mit --parallel 1. Je Anfrage zaehlt er, wie viel neu eingelesen werden muss (4 Zeichen = 1 Token) und wie
// viel davon er frueher schon einmal gelesen hatte (again = vergeudet). Mit slots: true sichert/laedt er den Platz (--slot-save-path).
import http from 'node:http'

export interface PlatzTurn { content?: string; reasoning?: string; toolCalls?: { name: string; arguments: Record<string, unknown> }[] }
export interface PlatzRec {
  kind: string
  body: Record<string, unknown>
  total: number
  /** neu einzulesen */
  fresh: number
  /** davon frueher schon einmal gelesen */
  again: number
  aborted: boolean
  at: number
}
export interface PlatzOpts {
  model: string
  slots?: boolean
  script: (body: Record<string, unknown>, kind: string) => PlatzTurn
  classify: (body: Record<string, unknown>) => string
  /** Dauer der Antwort je Art (ms) */
  genMs?: (kind: string) => number
  /** So lange rechnet der Server nach einem Abbruch noch weiter (ms). */
  nachlaufMs?: () => number
}
export interface Platz { url: string; recs: PlatzRec[]; close: () => Promise<void> }

const tok = (n: number): number => Math.ceil(n / 4)
const common = (a: string, b: string): number => { const n = Math.min(a.length, b.length); let i = 0; while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i }
const callText = (l?: { name: string; arguments: unknown }[]): string => (l ?? []).map((c) => `<tool_call>${c.name} ${typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments)}</tool_call>`).join('')

/** Qwen-artige Vorlage (Werkzeuge vorne im System-Block, Denktext bleibt im Verlauf). */
export function renderPrompt(body: Record<string, unknown>): string {
  const msgs = (body.messages ?? []) as { role: string; content?: unknown; reasoning_content?: string; tool_calls?: { function: { name: string; arguments: unknown } }[] }[]
  const out = [`${String(body.model)}|${JSON.stringify((body.chat_template_kwargs as { reasoning_effort?: string } | undefined)?.reasoning_effort ?? '')}\n`]
  for (const m of msgs) {
    const c = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
    if (m.role === 'system') out.push(`<system>${JSON.stringify(body.tools ?? null)}\n${c}\n`)
    else if (m.role === 'assistant') out.push(`<assistant><think>${m.reasoning_content ?? ''}</think>${c}${callText(m.tool_calls?.map((t) => t.function))}\n`)
    else out.push(`<${m.role}>${c}\n`)
  }
  return out.join('') + '<assistant>'
}

export async function startPlatz(o: PlatzOpts): Promise<Platz> {
  const recs: PlatzRec[] = []
  const seen: string[] = []
  const saved = new Map<string, string>()
  let slot = ''
  let busy = false
  let chain: Promise<void> = Promise.resolve()
  const cmd = `llama-server -m erfunden.gguf -c 98304 --parallel 1${o.slots ? ' --slot-save-path /tmp/erfundene-slots' : ''}`
  const srv = http.createServer((req, res) => {
    void (async () => {
      const url = req.url ?? '/'
      const json = (s: number, x: unknown): void => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(x)) }
      if (req.method === 'GET') {
        if (url === '/v1/models') return json(200, { data: [{ id: o.model }] })
        if (url.endsWith('/props')) return json(200, { default_generation_settings: { n_ctx: 98304 }, chat_template_caps: { supports_preserve_reasoning: true } })
        if (url === '/running') return json(200, { running: [{ model: o.model, state: 'ready', cmd, ttl: 1800 }] })
        if (url.endsWith('/slots')) return json(200, [{ id: 0, is_processing: busy }])
        return json(url.endsWith('/health') ? 200 : 404, {})
      }
      let raw = ''
      req.setEncoding('utf8') // Umlaute an der Grenze zweier Pakete nicht zerreissen (saehe sonst wie ein geaenderter Prompt aus)
      for await (const ch of req) raw += ch
      const body = JSON.parse(raw || '{}') as Record<string, unknown>
      if (url.endsWith('/apply-template')) return json(200, { prompt: renderPrompt(body) })
      const sl = /slots\/0\?action=(save|restore)$/.exec(url)
      if (sl && o.slots) {
        const f = String(body.filename)
        if (sl[1] === 'save') { saved.set(f, slot); return json(200, { n_saved: tok(slot.length) }) }
        if (!saved.has(f)) return json(400, {})
        slot = saved.get(f)!
        return json(200, { n_restored: tok(slot.length) })
      }
      if (url !== '/v1/chat/completions') return json(404, {})
      let gone = false
      res.on('close', () => { if (!res.writableEnded) gone = true })
      chain = chain.then(async () => {
        if (gone) return
        busy = true
        const kind = o.classify(body)
        const prompt = renderPrompt(body)
        const hit = common(slot, prompt)
        const best = seen.reduce((n, s) => Math.max(n, common(s, prompt)), hit)
        const rec: PlatzRec = { kind, body, total: tok(prompt.length), fresh: tok(prompt.length - hit), again: tok(best - hit), aborted: false, at: Date.now() }
        recs.push(rec)
        const one = body.max_tokens === 1
        const turn = one ? { content: '.' } : o.script(body, kind)
        for (let t = one && !o.nachlaufMs ? 0 : o.genMs?.(kind) ?? 0; t > 0 && !gone; t -= 5) await new Promise((r) => setTimeout(r, 5))
        slot = prompt
        if (gone) { for (let t = o.nachlaufMs?.() ?? 0; t > 0; t -= 5) await new Promise((r) => setTimeout(r, 5)); rec.aborted = true; seen.push(slot); busy = false; return }
        if (!one) slot += `<think>${turn.reasoning ?? ''}</think>${turn.content ?? ''}${callText(turn.toolCalls)}`
        seen.push(slot)
        const usage = { prompt_tokens: rec.total, completion_tokens: 5 }
        const timings = { cache_n: rec.total - rec.fresh, prompt_n: rec.fresh, prompt_ms: 1, predicted_n: 5, predicted_ms: 5 }
        const tc = turn.toolCalls?.map((c, k) => ({ index: k, id: `c${recs.length}_${k}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } }))
        const finish = tc?.length ? 'tool_calls' : 'stop'
        busy = false
        if (body.stream === false) return json(200, { choices: [{ message: { role: 'assistant', content: turn.content ?? '', ...(tc ? { tool_calls: tc } : {}) }, finish_reason: finish }], usage, timings })
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        const d = (x: unknown): void => void res.write(`data: ${JSON.stringify(x)}\n\n`)
        if (turn.reasoning) d({ choices: [{ delta: { reasoning_content: turn.reasoning } }] })
        if (turn.content) d({ choices: [{ delta: { content: turn.content } }] })
        if (tc) d({ choices: [{ delta: { tool_calls: tc } }] })
        d({ choices: [{ delta: {}, finish_reason: finish }], usage, timings })
        res.end('data: [DONE]\n\n')
      }).catch(() => { busy = false; try { json(500, {}) } catch { /* schon beantwortet */ } })
    })()
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const port = (srv.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}`, recs, close: () => new Promise<void>((r) => { srv.closeAllConnections?.(); srv.close(() => r()) }) }
}
