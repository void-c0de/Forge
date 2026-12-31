// use_skill (Welle 6, Agent CORE-B): liefert die Anleitung eines Skills (SKILL.md) an das Modell.
import type { ToolDefinition } from '../types'
import { normalizeSkillName } from '../skills/store'

export const useSkillTool: ToolDefinition = {
  name: 'use_skill',
  kind: 'read',
  ganzeZeilen: true, // Welle 87: lange Absaetze der Anleitung kommen ganz an
  description:
    'Lädt die Schritt-Anleitung eines Skills aus der Liste im Systemprompt.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Skill-Name' } },
    required: ['name']
  },
  async run(args, ctx) {
    if (!ctx.skills) return { ok: false, output: 'use_skill: keine Skills verfügbar.' }
    const raw = typeof args.name === 'string' ? args.name : ''
    const name = normalizeSkillName(raw)
    const known = (): string[] => {
      try {
        return ctx.skills!.list(ctx.cwd).map((s) => s.name)
      } catch {
        return []
      }
    }
    if (!name) {
      const names = known()
      return {
        ok: false,
        output: `use_skill: Parameter "name" fehlt oder ist ungültig ("${raw}"). ${names.length ? `Bekannte Skills: ${names.join(', ')}` : 'Es sind keine Skills angelegt.'}`
      }
    }
    let content: string | null = null
    try {
      content = ctx.skills.read(name, ctx.cwd)
    } catch (e) {
      return { ok: false, output: `use_skill: Skill "${name}" konnte nicht gelesen werden: ${(e as Error).message}` }
    }
    if (content === null) {
      const names = known()
      const hint = names.length
        ? `Bekannte Skills: ${names.join(', ')}`
        : 'Es sind keine Skills angelegt (anlegen unter Gedächtnis → Quellen → Skills).'
      return { ok: false, output: `use_skill: Unbekannter Skill "${name}". ${hint}` }
    }
    const body = content.trim() || '(Dieser Skill hat noch keine Anleitung – die SKILL.md enthält nur den Kopf.)'
    return { ok: true, output: `# Skill: ${name}\n\n${body}` }
  }
}
