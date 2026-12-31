// use_skill (Welle 6, Agent CORE-B): liefert die Anleitung eines Skills (SKILL.md) an das Modell.
// Welle 90: nennt die Beilagen im Skill-Ordner; ein Name mit Schraegstrich ("<skill>/<Pfad>") laedt eine davon (kein neuer Parameter).
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { ToolDefinition } from '../types'
import { normalizeSkillName } from '../skills/store'
import { SKILL_KOPF } from '../skills/wieder'

/** So viele Beilagen nennt die Liste hoechstens, so tief sucht sie, so gross darf eine geladene Beilage sein. */
const BEILAGEN_MAX = 40
const BEILAGEN_TIEFE = 4
const BEILAGE_MAX_BYTES = 400_000

/** Dateien im Skill-Ordner ausser der SKILL.md, mit "/" und sortiert. Versteckte Eintraege und Verknuepfungen fehlen. Wirft nie. */
export function skillBeilagen(dir: string): string[] {
  const out: string[] = []
  const geh = (rel: string, tiefe: number): void => {
    if (out.length > BEILAGEN_MAX * 5) return
    let eintraege: import('node:fs').Dirent[] = []
    try { eintraege = readdirSync(join(dir, rel), { withFileTypes: true }) } catch { return }
    for (const e of eintraege.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const pfad = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) { if (tiefe < BEILAGEN_TIEFE) geh(pfad, tiefe + 1) } else if (e.isFile() && pfad !== 'SKILL.md') out.push(pfad)
    }
  }
  geh('', 1)
  return out
}

function beilagenListe(name: string, dir: string): string {
  const alle = skillBeilagen(dir)
  if (!alle.length) return ''
  const mehr = alle.length > BEILAGEN_MAX ? `\n- … und ${alle.length - BEILAGEN_MAX} weitere` : ''
  return `Beilagen in diesem Skill (Ordner ${dir}) – laden mit use_skill name="${name}/<Pfad>":\n${alle.slice(0, BEILAGEN_MAX).map((b) => `- ${b}`).join('\n')}${mehr}`
}

/** Liegt ziel in dir (nach Aufloesen von "..", absoluten Pfaden und Verknuepfungen)? */
function imOrdner(dir: string, ziel: string): boolean {
  const drin = (a: string, b: string): boolean => {
    const r = relative(a, b)
    return !!r && !r.startsWith('..') && !isAbsolute(r)
  }
  if (!drin(dir, ziel)) return false
  try { return drin(realpathSync.native(dir), realpathSync.native(ziel)) } catch { return true } // gibt es nicht: der Aufrufer meldet "nicht gefunden"
}

function ladeBeilage(name: string, dir: string, pfad: string): { ok: boolean; output: string } {
  const liste = beilagenListe(name, dir)
  const dazu = liste ? `\n\n${liste}` : ` Der Skill "${name}" hat keine Beilagen.`
  const ziel = resolve(dir, pfad)
  if (!imOrdner(dir, ziel)) return { ok: false, output: `use_skill: „${pfad}“ liegt nicht im Ordner des Skills "${name}".${dazu}` }
  const rel = relative(dir, ziel).replace(/\\/g, '/')
  try {
    const st = statSync(ziel)
    if (!st.isFile()) return { ok: false, output: `use_skill: „${rel}“ ist keine Datei.${dazu}` }
    if (st.size > BEILAGE_MAX_BYTES) return { ok: false, output: `use_skill: „${rel}“ ist zu groß zum Laden (${st.size} Bytes, höchstens ${BEILAGE_MAX_BYTES}). Die Datei liegt unter ${ziel}.` }
    const roh = readFileSync(ziel)
    if (roh.subarray(0, 8000).includes(0)) return { ok: false, output: `use_skill: „${rel}“ ist keine Textdatei. Die Datei liegt unter ${ziel}.` }
    return { ok: true, output: `${SKILL_KOPF}${name}/${rel}\n\n${roh.toString('utf8').replace(/^\uFEFF/, '').trim()}` }
  } catch {
    return { ok: false, output: `use_skill: Beilage „${rel}“ gibt es im Skill "${name}" nicht.${dazu}` }
  }
}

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
    // Welle 90: "<skill>/<Pfad>" = eine Beilage dieses Skills (auch mit "\" geschrieben)
    const teile = raw.trim().replace(/\\/g, '/')
    const schnitt = teile.indexOf('/')
    const name = normalizeSkillName(schnitt < 0 ? raw : teile.slice(0, schnitt))
    const beilage = schnitt < 0 ? '' : teile.slice(schnitt + 1)
    const ordner = (): string => {
      try {
        const info = ctx.skills!.list(ctx.cwd).find((s) => s.name === name)
        return info?.path ? dirname(info.path) : ''
      } catch {
        return ''
      }
    }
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
    const dir = ordner()
    if (beilage && dir) return ladeBeilage(name, dir, beilage)
    const body = content.trim() || '(Dieser Skill hat noch keine Anleitung – die SKILL.md enthält nur den Kopf.)'
    const liste = dir ? beilagenListe(name, dir) : ''
    return { ok: true, output: `${SKILL_KOPF}${name}\n\n${body}${liste ? `\n\n${liste}` : ''}` }
  }
}
