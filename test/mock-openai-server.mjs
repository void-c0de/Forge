// Mock-OpenAI-Server (SPEC 7). Nur 127.0.0.1. Niemals ein echtes Modell.
import http from 'node:http'
import { readFileSync } from 'node:fs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function renderTextToolCalls(calls) {
  return calls
    .map((c) => {
      const params = Object.entries(c.arguments ?? {})
        .map(([k, v]) => `<parameter=${k}>\n${typeof v === 'string' ? v : JSON.stringify(v)}\n</parameter>`)
        .join('\n')
      return `<tool_call>\n<function=${c.name}>\n${params}\n</function>\n</tool_call>`
    })
    .join('\n')
}

function* deltasFor(turn) {
  const text =
    turn.textToolCalls && turn.toolCalls
      ? (turn.content ? turn.content + '\n' : '') + renderTextToolCalls(turn.toolCalls)
      : (turn.content ?? '')
  if (turn.reasoning) {
    for (let i = 0; i < turn.reasoning.length; i += 8) yield { reasoning_content: turn.reasoning.slice(i, i + 8) }
  }
  for (let i = 0; i < text.length; i += 8) yield { content: text.slice(i, i + 8) }
  if (turn.toolCalls && !turn.textToolCalls) {
    for (let index = 0; index < turn.toolCalls.length; index++) {
      const c = turn.toolCalls[index]
      const args = typeof c.rawArguments === 'string' ? c.rawArguments : JSON.stringify(c.arguments ?? {})
      const mid = Math.floor(args.length / 2)
      yield {
        tool_calls: [{ index, id: `call_mock_${index}`, type: 'function', function: { name: c.name, arguments: args.slice(0, mid) } }]
      }
      yield { tool_calls: [{ index, function: { arguments: args.slice(mid) } }] }
    }
  }
}

/** Prompt so, wie ein Chat-Template ihn rendert: Template-Schalter + System + Tools + uebrige Nachrichten (fuer den KV-Cache-Mock). */
function renderedPrompt(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : []
  const sys = msgs[0]?.role === 'system' ? JSON.stringify(msgs[0]) : ''
  const rest = (sys ? msgs.slice(1) : msgs).map((m) => JSON.stringify(m)).join('\n')
  return `${body.model ?? ''}|${body.chat_template_kwargs?.reasoning_effort ?? ''}\n${sys}\n${JSON.stringify(body.tools ?? null)}\n${rest}`
}

/**
 * Welle 20: Chat-Vorlage wie Qwen (Jinja) mit Denkbloecken: Assistent-Nachrichten NACH der letzten Benutzer-Nachricht bekommen
 * "<think>\n…\n</think>\n\n" (leer ohne reasoning_content), davor keinen. Tool-Ergebnisse stehen als <tool_response> im user-Block,
 * zaehlen aber nicht als Benutzer-Nachricht. Kommt eine neue Benutzer-Nachricht dazu, aendert sich der Prompt mitten im Verlauf.
 */
function renderThinkTemplate(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : []
  let lastQuery = -1
  msgs.forEach((m, i) => { if (m && m.role === 'user') lastQuery = i })
  const out = [`${body.model ?? ''}|${body.chat_template_kwargs?.reasoning_effort ?? ''}\n`]
  msgs.forEach((m, i) => {
    const c = contentText(m.content)
    if (m.role === 'system') out.push(`<|im_start|>system\n${c}\n${JSON.stringify(body.tools ?? null)}<|im_end|>\n`)
    else if (m.role === 'tool') out.push(`<|im_start|>user\n<tool_response>\n${c}\n</tool_response><|im_end|>\n`)
    else if (m.role === 'assistant') {
      const think = i > lastQuery ? `<think>\n${m.reasoning_content ?? ''}\n</think>\n\n` : ''
      out.push(`<|im_start|>assistant\n${think}${c}${m.tool_calls ? JSON.stringify(m.tool_calls.map((t) => t.function)) : ''}<|im_end|>\n`)
    } else out.push(`<|im_start|>${m.role}\n${c}<|im_end|>\n`)
  })
  out.push(`<|im_start|>assistant\n${body.chat_template_kwargs?.enable_thinking === false ? '<think>\n\n</think>\n\n' : ''}`)
  return out.join('')
}

