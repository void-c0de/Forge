// Welle 33 B3: erfundener Mini-Sprachserver fuer Tests (JSON-RPC ueber stdio). Kennt nur erfundene Regeln:
// Zeilen mit FEHLER_X -> Fehler, Zeilen mit WARNUNG_X -> Warnung, Zeilen mit IMPORT_X -> Umgebungsfehler (reportMissingImports).
// Welle 89: Zeilen mit NUTZT_Y -> Fehler, solange keine Zeile DEFINIERT_Y enthaelt.
// definition: "function <wort>" in einer offenen Datei; references: alle anderen Vorkommen des Wortes.
const docs = new Map()
// Welle 34: Zeile KONFIG_X -> Fehler mit Startargumenten, initializationOptions und Einstellungen (JSON), um die Uebergabe zu pruefen
const seen = { argv: process.argv.slice(2), init: null, settings: null }
let buf = Buffer.alloc(0)
const send = (m) => {
  const b = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...m }), 'utf8')
  process.stdout.write(`Content-Length: ${b.length}\r\n\r\n`)
  process.stdout.write(b)
}
const wordAt = (text, pos) => {
  const line = text.split('\n')[pos.line] || ''
  let s = pos.character
  let e = pos.character
  while (s > 0 && /\w/.test(line[s - 1])) s--
  while (e < line.length && /\w/.test(line[e])) e++
  return line.slice(s, e)
}
const publish = (uri) => {
  const lines = docs.get(uri).split('\n')
  const diagnostics = []
  lines.forEach((l, i) => {
    const at = (w) => ({ start: { line: i, character: l.indexOf(w) }, end: { line: i, character: l.indexOf(w) + w.length } })
    if (l.includes('FEHLER_X')) diagnostics.push({ range: at('FEHLER_X'), severity: 1, message: 'erfundener Typfehler: FEHLER_X ist kein Wert', source: 'fake' })
    if (l.includes('WARNUNG_X')) diagnostics.push({ range: at('WARNUNG_X'), severity: 2, message: 'erfundene Warnung' })
    if (l.includes('KONFIG_X')) diagnostics.push({ range: at('KONFIG_X'), severity: 1, message: 'KONFIG ' + JSON.stringify(seen) })
    if (l.includes('IMPORT_X')) diagnostics.push({ range: at('IMPORT_X'), severity: 1, code: 'reportMissingImports', message: 'Import fehlt (Umgebung)' })
    // Welle 89: Fehler, der von einer ANDEREN Zeile abhaengt - NUTZT_Y ist nur ohne eine Zeile mit DEFINIERT_Y ein Fehler
    if (l.includes('NUTZT_Y') && !lines.some((x) => x.includes('DEFINIERT_Y'))) diagnostics.push({ range: at('NUTZT_Y'), severity: 1, message: 'erfundener Fehler: NUTZT_Y ist nicht definiert', source: 'fake' })
  })
  setTimeout(() => send({ method: 'textDocument/publishDiagnostics', params: { uri, diagnostics } }), 20)
}
const handle = (m) => {
  if (m.method === 'workspace/didChangeConfiguration') { seen.settings = m.params.settings; return }
  if (m.method === 'initialize') seen.init = m.params.initializationOptions
  if (m.method === 'initialize') return send({ id: m.id, result: { capabilities: { textDocumentSync: 1, definitionProvider: true, referencesProvider: true, renameProvider: true } } })
  if (m.method === 'shutdown') return send({ id: m.id, result: null })
  if (m.method === 'exit') return process.exit(0)
  if (m.method === 'textDocument/didOpen') { docs.set(m.params.textDocument.uri, m.params.textDocument.text); return publish(m.params.textDocument.uri) }
  if (m.method === 'textDocument/didChange') { docs.set(m.params.textDocument.uri, m.params.contentChanges[0].text); return publish(m.params.textDocument.uri) }
  if (m.method === 'textDocument/definition' || m.method === 'textDocument/references') {
    const word = wordAt(docs.get(m.params.textDocument.uri) || '', m.params.position)
    const out = []
    for (const [uri, text] of docs) {
      text.split('\n').forEach((l, i) => {
        const isDef = new RegExp(`function ${word}\\b`).test(l)
        const c = l.search(new RegExp(`\\b${word}\\b`))
        if (c < 0) return
        if (m.method === 'textDocument/definition' ? isDef : !isDef) out.push({ uri, range: { start: { line: i, character: c }, end: { line: i, character: c + word.length } } })
      })
    }
    return send({ id: m.id, result: out })
  }
  if (m.method === 'textDocument/rename') {
    const word = wordAt(docs.get(m.params.textDocument.uri) || '', m.params.position)
    if (!word) return send({ id: m.id, result: null })
    const changes = {}
    const re = new RegExp(`\\b${word}\\b`, 'g')
    for (const [uri, text] of docs) {
      const edits = []
      text.split('\n').forEach((l, i) => {
        re.lastIndex = 0
        let match
        while ((match = re.exec(l)) !== null) {
          edits.push({
            range: { start: { line: i, character: match.index }, end: { line: i, character: match.index + word.length } },
            newText: m.params.newName
          })
        }
      })
      if (edits.length) changes[uri] = edits
    }
    return send({ id: m.id, result: { changes } })
  }
  if (m.id !== undefined) send({ id: m.id, result: null })
}
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk])
  for (;;) {
    const sep = buf.indexOf('\r\n\r\n')
    if (sep < 0) return
    const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, sep).toString())[1])
    if (buf.length < sep + 4 + len) return
    const body = buf.subarray(sep + 4, sep + 4 + len).toString('utf8')
    buf = buf.subarray(sep + 4 + len)
    handle(JSON.parse(body))
  }
})
