// Welle 6 (Agent CORE-B): SkillsApi fuer runs.ts (global %APPDATA%\Forge\skills + <cwd>\.forge\skills) und IPC SKILLS_*.
import { ipcMain, shell } from 'electron'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { SkillsApi } from '../core/types'
import { dataDir } from './settings'
import { estimateTokens } from '../core/context/tokens'
import { pathStartsWith } from '../core/platform'
import { listProjects } from './sessions'
import { ensureExampleSkill, listSkills, projectSkillsDir, readSkill } from '../core/skills/store'
import { leseSkillZahlen, skillVersionen, skillZurueck, zaehleSkill } from '../core/skills/lernen'

/** Globaler Skills-Ordner: %APPDATA%\Forge\skills (wird bei Bedarf angelegt). */
export function skillsGlobalDir(): string {
  return join(dataDir(), 'skills')
}

/** Welle 92: Zaehler je Skill (nur Zahlen; Schluessel = Pfad der SKILL.md) im Datenordner. */
export function skillZahlenDatei(): string {
  return join(dataDir(), 'skill-zahlen.json')
}
/** Welle 92: so viele fruehere Fassungen nennt die Liste hoechstens je Skill (die uebrigen bleiben im Ordner liegen). */
const VERSIONEN_ANZEIGE = 20

export const skillsApi: SkillsApi = {
  list(cwd) {
    try {
      return listSkills(skillsGlobalDir(), cwd ?? '')
    } catch {
      return []
    }
  },
  read(name, cwd, maxChars) {
    try {
      return readSkill(name, skillsGlobalDir(), cwd ?? '', maxChars)
    } catch {
      return null
    }
  },
  zaehle(name, cwd, was) {
    try {
      const s = listSkills(skillsGlobalDir(), cwd ?? '').find((x) => x.name === name)
      if (s) zaehleSkill(skillZahlenDatei(), s.path, was)
    } catch {
      // nur Zahlen
    }
  }
}

const CwdSchema = z.object({ cwd: z.string().optional() })

/** Von main/ipc.ts aufgerufen: SKILLS_LIST / SKILLS_READ / SKILLS_OPEN_FOLDER. */
export function registerSkillsIpc(): void {
  ipcMain.handle(IPC.SKILLS_LIST, (_e, o: unknown) => {
    const { cwd } = CwdSchema.parse(o ?? {})
    // Welle 74: Laenge der Anleitung nur fuer die Anzeige; die Liste im Prompt (skillsApi) bleibt unveraendert
    // Welle 92: dazu Zaehler und fruehere Fassungen (nur fuer die Anzeige, einmal beim Oeffnen der Seite gelesen)
    const zahlen = leseSkillZahlen(skillZahlenDatei())
    return skillsApi.list(cwd ?? '').map((s) => {
      const versionen = skillVersionen(s.path).slice(0, VERSIONEN_ANZEIGE)
      const mehr = { ...(zahlen[s.path] ? { zahlen: zahlen[s.path] } : {}), ...(versionen.length ? { versionen } : {}) }
      try { return { ...s, ...mehr, tokens: estimateTokens(readFileSync(s.path, 'utf8')) } } catch { return { ...s, ...mehr } }
    })
  })

  // Welle 92: Ruecknahme nur auf Klick des Benutzers - der jetzige Stand bleibt vorher als Fassung liegen (umkehrbar)
  ipcMain.handle(IPC.SKILLS_ZURUECK, (_e, o: unknown) => {
    const { name, scope, cwd, version } = z.object({ name: z.string().min(1), scope: z.enum(['global', 'project']), cwd: z.string().optional(), version: z.string().min(1).max(80) }).parse(o)
    const s = skillsApi.list(cwd ?? '').find((x) => x.name === name && x.scope === scope)
    if (!s) throw new Error(`Den Skill „${name}“ gibt es nicht mehr.`)
    return skillZurueck(s.path, version)
  })

  ipcMain.handle(IPC.SKILLS_READ, (_e, o: unknown) => {
    const { name, cwd } = z.object({ name: z.string().min(1), cwd: z.string().optional() }).parse(o)
    return skillsApi.read(name, cwd ?? '')
  })

  ipcMain.handle(IPC.SKILLS_OPEN_FOLDER, async (_e, o: unknown) => {
    const { scope, cwd } = z.object({ scope: z.enum(['global', 'project']), cwd: z.string().optional() }).parse(o)
    let dir: string
    if (scope === 'global') {
      dir = skillsGlobalDir()
      mkdirSync(dir, { recursive: true })
      // Beim ersten Oeffnen liegt ein deutsches Beispiel bereit, damit das Format sofort sichtbar ist.
      ensureExampleSkill(dir)
    } else {
      if (!cwd) throw new Error('Kein Projekt geöffnet – Projekt-Skills brauchen einen Projektordner.')
      // Nur innerhalb bekannter Projekte anlegen/oeffnen (cwd kommt ungeprueft aus dem Renderer; wie FILE_OPEN_EXTERNAL in ipc.ts)
      const known = listProjects().some((root) => pathStartsWith(cwd, root)) // Windows: Gross/Klein egal, Linux exakt
      if (!known) throw new Error('Pfad gehört zu keinem bekannten Projekt')
      dir = projectSkillsDir(cwd)
      mkdirSync(dir, { recursive: true })
    }
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
  })
}
