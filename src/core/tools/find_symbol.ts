// Welle 12c Baustein 7: find_symbol - Definition(en) eines Namens aus der Repo-Karte + Verwendungen (Wortsuche nur in Dateien,
// die den Namen enthalten). Billiger als grep + read_file, weil die Karte inkrementell im Speicher bleibt.
import { isUtf8 } from 'node:buffer'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolContext, ToolDefinition, ToolResult } from '../types'
import { FIND_SYMBOL_TOOL, PRUEFER_DIR } from '../types'
import { getRepoMap } from '../context/repomap'
import { orte, pfadInfo, resolveForWrite, resolveInCwd, toRel } from './paths'
import { hashText } from './hash'
import { stepDiff } from '../step-extra'
import { applyLspTextEdits, symbolColumn, type LspNavHit } from '../lsp/manager'
import { isPrueferPath, PRUEFER_LOCK_MESSAGE } from '../verify/pruefer-guard'

const cut = (t: string, n = 200): string => (t.length > n ? t.slice(0, n - 1) + '…' : t)

export const findSymbolTool: ToolDefinition = {
  name: FIND_SYMBOL_TOOL,
  kind: 'read',
  description:
    'Findet Definition (Datei:Zeile + Signatur) und Verwendungen eines Symbols; auch Klasse.methode / Klasse::methode. Mit path+line genaue Stelle; mit new_name projektweit umbenennen (Sprachserver).',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'z. B. parseConfig, Foo::bar' },
      usages: { type: 'boolean', description: 'Standard true' },
      max_results: { type: 'integer', description: 'Standard 30' },
      path: { type: 'string', description: 'optional: Datei mit der Fundstelle' },
      line: { type: 'integer', description: 'optional: Zeile der Fundstelle' },
      new_name: { type: 'string', description: 'optional: projektweit umbenennen' }
    },
    required: ['name']
  },
  async run(args, ctx) {
    const raw = String(args.name ?? '').trim()
    if (!raw) return { ok: false, output: 'name fehlt.' }
    const newName = typeof args.new_name === 'string' ? args.new_name.trim() : ''
    if (newName) return await runLspRename(raw, newName, args, ctx)
    const max = Math.max(1, Math.min(200, Number(args.max_results ?? 30) || 30))
    // Welle 33 B3: Fundstelle + Sprachserver -> genaue Definition und Verwendungen (Ueberladungen, Methoden gleichen Namens)
    const viaLsp = await lspLookup(raw, args, ctx, max)
    if (viaLsp) return { ok: true, output: viaLsp }
    const map = await getRepoMap(ctx.cwd)
    const defs = map.find(raw)
    const base = raw.split(/::|\.|#/).filter(Boolean).pop() ?? raw
    const out: string[] = []
    if (defs.length) {
      out.push(`Definition${defs.length > 1 ? 'en' : ''} von „${raw}“ (${defs.length}):`)
      for (const d of defs.slice(0, 20)) out.push(`${d.file}:${d.line}: ${cut(d.signature)}  [${d.kind}]`)
      if (defs.length > 20) out.push(`… (${defs.length - 20} weitere)`)
    } else {
      out.push(`Keine Definition von „${raw}“ im Symbolindex (${map.fileCount}${map.truncated ? '+' : ''} Quelldateien).`)
      const sim = map.suggest(base)
      if (sim.length) out.push(`Ähnliche Namen: ${sim.map((s) => `${s.name} (${s.file}:${s.line})`).join(', ')}`)
    }
    // Welle 33 B3: Verwendungen der (ersten) Definition per Sprachserver - nur echte Bezuege, keine gleichnamigen Woerter
    const lspRefs = args.usages !== false && defs.length && ctx.lsp ? await lspReferences(ctx, defs[0].file, defs[0].line, base) : null
    if (lspRefs) {
      out.push(...formatHits(`Verwendungen (Sprachserver ${lspRefs.server})`, lspRefs.hits, max))
    } else if (args.usages !== false && /^[A-Za-z_$~][\w$~]*$/.test(base)) {
      const defLines = new Set(defs.map((d) => `${d.file}:${d.line}`))
      const re = new RegExp(`(?<![\\w$])${base.replace(/\$/g, '\\$')}(?![\\w$])`)
      const hits: string[] = []
      let more = 0
      for (const f of map.filesMentioning(base)) {
        let text: string
        try { text = await readFile(join(ctx.cwd, f), 'utf8') } catch { continue }
        const lines = text.split('\n')
        for (let i = 0; i < lines.length; i++) {
          if (!re.test(lines[i]) || defLines.has(`${f}:${i + 1}`)) continue
          if (hits.length >= max) { more++; continue }
          hits.push(`${f}:${i + 1}: ${cut(lines[i].replace(/\r$/, '').trim())}`)
        }
      }
      out.push(hits.length ? `Verwendungen (${hits.length + more}):` : 'Keine Verwendungen gefunden.')
      out.push(...hits)
      if (more) out.push(`… (${more} weitere, max_results erhöhen oder grep nutzen)`)
    }
    return { ok: true, output: out.join('\n') }
  }
}