/** Welle 31: content als String oder Array ([{type:'text'}, {type:'image_url'}]) -> Text (Teile verbunden, Bilder als <bild n>). */
export function contentText(c) {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  let n = 0
  return c.map((p) => (p && p.type === 'text' ? String(p.text ?? '') : p && p.type === 'image_url' ? `<bild ${++n}>` : '')).join('\n')
}
/** Welle 31: Zahl der Bilder in einer Nachricht. */
export function imageCount(c) {
  return Array.isArray(c) ? c.filter((p) => p && p.type === 'image_url').length : 0
}

/** Welle 31: Qwen 4 (llama.cpp) kennt nur low/high/xhigh/none; kwargs-Stufe muss dazu passen, "none" nie in den kwargs. */
const QWEN4_LEVELS = ['low', 'high', 'xhigh', 'none']
function qwen4EffortOk(body) {
  const top = body.reasoning_effort
  const kw = body.chat_template_kwargs?.reasoning_effort
  if (top !== undefined && !QWEN4_LEVELS.includes(top)) return false
  if (kw !== undefined && (!QWEN4_LEVELS.includes(kw) || kw === 'none')) return false
  return true
}

function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

/**
 * KV-Cache wie llama.cpp mit --parallel 1 (ein Platz, ohne --cache-ram): wiederverwendet wird das gemeinsame Praefix mit dem
 * zuletzt verarbeiteten Prompt. 4 Zeichen = 1 Token. turn.timings: eigene Werte (false = keine timings senden),
 * turn.cacheDrop: Engine verwirft den Cache (cache_n = 0), turn.loadMs: Modell "laedt" vorher so lange (erstes Token spaeter).
 * turn.thinkTemplate (Welle 20): Prompt wie eine Qwen-Vorlage mit Denkbloecken rendern (renderThinkTemplate).
 */
function kvTimings(state, body, turn, completionTokens) {
  const text = turn.thinkTemplate ? renderThinkTemplate(body) : renderedPrompt(body)
  const common = turn.cacheDrop ? 0 : commonPrefix(state.lastPrompt, text)
  // Welle 20 (thinkTemplate): der Cache-Platz enthaelt danach auch die erzeugte Antwort (Denkblock + Text + Tool-Aufrufe)
  state.lastPrompt = turn.thinkTemplate
    ? text + (body.chat_template_kwargs?.enable_thinking === false ? '' : `<think>\n${turn.reasoning ?? ''}\n</think>\n\n`) + (turn.content ?? '') + (turn.toolCalls ? JSON.stringify(turn.toolCalls.map((t) => ({ name: t.name, arguments: JSON.stringify(t.arguments ?? {}) }))) : '')
    : text
  const total = Math.ceil(text.length / 4)
  const cache_n = Math.min(total, Math.floor(common / 4))
  const prompt_n = Math.max(1, total - cache_n)
  return { cache_n, prompt_n, prompt_ms: Math.round(prompt_n * 0.25 * 10) / 10, predicted_n: completionTokens, predicted_ms: completionTokens * 20 }
}

/**
 * @param {object[]} script  MockTurn[]
 * @param {number} port      0 = freier Port
 */
