// Welle 6 - Skills-Ordner (Agent CORE-B). Implementierung in store.ts (listSkills, readSkill, parseSkillHead, EXAMPLE_SKILL).
// Vertrag: src/core/types.ts (SkillInfo, SkillsApi). Kein Electron-Import.
import type { RunOptions } from '../types'
import { skillsPromptBlock as blockFromList } from './store'

export {
  parseSkillHead, listSkills, readSkill, truncateSkill, ensureExampleSkill, projectSkillsDir, normalizeSkillName,
  EXAMPLE_SKILL, EXAMPLE_SKILL_NAME, SKILL_MAX_CHARS, SKILL_NAME_RE, SKILLS_PROMPT_MAX
} from './store'
export type { SkillHead } from './store'

/** Block fuer den Systemprompt: "Verfuegbare Skills (use_skill <name>): ...". '' = keine Skills. Darf nie werfen. */
export function skillsPromptBlock(opts: Pick<RunOptions, 'skills' | 'cwd'>): string {
  try {
    if (!opts?.skills) return ''
    return blockFromList(opts.skills.list(opts.cwd ?? ''))
  } catch {
    return ''
  }
}
