import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolDefinition } from '../types'
import { gesperrtUnter, gleicherOrt } from '../ordner'
import { echtesFs, orte, resolveInCwd, toRel } from './paths'

export const DEFAULT_IGNORE = ['node_modules', '.git', 'out', 'dist', 'target', '__pycache__', '.venv']

export function globToRegex(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*'
        i++
        if (glob[i + 1] === '/') i++
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if ('.+^$()[]{}|\\'.includes(c)) re += '\\' + c
    else re += c
  }
  return new RegExp('(^|/)' + re + '$')
}

export const listFilesTool: ToolDefinition = {
  name: 'list_files',
  kind: 'read',
  description:
    'Dateibaum (ohne node_modules, .git, out, dist, target, __pycache__, .venv).',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Standard .' },
      depth: { type: 'integer', description: 'Standard 2, max 4' },
      glob: { type: 'string', description: 'z. B. *.ts' }
    }
  },
  async run(args, ctx) {
    const root = resolveInCwd(orte(ctx), args.path as string | undefined)
    const depth = Math.min(4, Math.max(1, Number(args.depth ?? 2) || 2))
    const glob = typeof args.glob === 'string' && args.glob ? globToRegex(args.glob) : null
    const out: string[] = []
    let truncated = false
    const sperren = gesperrtUnter(orte(ctx), root, echtesFs)
    const walk = async (dir: string, level: number): Promise<void> => {
      if (truncated) return
      let entries
      try {
        entries = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      for (const e of entries) {
        if (DEFAULT_IGNORE.includes(e.name)) continue
        const abs = join(dir, e.name)
        if (sperren.some((s) => gleicherOrt(s, abs))) continue
        const rel = toRel(orte(ctx), abs)
        if (e.isDirectory()) {
          if (!glob) out.push(rel + '/')
          if (level < depth) await walk(abs, level + 1)
        } else if (!glob || glob.test(rel)) out.push(rel)
        if (out.length >= ctx.maxOutputLines) {
          truncated = true
          return
        }
      }
    }
    await walk(root, 1)
    if (truncated) out.push(`… (abgeschnitten bei ${ctx.maxOutputLines} Eintraegen)`)
    return { ok: true, output: out.length ? out.join('\n') : '(leer)' }
  }
}
