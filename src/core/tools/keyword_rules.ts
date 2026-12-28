// keyword_rules: Das Modell versteht die Stichwort-Struktur und legt auf Wunsch des Benutzers eigene Stichwoerter an.
// list/test lesen nur (auch im Plan-Modus), add/update/remove aendern die Einstellungen -> Freigabe in manual UND accept_edits.
import type { CustomKeywordRule, EditPreview, ToolDefinition } from '../types'
import { RULES, compileCustomRules, customLabel, matchRules } from '../prompts/directive-patterns'
import { KEYWORD_EFFECTS } from '../keyword-rules'

export const KEYWORD_RULES_TOOL = 'keyword_rules'

function ownLine(r: CustomKeywordRule): string {
  const eff = r.effect && r.effect !== 'none' ? `, Wirkung: ${r.effect}` : ''
  return `- ${r.id}${r.enabled === false ? ' (aus)' : ''}: Muster "${r.pattern}"${r.regex ? ' (Regex)' : ''}, Name "${customLabel(r)}"${eff} → Hinweis: ${r.note}`
}

/** Lesbare Kurzfassung einer Regel (Freigabe-Vorschau / Tool-Ausgabe). */
export function describeKeywordCall(args: Record<string, unknown>): string {
  const a = String(args.action ?? '')
  const parts: string[] = []
  if (args.id) parts.push(`id ${String(args.id)}`)
  if (args.pattern !== undefined) parts.push(`wenn du „${String(args.pattern)}“ schreibst${args.regex ? ' (Regex)' : ''}`)
  if (args.name !== undefined) parts.push(`Name „${String(args.name)}“`)
  if (args.note !== undefined) parts.push(`Hinweis ans Modell: „${String(args.note)}“`)
  if (args.effect !== undefined && args.effect !== 'none') parts.push(`Wirkung: ${String(args.effect)}`)
  const what = a === 'add' ? 'Neues Stichwort' : a === 'update' ? 'Stichwort ändern' : a === 'remove' ? 'Stichwort entfernen' : a
  return `${what}: ${parts.join(', ')}`
}