export async function startMockServer(script = [], port = 0) {
  const turns = [...script]
  const requests = []
  const kv = { lastPrompt: '' }
  // Welle 27: Engine-Endpunkte (llama-swap /running mit cmd, apply-template, Slot sichern/laden) - per setEngine einschaltbar
  let engine = {}
  const engineRequests = []
  const propsRequests = []
  const savedSlots = new Map()
  const readBody = async (r) => {
    let raw = ''
    for await (const chunk of r) raw += chunk
    try { return JSON.parse(raw) } catch { return {} }
  }
  const server = http.createServer(async (req, res) => {
    const url = req.url ?? '/'
    const json = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(obj))
    }
    if (req.method === 'GET' && url === '/v1/models') return json(200, { data: [{ id: 'Qwen3.8-27B-lokal' }, { id: 'mock-2' }] })
    if (req.method === 'GET' && (url === '/props' || /^\/upstream\/[^/]+\/props$/.test(url))) {
      if (url !== '/props' && !engine.upstream) return json(404, { error: 'not found' })
      // Welle 31: modalities wie llama.cpp (vision true/false), nur wenn engine.vision gesetzt ist
      // Welle 32: Anfragen mitschreiben (welche Modell-ID), Verzoegerung (Modell laedt) und chat_template_caps.supports_preserve_reasoning
      propsRequests.push({ url, at: Date.now() })
      if (engine.propsDelayMs) await new Promise((r) => setTimeout(r, engine.propsDelayMs))
      return json(200, { default_generation_settings: { n_ctx: 98304 }, ...(engine.arch ? { 'general.architecture': engine.arch } : {}), ...(typeof engine.vision === 'boolean' ? { modalities: { vision: engine.vision, audio: false } } : {}), ...(typeof engine.preserveReasoning === 'boolean' ? { chat_template_caps: { supports_preserve_reasoning: engine.preserveReasoning, supports_tool_calls: true } } : {}) })
    }
    if (req.method === 'GET' && url === '/running') {
      engineRequests.push({ url, method: 'GET' })
      if (!engine.running) return json(404, { error: 'not found' })
      // Welle 30: running darf eine Funktion sein (Zustand je Abfrage, z. B. erst "starting", dann "ready")
      return json(200, typeof engine.running === 'function' ? engine.running() : engine.running)
    }
    // Welle 30: GET /slots bzw. /upstream/<m>/slots (nur lesend) - Liste der Slots mit is_processing/id_task/n_prompt_tokens_processed
    if (req.method === 'GET' && (url === '/slots' || /^\/upstream\/[^/]+\/slots$/.test(url))) {
      engineRequests.push({ url, method: 'GET' })
      if (!engine.slotsList) return json(404, { error: 'not found' })
      return json(200, typeof engine.slotsList === 'function' ? engine.slotsList() : engine.slotsList)
    }
    if (req.method === 'POST' && /^(?:\/upstream\/[^/]+)?\/apply-template$/.test(url)) {
      const body = await readBody(req)
      engineRequests.push({ url, method: 'POST', body })
      if (!engine.applyTemplate || (engine.applyTemplate === 'direct' && url.startsWith('/upstream'))) return json(404, { error: 'not found' })
      // Welle 31: Qwen 4 wie llama.cpp - unbekannte Denkstufe (medium) wird mit 400 abgelehnt
      if (engine.qwen4Strict && !qwen4EffortOk(body)) return json(400, { error: { code: 400, message: `Invalid reasoning_effort: ${body.reasoning_effort}`, type: 'invalid_request_error' } })
      const effort = body.chat_template_kwargs?.reasoning_effort ?? (engine.qwen4Strict ? body.reasoning_effort ?? '' : '')
      const msgs = Array.isArray(body.messages) ? body.messages : []
      const parts = msgs.map((m) => `<|${m.role}|>${contentText(m.content)}${m.tool_calls ? JSON.stringify(m.tool_calls) : ''}`)
      // effortEarly: Denkstufe vor dem Systemprompt (wie Qwen-Templates), sonst ganz am Ende; rerender: Runde N kein Praefix von N+1
      const head = engine.effortEarly ? `[effort:${effort}]` : ''
      const tail = engine.effortEarly ? '' : `[effort:${effort}]`
      const rr = engine.rerender ? `#${msgs.length}#` : ''
      return json(200, { prompt: `${rr}${head}${parts.join('\n')}${tail}` })
    }
    if (req.method === 'POST' && /^(?:\/upstream\/[^/]+)?\/slots\/0\?action=(save|restore)$/.test(url)) {
      const body = await readBody(req)
      const action = /action=(save|restore)/.exec(url)[1]
      engineRequests.push({ url, method: 'POST', body, action })
      if (!engine.slots) return json(404, { error: 'not found' })
      if (action === 'save') {
        savedSlots.set(body.filename, kv.lastPrompt)
        return json(200, { id_slot: 0, filename: body.filename, n_saved: Math.ceil(kv.lastPrompt.length / 4) })
      }
      if (!savedSlots.has(body.filename)) return json(400, { error: 'file not found' })
      if (!engine.restoreBroken) kv.lastPrompt = savedSlots.get(body.filename)
      return json(200, { id_slot: 0, filename: body.filename, n_restored: Math.ceil(kv.lastPrompt.length / 4) })
    }
    if (req.method === 'POST' && url === '/v1/chat/completions') {
      if (!/^Bearer\s+\S+/.test(req.headers.authorization ?? '')) return json(401, { error: 'unauthorized' })
      let raw = ''
      for await (const chunk of req) raw += chunk
      let body = {}
      try {
        body = JSON.parse(raw)
      } catch {
        /* leer */
      }
      // Welle 31: Qwen 4 wie llama.cpp - "medium" (oder enable_thinking statt "none") ist dort keine gueltige Stufe -> 400, vor dem Skript
      if (engine.qwen4Strict && !qwen4EffortOk(body)) {
        requests.push({ body, headers: req.headers, at: Date.now(), turn: undefined })
        return json(400, { error: { code: 400, message: `Invalid reasoning_effort: ${body.reasoning_effort} (allowed: low, high, xhigh, none)`, type: 'invalid_request_error' } })
      }
      const turn = turns.shift()
      // Welle 31: Bilder je Anfrage zaehlen (content-Array), Text-Teile verbunden fuer Tests
      const images = (Array.isArray(body.messages) ? body.messages : []).reduce((n, m) => n + imageCount(m?.content), 0)
      requests.push({ body, headers: req.headers, at: Date.now(), turn, images })
      if (!turn) return json(500, { error: 'mock script exhausted' })
      if (turn.status && turn.status !== 200) return json(turn.status, turn.errorBody ?? { error: `mock status ${turn.status}` })
      // Welle 18b: Chat-Vorlage wie Qwen3 (Jinja) - ohne Benutzer-Nachricht wirft sie, llama.cpp antwortet mit HTTP 500
      if (turn.requireUser && !(Array.isArray(body.messages) && body.messages.some((m) => m && m.role === 'user'))) {
        return json(500, { error: { code: 500, message: 'No user query found in messages.', type: 'server_error' } })
      }
      if (turn.delayMs) await sleep(turn.delayMs)
      const finishRaw = turn.finishReason ?? (turn.toolCalls && !turn.textToolCalls ? 'tool_calls' : 'stop')
      const finish = finishRaw === 'none' ? null : finishRaw // Welle 13c: Stream ohne finish_reason (aber mit [DONE])
      // Welle 13b: prompt_tokens wie ein echter Server (gerenderter Prompt, 4 Zeichen = 1 Token) - Forge rechnet die Anzeige damit
      const usage = turn.usage ?? { prompt_tokens: Math.ceil(renderedPrompt(body).length / 4), completion_tokens: 20 }
      const kvt = kvTimings(kv, body, turn, usage.completion_tokens)
      const timings = turn.timings === false ? null : { ...kvt, ...(turn.timings ?? {}) }
      const fullUsage = { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens }
      if (turn.cachedTokensInUsage) fullUsage.prompt_tokens_details = { cached_tokens: kvt.cache_n }
      if (turn.loadMs) await sleep(turn.loadMs)
      const id = 'chatcmpl-mock'
      if (body.stream === false) {
        const message = {
          role: 'assistant',
          content: turn.textToolCalls && turn.toolCalls ? renderTextToolCalls(turn.toolCalls) : (turn.content ?? '')
        }
        if (turn.reasoning) message.reasoning_content = turn.reasoning
        if (turn.toolCalls && !turn.textToolCalls) {
          message.tool_calls = turn.toolCalls.map((c, i) => ({
            id: `call_mock_${i}`,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) }
          }))
        }
        return json(200, { id, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage: fullUsage, ...(timings ? { timings } : {}) })
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`)
      let closed = false
      req.on('close', () => (closed = true))
      res.on('close', () => (closed = true))
      // Welle 13b: haengen, bis der Client abbricht (Watchdog-Tests)
      const hang = async () => { while (!closed) await sleep(10) }
      // stallMs: nach dem Antwort-Kopf so lange gar nichts senden (-1 = bis der Client abbricht)
      if (turn.stallMs) {
        if (turn.stallMs < 0) return hang()
        await sleep(turn.stallMs)
      }
      // progress: Einlese-Fortschritt wie llama.cpp mit return_progress ([verarbeitet, gesamt, cache], je progressDelayMs Abstand)
      for (const [processed, total, cache] of turn.progress ?? []) {
        if (closed) return
        // genau wie llama.cpp (server-task.cpp, to_json_oaicompat_chat): Fortschritts-Chunks tragen delta {role, content:null}
        if (body.return_progress) send({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: null }, finish_reason: null }], prompt_progress: { total, cache: cache ?? 0, processed, time_ms: 1 } })
        await sleep(turn.progressDelayMs ?? 5)
      }
      if (turn.hangAfterProgress) return hang()
      for (const delta of deltasFor(turn)) {
        if (closed) return
        send({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: null }] })
        await sleep(turn.chunkDelayMs ?? 2 + Math.floor(Math.random() * 4)) // chunkDelayMs: langsames Streamen (Live-Schritt sichtbar)
      }
      if (closed) return
      // Fehler mitten im Stream: als data-Chunk ({"error":...}) oder als llama.cpp-Ereignis "error: {...}"
      if (turn.errorChunk) {
        if (turn.errorChunk.asEvent) res.write(`error: ${JSON.stringify({ code: turn.errorChunk.code ?? 500, message: turn.errorChunk.message, type: 'server_error' })}\n\n`)
        else send({ error: { code: turn.errorChunk.code ?? 500, message: turn.errorChunk.message, type: 'server_error' } })
        res.end()
        return
      }
      if (turn.hangAfterTokens) return hang()
      if (turn.noEnd) { res.end(); return } // Verbindung endet ohne finish_reason und ohne [DONE]
      // llama.cpp: timings stehen im Schlusschunk (mit finish_reason)
      send({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: finish }], ...(timings ? { timings } : {}) })
      send({ id, object: 'chat.completion.chunk', choices: [], usage: fullUsage })
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    json(404, { error: 'not found' })
  })
  const boundPort = await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server.address().port))
  })
  return {
    url: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    requests,
    push: (...t) => turns.push(...t),
    setEngine: (e) => { engine = e ?? {} },
    engineRequests,
    propsRequests,
    remaining: () => turns.length,
    close: () => new Promise((r) => server.close(() => r()))
  }
}

// CLI: node test/mock-openai-server.mjs [fixture-name]  -> Port 18080
const isCli = process.argv[1] && /mock-openai-server\.mjs$/.test(process.argv[1].replace(/\\/g, '/'))
if (isCli) {
  const name = process.argv[2] ?? 'simple'
  let script = []
  try {
    script = JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
  } catch (e) {
    console.error('Fixture nicht ladbar:', e.message)
  }
  const mock = await startMockServer(script, 18080)
  console.log(`Mock-OpenAI-Server auf ${mock.url} (Fixture: ${name}, ${script.length} Turns). Strg+C beendet.`)
}
