// Welle 10: http_request (GET/POST, Header, JSON-Formatierung, Fehler) - ohne echtes Netz (lokaler http-Server)
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { httpRequestTool, formatHttpBody } from '../src/core/tools/http_request'
import type { ToolContext } from '../src/core/types'

let srv: Server
let base = ''
let lastReq: { method?: string; url?: string; headers: Record<string, unknown>; body: string } = { headers: {}, body: '' }
beforeAll(async () => {
  srv = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      lastReq = { method: req.method, url: req.url, headers: req.headers, body }
      if (req.url === '/json') { res.writeHead(200, { 'content-type': 'application/json', 'x-ratelimit-remaining': '41' }); res.end('{"a":1,"b":[1,2]}'); return }
      if (req.url === '/echo') { res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ got: body, ct: req.headers['content-type'] })); return }
      if (req.url === '/fail') { res.writeHead(500, { 'content-type': 'text/plain' }); res.end('kaputt'); return }
      if (req.url === '/bin') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(Buffer.from([0, 1, 2, 3])); return }
      res.writeHead(404); res.end('nicht da')
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const a = srv.address() as { port: number }
  base = `http://127.0.0.1:${a.port}`
})
afterAll(() => new Promise<void>((r) => srv.close(() => r())))
const ctx = (): ToolContext => ({ cwd: '/', commandTimeoutSec: 5, maxOutputLines: 50, verifyCommand: null, signal: new AbortController().signal, web: { searxngUrl: 'http://127.0.0.1:1', searchResults: 3, fetchMaxChars: 5000, fetchTimeoutSec: 5 } })

describe('http_request', () => {
  it('GET: Status, Ratelimit-Header, JSON formatiert', async () => {
    const r = await httpRequestTool.run({ url: `${base}/json` }, ctx())
    expect(r.ok).toBe(true)
    expect(r.output).toContain('Status: 200')
    expect(r.output).toContain('x-ratelimit-remaining: 41')
    expect(r.output).toContain('"b": [\n    1,\n    2\n  ]')
  })
  it('POST mit json: Content-Type gesetzt, Body angekommen, eigene Header', async () => {
    const r = await httpRequestTool.run({ url: `${base}/echo`, method: 'post', json: { x: 1 }, headers: { Authorization: 'Bearer t' } }, ctx())
    expect(r.ok).toBe(true)
    expect(lastReq.method).toBe('POST')
    expect(lastReq.headers.authorization).toBe('Bearer t')
    expect(lastReq.body).toBe('{"x":1}')
    expect(r.output).toContain('"ct": "application/json"')
  })
  it('HTTP 500 -> ok:false mit Body; Binär nicht angezeigt; GET mit Body abgelehnt; ungültige URL', async () => {
    const r = await httpRequestTool.run({ url: `${base}/fail` }, ctx())
    expect(r.ok).toBe(false)
    expect(r.output).toContain('HTTP 500')
    expect(r.output).toContain('kaputt')
    const b = await httpRequestTool.run({ url: `${base}/bin` }, ctx())
    expect(b.output).toContain('Binärdaten')
    expect((await httpRequestTool.run({ url: `${base}/json`, body: 'x' }, ctx())).ok).toBe(false)
    expect((await httpRequestTool.run({ url: 'ftp://x' }, ctx())).ok).toBe(false)
  })
  it('formatHttpBody kürzt und erkennt JSON ohne Content-Type', () => {
    const f = formatHttpBody('{"k":"v"}', '', 1000)
    expect(f.kind).toBe('json')
    expect(formatHttpBody('x'.repeat(50), 'text/plain', 10)).toMatchObject({ truncated: true, kind: 'text' })
  })
})