export const keywordRulesTool: ToolDefinition = {
  name: KEYWORD_RULES_TOOL,
  kind: 'write',
  readActions: ['list', 'test'],
  askInAcceptEdits: true,
  description:
    'Stichwörter: Muster in Benutzer-Nachrichten (Text, * = beliebig, oder regex) -> Hinweis note + effect an dich. ' +
    'Aktionen: list, test (sentence), add (pattern, note, name?, effect?, regex?), update (id + Felder), remove (id). ' +
    'add NUR auf Bitte des Benutzers („leg ein Stichwort an“), vorher list/test.',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'test', 'add', 'update', 'remove'] },
      sentence: { type: 'string', description: 'test: Beispielsatz' },
      id: { type: 'string', description: 'update/remove: id aus list' },
      pattern: { type: 'string', description: 'z. B. "deploy*"' },
      name: { type: 'string', description: 'Chip-Name, leer = Muster' },
      note: { type: 'string', description: 'Was du tun sollst, wenn es greift' },
      effect: { type: 'string', enum: KEYWORD_EFFECTS },
      regex: { type: 'boolean', description: 'pattern ist RegEx' },
      enabled: { type: 'boolean', description: 'update: an/aus' }
    },
    required: ['action']
  },
  async run(args, ctx) {
    const action = String(args.action ?? '')
    const api = ctx.keywords
    if (!api) return { ok: false, output: 'keyword_rules: Stichwörter sind in diesem Lauf nicht verfügbar.' }
    try {
      switch (action) {
        case 'list': {
          const builtin = RULES.map((r) => {
            const eff = r.effects?.length ? r.effects.join('+') : 'Hinweis'
            return `- ${r.id} „${r.label}“ z. B. „${r.examples[0] ?? ''}“ → ${eff}`
          })
          const own = api.list()
          return {
            ok: true,
            output: `Eingebaute Stichwörter (${builtin.length}, nicht änderbar):\n${builtin.join('\n')}\n\nEigene Stichwörter (${own.length}):\n${own.length ? own.map(ownLine).join('\n') : '(keine)'}`
          }
        }
        case 'test': {
          const s = String(args.sentence ?? '').trim()
          if (!s) return { ok: false, output: 'keyword_rules test: sentence fehlt.' }
          const hits = matchRules(s).map((h) => `- eingebaut ${h.rule.id} „${h.label}“`)
          const own = compileCustomRules(api.list()).filter((c) => c.re?.test(s)).map((c) => `- eigenes ${c.rule.id} „${customLabel(c.rule)}“ → ${c.rule.note}`)
          const all = [...hits, ...own]
          return { ok: true, output: all.length ? `Bei „${s}“ greifen:\n${all.join('\n')}` : `Bei „${s}“ greift kein Stichwort.` }
        }
        case 'add': {
          const r = api.add({ pattern: String(args.pattern ?? ''), note: String(args.note ?? ''), label: args.name !== undefined ? String(args.name) : undefined, effect: args.effect as CustomKeywordRule['effect'], regex: !!args.regex })
          return { ok: true, output: `Stichwort angelegt (sofort aktiv, sichtbar unter Einstellungen → Verhalten → Stichwörter):\n${ownLine(r)}` }
        }
        case 'update': {
          const id = String(args.id ?? '')
          const patch: Partial<Omit<CustomKeywordRule, 'id'>> = {}
          if (args.pattern !== undefined) patch.pattern = String(args.pattern)
          if (args.note !== undefined) patch.note = String(args.note)
          if (args.name !== undefined) patch.label = String(args.name)
          if (args.effect !== undefined) patch.effect = args.effect as CustomKeywordRule['effect']
          if (args.regex !== undefined) patch.regex = !!args.regex
          if (args.enabled !== undefined) patch.enabled = !!args.enabled
          const r = api.update(id, patch)
          return { ok: true, output: `Stichwort geändert:\n${ownLine(r)}` }
        }
        case 'remove': {
          const r = api.remove(String(args.id ?? ''))
          return { ok: true, output: `Stichwort entfernt: ${r.id} („${customLabel(r)}“)` }
        }
        default:
          return { ok: false, output: 'keyword_rules: action muss list, test, add, update oder remove sein.' }
      }
    } catch (e) {
      return { ok: false, output: `keyword_rules ${action}: ${(e as Error).message}` }
    }
  }
}

/** Freigabe-Vorschau (Diff-Ansicht): alte Regel -> neue Regel, lesbar fuer den Benutzer. */
export function keywordPermissionPreview(args: Record<string, unknown>, api: { list(): CustomKeywordRule[] } | undefined): EditPreview {
  const action = String(args.action ?? '')
  let old: CustomKeywordRule | undefined
  try { old = args.id ? api?.list().find((r) => r.id === String(args.id)) : undefined } catch { old = undefined }
  const oldText = old ? ownLine(old) : ''
  let newText = ''
  if (action === 'add') newText = describeKeywordCall(args)
  else if (action === 'update') newText = old ? ownLine({ ...old, ...(args.pattern !== undefined ? { pattern: String(args.pattern) } : {}), ...(args.name !== undefined ? { label: String(args.name) } : {}), ...(args.note !== undefined ? { note: String(args.note) } : {}), ...(args.effect !== undefined ? { effect: args.effect as CustomKeywordRule['effect'] } : {}), ...(args.regex !== undefined ? { regex: !!args.regex } : {}), ...(args.enabled !== undefined ? { enabled: !!args.enabled } : {}) }) : describeKeywordCall(args)
  return { path: 'Einstellungen → Verhalten → Stichwörter', exists: action !== 'add', startLine: 1, endLine: oldText ? 1 : 0, oldText, newText, truncated: false }
}
