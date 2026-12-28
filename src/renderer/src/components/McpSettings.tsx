// Welle 43: Einstellungsabschnitt „MCP“ – externe Werkzeuge über Model Context Protocol (stdio + Streamable HTTP) anbinden.
import { Button } from './ui/Button'
import { Switch } from './ui/Switch'
import React, { useState } from 'react'
import type { McpServerConfig, McpServerStatus, McpTransport, Settings } from '../../../core/types'
import { getApi } from '../state/api'
import { errText, toast } from '../state/store'
import { listeWeg } from '../state/einstellungen'

function parseKeyValues(text: string): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    const colon = line.indexOf(':')
    const sep = eq > 0 && (colon < 0 || eq < colon) ? eq : colon
    if (sep <= 0) continue
    const k = line.slice(0, sep).trim()
    const v = line.slice(sep + 1).trim()
    if (k) out[k] = v
  }
  return Object.keys(out).length ? out : undefined
}

function parseArgsLine(raw: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) { out.push(cur); cur = '' }
    } else {
      cur += ch
    }
  }
  if (cur) out.push(cur)
  return out
}

function formatArgsLine(args?: string[]): string {
  if (!args?.length) return ''
  return args.map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ')
}

function makeId(name: string, existing: McpServerConfig[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'mcp'
  let id = base
  let n = 2
  const used = new Set(existing.map((s) => s.id))
  while (used.has(id)) id = `${base}-${n++}`
  return id
}

export default function McpSettings({
  draft,
  onChange
}: {
  draft: NonNullable<Settings['mcp']>
  onChange: (patch: Partial<NonNullable<Settings['mcp']>>) => void
}): React.JSX.Element {
  const servers = draft.servers ?? []
  const [neu, setNeu] = useState(false)
  const [name, setName] = useState('')
  const [transport, setTransport] = useState<McpTransport>('stdio')
  const [command, setCommand] = useState('')
  const [argsText, setArgsText] = useState('')
  const [envText, setEnvText] = useState('')
  const [url, setUrl] = useState('')
  const [headersText, setHeadersText] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, McpServerStatus>>({})

  const addServer = (): void => {
    const cleanName = name.trim()
    if (!cleanName) {
      toast('Bitte einen Namen für den MCP-Server eingeben (z. B. sqlite oder playwright).', 'error')
      return
    }
    if (transport === 'stdio' && !command.trim()) {
      toast('Bitte einen Startbefehl angeben (z. B. npx oder uvx).', 'error')
      return
    }
    if (transport === 'http' && !/^https?:\/\//i.test(url.trim())) {
      toast('Bitte eine gültige http://- oder https://-URL angeben.', 'error')
      return
    }
    const entry: McpServerConfig = {
      id: makeId(cleanName, servers),
      name: cleanName,
      enabled: true,
      transport,
      ...(transport === 'stdio'
        ? {
            command: command.trim(),
            args: parseArgsLine(argsText),
            ...(parseKeyValues(envText) ? { env: parseKeyValues(envText) } : {})
          }
        : {
            url: url.trim(),
            ...(parseKeyValues(headersText) ? { headers: parseKeyValues(headersText) } : {})
          }),
      ...(readOnly ? { readOnly: true } : {})
    }
    onChange({ servers: [...servers, entry] })
    setName('')
    setCommand('')
    setArgsText('')
    setEnvText('')
    setUrl('')
    setHeadersText('')
    setReadOnly(false)
    setNeu(false)
    toast(`„${cleanName}“ hinzugefügt`, 'success')
  }

  const toggleServer = (id: string, enabled: boolean): void => {
    onChange({ servers: servers.map((s) => (s.id === id ? { ...s, enabled } : s)) })
  }

  const toggleReadOnly = (id: string, ro: boolean): void => {
    onChange({ servers: servers.map((s) => (s.id === id ? { ...s, readOnly: ro } : s)) })
  }

  const removeServer = (id: string): void => {
    const i = servers.findIndex((s) => s.id === id)
    listeWeg('mcp.servers', i, `MCP-Server „${servers[i]?.name}“ entfernt`)
  }

  const testServer = async (cfg: McpServerConfig): Promise<void> => {
    const mcpApi = getApi().mcp
    if (!mcpApi) {
      toast('MCP-Test ist in dieser Umgebung nicht verfügbar.', 'error')
      return
    }
    setTestingId(cfg.id)
    try {
      const res = await mcpApi.test(cfg)
      setTestResults((prev) => ({ ...prev, [cfg.id]: res }))
    } catch (e) {
      setTestResults((prev) => ({
        ...prev,
        [cfg.id]: { id: cfg.id, name: cfg.name, ok: false, transport: cfg.transport, tools: [], resources: [], error: errText(e) }
      }))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <>
      <label className="wahlzeile"><Switch checked={draft.enabled !== false} onChange={(v) => onChange({ enabled: v })} /><span>MCP benutzen<small>Ist keiner eingetragen oder an, kostet es nichts.</small></span></label>
      <div className="field">

        <div className="ks-list">
          {servers.length === 0 && <div className="ks-empty muted">Noch keiner eingetragen.</div>}
          {servers.map((s) => {
            const tr = testResults[s.id]
            const detail = s.transport === 'http'
              ? `HTTP · ${s.url ?? ''}${s.headers ? ` (${Object.keys(s.headers).length} Header)` : ''}`
              : `stdio · ${s.command ?? ''} ${formatArgsLine(s.args)}`.trim() + (s.env ? ` (${Object.keys(s.env).length} Env)` : '')
            return (
              <div key={s.id} className="ks-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div className="ks-main">
                    <label className="check-row" style={{ gap: 8 }}>
                      <Switch checked={s.enabled !== false} onChange={(v) => toggleServer(s.id, v)} />
                      <span className="ks-name">{s.name}</span>
                      <span className="muted small mono">({s.id})</span>
                    </label>
                    <div className="ks-meta muted small mono">{detail}</div>
                  </div>
                  <div className="ks-actions" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label className="check-row small" title="Alle Werkzeuge dieses Servers gelten als lesend (auch ohne Rückfrage)">
                      <input type="checkbox" checked={s.readOnly === true} onChange={(e) => toggleReadOnly(s.id, e.target.checked)} />
                      <span>Nur lesen</span>
                    </label>
                    <button type="button" className="btn small-btn" disabled={testingId === s.id} onClick={() => void testServer(s)}>
                      {testingId === s.id ? 'Prüft …' : 'Prüfen'}
                    </button>
                    <button type="button" className="btn small-btn" onClick={() => removeServer(s.id)}>Entfernen</button>
                  </div>
                </div>
                {tr && (
                  <div className={`small ${tr.ok ? 'muted' : 'err'}`} style={{ paddingLeft: 24 }}>
                    {tr.ok
                      ? `Verbunden${tr.serverInfo ? ` (${tr.serverInfo})` : ''}: ${tr.tools.length} ${tr.tools.length === 1 ? 'Werkzeug' : 'Werkzeuge'}${tr.tools.length ? ` [${tr.tools.slice(0, 8).map((t) => t.name).join(', ')}${tr.tools.length > 8 ? ', …' : ''}]` : ''}${tr.resources.length ? `, ${tr.resources.length} Ressource(n)` : ''}`
                      : `${tr.error ?? 'Verbindung fehlgeschlagen'}`}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {!neu && <div className="acts"><Button small icon="plus" onClick={() => setNeu(true)}>Server hinzufügen</Button></div>}
      {neu && <div className="mcp-neu">
      <div className="row2">
        <label className="field">
          <span className="field-label">Name</span>
          <input value={name} placeholder="zum Beispiel sqlite" onChange={(e) => setName(e.target.value)} spellCheck={false} />
          <p className="hint">So spricht das Modell den Server an.</p>
        </label>
        <label className="field">
          <span className="field-label">Verbindungsart</span>
          <select value={transport} onChange={(e) => setTransport(e.target.value as McpTransport)}>
            <option value="stdio">Programm auf diesem PC starten (stdio)</option>
            <option value="http">Laufenden Server ansprechen (HTTP)</option>
          </select>
          <p className="hint">Die meisten laufen auf diesem PC.</p>
        </label>
      </div>

      {transport === 'stdio' ? (
        <>
          <div className="row2">
            <label className="field">
              <span className="field-label">Befehl</span>
              <input value={command} placeholder="z. B. npx, uvx, node, python" onChange={(e) => setCommand(e.target.value)} spellCheck={false} />
              <p className="hint">Name des Programms oder ganzer Pfad.</p>
            </label>
            <label className="field">
              <span className="field-label">Zusätze zum Befehl</span>
              <input value={argsText} placeholder='z. B. -y @modelcontextprotocol/server-memory' onChange={(e) => setArgsText(e.target.value)} spellCheck={false} />
              <p className="hint">Durch Leerzeichen getrennt; Pfade mit Leerzeichen in &quot;Anführungszeichen&quot; setzen.</p>
            </label>
          </div>
          <label className="field">
            <span className="field-label">Eigene Werte, je Zeile NAME=WERT</span>
            <textarea rows={2} value={envText} placeholder={'API_TOKEN=...\nDB_PATH=C:\\daten\\test.db'} onChange={(e) => setEnvText(e.target.value)} spellCheck={false} />
            <p className="hint">Bekommt nur dieser Server, bleibt auf diesem PC.</p>
          </label>
        </>
      ) : (
        <>
          <label className="field">
            <span className="field-label">Adresse</span>
            <input value={url} placeholder="http://127.0.0.1:3001/mcp" onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
            <p className="hint">Unter dieser Adresse muss der Server schon laufen.</p>
          </label>
          <label className="field">
            <span className="field-label">Kopfzeilen, je Zeile Name: Wert</span>
            <textarea rows={2} value={headersText} placeholder="Authorization: Bearer ..." onChange={(e) => setHeadersText(e.target.value)} spellCheck={false} />
            <p className="hint">Nur wenn der Server eine Anmeldung will.</p>
          </label>
        </>
      )}

      <div className="field">
        <label className="check-row">
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} />
          <span>Liest nur, darf ohne Rückfrage</span>
        </label>
        <p className="hint">Nur ankreuzen, wenn der Server sicher nichts ändert oder löscht.</p>
      </div>

      <div className="acts">
        <Button small kind="primary" onClick={addServer}>Hinzufügen</Button>
        <Button small onClick={() => setNeu(false)}>Abbrechen</Button>
      </div>
      </div>}
    </>
  )
}