function formatHits(title: string, hits: LspNavHit[], max: number): string[] {
  if (!hits.length) return [`${title}: keine.`]
  const out = [`${title} (${hits.length}):`, ...hits.slice(0, max).map((h) => `${h.file}:${h.line}: ${cut(h.text)}`)]
  if (hits.length > max) out.push(`… (${hits.length - max} weitere, max_results erhöhen)`)
  return out
}

async function lspReferences(ctx: ToolContext, file: string, line: number, name: string): Promise<{ server: string; hits: LspNavHit[] } | null> {
  if (!ctx.lsp) return null
  try {
    const abs = resolveInCwd(orte(ctx), file)
    const text = (await readFile(abs, 'utf8')).split('\n')[line - 1] ?? ''
    const col = symbolColumn(text, name)
    if (col < 0) return null
    return await ctx.lsp.references(ctx.cwd, abs, line, col)
  } catch {
    return null
  }
}

/** find_symbol mit path+line: Definition und Verwendungen ueber den Sprachserver; null = kein Server/keine Antwort -> Repo-Karte. */
async function lspLookup(raw: string, args: Record<string, unknown>, ctx: ToolContext, max: number): Promise<string | null> {
  if (!ctx.lsp || typeof args.path !== 'string' || !args.path.trim() || !Number.isInteger(Number(args.line))) return null
  const base = raw.split(/::|\.|#/).filter(Boolean).pop() ?? raw
  const line = Number(args.line)
  try {
    const abs = resolveInCwd(orte(ctx), args.path)
    const text = (await readFile(abs, 'utf8')).split('\n')[line - 1]
    if (text === undefined) return null
    const col = symbolColumn(text, base)
    if (col < 0) return null
    const def = await ctx.lsp.definition(ctx.cwd, abs, line, col)
    if (!def || !def.hits.length) return null
    const out = formatHits(`Definition von „${raw}“ (Sprachserver ${def.server})`, def.hits, 20)
    if (args.usages !== false) {
      const refs = await ctx.lsp.references(ctx.cwd, abs, line, col)
      if (refs) out.push(...formatHits('Verwendungen', refs.hits, max))
    }
    return out.join('\n')
  } catch {
    return null
  }
}

/** Welle 38: Projektweite Umbenennung per Sprachserver (textDocument/rename). */
async function runLspRename(raw: string, newName: string, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  if (!/^[A-Za-z_$][\w$]*$/.test(newName)) {
    return { ok: false, output: `Ungültiger neuer Symbolname „${newName}“ (nur einfacher Bezeichner erlaubt).` }
  }
  const base = raw.split(/::|\.|#/).filter(Boolean).pop() ?? raw
  if (newName === base) return { ok: false, output: `„${base}“ heißt bereits „${newName}“.` }
  if (!ctx.lsp) return { ok: false, output: 'Sprachserver (LSP) nicht verfügbar – nutze grep + edit_file/multi_edit zum Umbenennen.' }

  const map = await getRepoMap(ctx.cwd)
  let abs: string
  let relFile: string
  let line: number
  const hasPath = typeof args.path === 'string' && args.path.trim() !== ''
  const hasLine = Number.isInteger(Number(args.line)) && Number(args.line) >= 1
  if (hasPath) {
    abs = resolveForWrite(orte(ctx), String(args.path))
    if (isPrueferPath(ctx.cwd, abs)) return { ok: false, output: PRUEFER_LOCK_MESSAGE }
    relFile = toRel(orte(ctx), abs)
    if (hasLine) {
      line = Number(args.line)
    } else {
      const defs = map.find(raw).filter((d) => d.file === relFile)
      if (defs.length === 1) line = defs[0]!.line
      else {
        const fileLines = (await readFile(abs, 'utf8')).split('\n')
        const matchingLines: number[] = []
        fileLines.forEach((l, i) => { if (symbolColumn(l, base) >= 0) matchingLines.push(i + 1) })
        if (matchingLines.length === 0) return { ok: false, output: `„${base}“ steht nicht in ${relFile}.` }
        if (matchingLines.length > 1) return { ok: false, output: `„${base}“ kommt in ${relFile} mehrfach vor (Zeilen ${matchingLines.slice(0, 8).join(', ')}) – übergib line.` }
        line = matchingLines[0]!
      }
    }
  } else {
    const defs = map.find(raw)
    if (!defs.length) return { ok: false, output: `Keine eindeutige Definition von „${raw}“ im Symbolindex – übergib path und line der Stelle.` }
    if (defs.length > 1) {
      return { ok: false, output: `Mehrere Definitionen von „${raw}“ (${defs.slice(0, 6).map((d) => `${d.file}:${d.line}`).join(', ')}) – übergib path und line zur Auswahl.` }
    }
    relFile = defs[0]!.file
    abs = resolveForWrite(orte(ctx), relFile)
    if (isPrueferPath(ctx.cwd, abs)) return { ok: false, output: PRUEFER_LOCK_MESSAGE }
    line = defs[0]!.line
  }

  let srcLines: string[]
  try { srcLines = (await readFile(abs, 'utf8')).split('\n') } catch { return { ok: false, output: `Datei nicht lesbar: ${relFile}` } }
  const lineText = srcLines[line - 1]
  if (lineText === undefined) return { ok: false, output: `Ungültige Zeile ${line} in ${relFile} (${srcLines.length} Zeilen).` }
  const col = symbolColumn(lineText, base)
  if (col < 0) return { ok: false, output: `„${base}“ steht nicht in ${relFile}:${line}.` }

  const relatedAbs = map.filesMentioning(base).map((f) => join(ctx.cwd, f))
  const res = await ctx.lsp.rename(ctx.cwd, abs, line, col, newName, relatedAbs)
  if (!res || !res.files.length) {
    const srv = ctx.lsp.serverName(abs)
    return {
      ok: false,
      output: srv
        ? `Sprachserver (${srv}) lieferte keine Umbenennung für „${raw}“ in ${relFile}:${line} – nutze edit_file/multi_edit.`
        : `Kein Sprachserver für ${relFile} installiert – nutze grep + edit_file/multi_edit.`
    }
  }

  const locked = res.files.filter((f) => isPrueferPath(ctx.cwd, f.abs))
  const editable = res.files.filter((f) => !isPrueferPath(ctx.cwd, f.abs))
  if (!editable.length) return { ok: false, output: PRUEFER_LOCK_MESSAGE }
  // Welle 74: der Sprachserver nennt auch Stellen in anderen Ordnern - geschrieben wird nur, wo Forge aendern darf (alles oder nichts)
  for (const f of editable) {
    const z = pfadInfo(orte(ctx), f.abs, 'aendern')
    if (!z.ok) return { ok: false, output: `Nichts umbenannt – ${toRel(orte(ctx), f.abs)} wäre auch zu ändern: ${z.message}` }
  }

  const planned: { abs: string; rel: string; before: string; after: string; count: number }[] = []
  for (const f of editable) {
    let before: string
    try {
      // Welle 86: Der Sprachserver rechnet mit UTF-8 - eine anders gespeicherte Datei wuerde beim Zurueckschreiben beschaedigt
      const buf = await readFile(f.abs)
      if (!isUtf8(buf)) return { ok: false, output: `Nichts umbenannt – ${f.rel} wäre auch zu ändern: Datei ist nicht UTF-8. Nichts geändert.` }
      before = buf.toString('utf8')
    } catch { return { ok: false, output: `Datei nicht lesbar: ${f.rel}` } }
    const applied = applyLspTextEdits(before, f.edits)
    if (!applied) return { ok: false, output: `Überlappende LSP-Änderungen in ${f.rel} – nichts geschrieben.` }
    if (applied.text !== before) planned.push({ abs: f.abs, rel: f.rel, before, after: applied.text, count: applied.count })
  }
  if (!planned.length) return { ok: true, output: `Keine Änderungen nötig für „${base}“ → „${newName}“.` }

  if (ctx.prepareFileWrites) {
    const err = await ctx.prepareFileWrites(planned.map((p) => p.abs))
    if (err) return { ok: false, output: err }
  }

  let totalEdits = 0
  for (const p of planned) {
    await writeFile(p.abs, p.after, 'utf8')
    ctx.readCache?.set(p.abs, hashText(p.after))
    totalEdits += p.count
  }

  const out = [
    `umbenannt (${res.server}): „${base}“ → „${newName}“ (${totalEdits} Stelle${totalEdits === 1 ? '' : 'n'} in ${planned.length} Datei${planned.length === 1 ? '' : 'en'})`,
    ...planned.slice(0, 40).map((p) => `- ${p.rel}: ${p.count} Stelle${p.count === 1 ? '' : 'n'}`)
  ]
  if (planned.length > 40) out.push(`… (+${planned.length - 40} weitere Dateien)`)
  if (locked.length) out.push(`Hinweis: ${PRUEFER_DIR}/ ist schreibgeschützt und blieb unverändert.`)
  const diffs = planned.slice(0, 20).flatMap((p) => stepDiff(p.rel, p.before, p.after) ?? []) // Welle 74: nur Anzeige
  return { ok: true, output: out.join('\n'), changedPaths: planned.map((p) => p.abs), ...(diffs.length ? { extra: { diffs } } : {}) }
}
