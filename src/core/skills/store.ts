// Welle 6 (Agent CORE-B): Skills-Ordner. Ein Skill ist ein Ordner mit einer SKILL.md:
//   Kopf (erste Zeilen "name: <name>" / "description: <eine Zeile>" ODER YAML-Front-Matter zwischen "---"-Zeilen),
//   danach die Anleitung als Markdown. Fehlt "name", gilt der Ordnername. Welle 90: ein Wert darf ueber mehrere eingerueckte Zeilen gehen.
// Fundorte: global <globalDir>/<name>/SKILL.md (%APPDATA%\Forge\skills) und je Projekt <cwd>/.forge/skills/<name>/SKILL.md.
// Bei gleichem Namen gewinnt der Projekt-Skill. Reine Node-Funktionen, kein Electron-Import, nichts hier darf werfen.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SkillInfo } from '../types'

/** Erlaubte Skill-Namen (Ordnername): Kleinbuchstaben, Ziffern, Bindestrich, Unterstrich. */
export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]*$/
/** Standard-Obergrenze fuer den gelieferten Anleitungstext (Zeichen). */
export const SKILL_MAX_CHARS = 12_000
/** Hoechstens so viele Skills landen in der Liste im Systemprompt (Rest wird gezaehlt). */
export const SKILLS_PROMPT_MAX = 40
const DESCRIPTION_MAX = 200

export interface SkillHead {
  name: string
  description: string
  /** Anleitung ohne Kopf, getrimmt. */
  body: string
}

/** Macht aus einem Kopf-Namen einen gueltigen Skill-Namen ('' = ungueltig). */
export function normalizeSkillName(raw: string): string {
  const n = raw.trim().toLowerCase().replace(/^["']|["']$/g, '').trim()
  return SKILL_NAME_RE.test(n) ? n : ''
}

const stripQuotes = (s: string): string => s.trim().replace(/^(["'])(.*)\1$/, '$2').trim()
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
/**
 * Welle 90: eingerueckte Folgezeile eines Kopf-Werts (YAML). "description: >-" bzw. "|" (Blockzeichen, der Text steht darunter) und ein
 * schlichter Wert ueber mehrere Zeilen werden zu einem Text - vorher blieb vom Blockzeichen nur ">-" als Beschreibung uebrig.
 */
function folgeZeile(bisher: string, zeile: string): string {
  const t = zeile.trim()
  return !bisher || /^[>|][+-]?\d*$/.test(bisher) ? t : `${bisher} ${t}`
}

/**
 * Liest den Kopf einer SKILL.md. Beide Formate:
 *   name: foo\ndescription: ...\n\n# Anleitung         (lose Kopfzeilen, Reihenfolge egal, Grossschreibung egal)
 *   ---\nname: foo\ndescription: ...\n---\n# Anleitung   (YAML-Front-Matter, nur einfache "schluessel: wert"-Zeilen)
 * Fehlt oder ist der Name ungueltig, gilt fallbackName (der Ordnername).
 */
export function parseSkillHead(md: string, fallbackName = ''): SkillHead {
  const text = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const fields: Record<string, string> = {}
  let bodyStart = 0

  if (/^---\s*$/.test(lines[0] ?? '')) {
    // YAML-Front-Matter
    let end = -1
    let last = ''
    for (let i = 1; i < lines.length; i++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[i])) {
        end = i
        break
      }
      const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(lines[i])
      if (m) fields[(last = m[1].toLowerCase())] = stripQuotes(m[2])
      else if (last && /^\s+\S/.test(lines[i])) fields[last] = folgeZeile(fields[last], lines[i])
      else if (lines[i].trim()) last = ''
    }
    bodyStart = end >= 0 ? end + 1 : 0
    if (end < 0) Object.keys(fields).forEach((k) => delete fields[k]) // kein Abschluss -> kein Kopf
  } else {
    // Lose Kopfzeilen: "name:"/"description:" am Anfang, Leerzeilen davor erlaubt, Ende beim ersten anderen Inhalt
    let i = 0
    let last = ''
    while (i < lines.length) {
      const line = lines[i]
      if (line.trim() === '') {
        if (Object.keys(fields).length === 0 && i < 5) {
          i++
          continue
        }
        break
      }
      const m = /^(name|description)\s*:\s*(.*)$/i.exec(line)
      if (m) fields[(last = m[1].toLowerCase())] = stripQuotes(m[2])
      else if (last && /^\s+\S/.test(line)) fields[last] = folgeZeile(fields[last], line)
      else break
      i++
    }
    bodyStart = Object.keys(fields).length ? i : 0
  }

  // Kein weiterer Rueckfall: ein Name, den readSkill()/use_skill ablehnen wuerden, darf nicht in der Liste landen.
  const name = normalizeSkillName(fields.name ?? '') || normalizeSkillName(fallbackName)
  // Welle 90: ein Blockzeichen ohne Text darunter ist keine Beschreibung
  const roh = /^[>|][+-]?\d*$/.test(fields.description ?? '') ? '' : fields.description ?? ''
  const description = oneLine(stripQuotes(oneLine(roh))).slice(0, DESCRIPTION_MAX)
  const body = lines.slice(bodyStart).join('\n').trim()
  return { name, description, body }
}

/** Projekt-Skill-Ordner zu einem Arbeitsverzeichnis. */
export function projectSkillsDir(cwd: string): string {
  return join(cwd, '.forge', 'skills')
}

function scanDir(dir: string, scope: SkillInfo['scope']): SkillInfo[] {
  const out: SkillInfo[] = []
  if (!dir || !existsSync(dir)) return out
  let entries: string[] = []
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const folder of entries) {
    const path = join(dir, folder, 'SKILL.md')
    try {
      if (!statSync(join(dir, folder)).isDirectory() || !existsSync(path)) continue
      const head = parseSkillHead(readFileSync(path, 'utf8'), folder)
      if (!head.name || !SKILL_NAME_RE.test(head.name)) continue // ungueltiger Ordnername (Leerzeichen, Umlaute): nicht listbar, nicht ladbar
      out.push({ name: head.name, description: head.description, scope, path })
    } catch {
      // unlesbarer Ordner/Datei -> ueberspringen
    }
  }
  return out
}

/** Alle Skills: global + Projekt (Projekt gewinnt bei gleichem Namen), alphabetisch. Wirft nie. */
export function listSkills(globalDir: string, cwd: string): SkillInfo[] {
  const byName = new Map<string, SkillInfo>()
  try {
    for (const s of scanDir(globalDir, 'global')) byName.set(s.name, s)
    if (cwd) for (const s of scanDir(projectSkillsDir(cwd), 'project')) byName.set(s.name, s)
  } catch {
    // nichts
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

/** Kuerzt Text auf maxChars (an einer Zeilengrenze, wenn moeglich) und haengt einen Hinweis an. */
export function truncateSkill(body: string, maxChars: number): string {
  if (maxChars <= 0 || body.length <= maxChars) return body
  let cut = body.slice(0, maxChars)
  const nl = cut.lastIndexOf('\n')
  if (nl > maxChars * 0.6) cut = cut.slice(0, nl)
  return `${cut.trimEnd()}\n\n[… gekürzt auf ${maxChars} Zeichen von ${body.length} – die vollständige SKILL.md liegt im Skills-Ordner]`
}

/** Anleitung eines Skills (ohne Kopf), gekuerzt. null = Skill unbekannt oder nicht lesbar. Wirft nie. */
export function readSkill(name: string, globalDir: string, cwd: string, maxChars = SKILL_MAX_CHARS): string | null {
  const wanted = normalizeSkillName(name)
  if (!wanted) return null
  const info = listSkills(globalDir, cwd).find((s) => s.name === wanted)
  if (!info) return null
  try {
    const head = parseSkillHead(readFileSync(info.path, 'utf8'), wanted)
    return truncateSkill(head.body, maxChars)
  } catch {
    return null
  }
}

/** Block fuer den Systemprompt. '' wenn keine Skills. */
export function skillsPromptBlock(list: SkillInfo[]): string {
  if (!Array.isArray(list) || list.length === 0) return ''
  const shown = list.slice(0, SKILLS_PROMPT_MAX)
  const lines = shown.map((s) => `- ${s.name}: ${oneLine(s.description || '(ohne Beschreibung)').slice(0, DESCRIPTION_MAX)}`)
  const rest = list.length - shown.length
  if (rest > 0) lines.push(`- … und ${rest} weitere`)
  return `Verfügbare Skills (use_skill <name>):\n${lines.join('\n')}\nPasst ein Skill zur Aufgabe, lade ihn zuerst mit use_skill und folge seiner Anleitung.`
}

/** Name und Inhalt des deutschen Beispiel-Skills (wird beim ersten Oeffnen des globalen Ordners angelegt). */
export const EXAMPLE_SKILL_NAME = 'beispiel'
export const EXAMPLE_SKILL = `name: beispiel
description: Zeigt, wie ein Skill aufgebaut ist – als Vorlage für eigene Skills kopieren.

# Beispiel-Skill

Ein Skill ist ein Ordner mit einer Datei \`SKILL.md\`. Der Ordnername ist der Skill-Name
(nur Kleinbuchstaben, Ziffern, \`-\` und \`_\`). Forge zeigt dem Modell alle Skills als Liste
im Systemprompt; mit dem Tool \`use_skill <name>\` lädt das Modell die Anleitung.

## Aufbau der SKILL.md

1. Kopf (ganz oben, zwei Zeilen):
   - \`name: <name>\` – gleich wie der Ordnername
   - \`description: <ein Satz>\` – wann dieser Skill passt (steht in der Liste im Systemprompt)
   Alternativ als YAML-Front-Matter zwischen zwei \`---\`-Zeilen.
2. Danach die Anleitung als Markdown: Schritte, Befehle, Prüfungen, typische Fehler.

## Wo liegen Skills?

- Global (für alle Projekte): dieser Ordner (\`<Forge-Datenordner>/skills/<name>/SKILL.md\`, Windows \`%APPDATA%\\Forge\\skills\`, Linux \`~/.config/Forge/skills\`)
- Je Projekt: \`<Projekt>/.forge/skills/<name>/SKILL.md\` – überschreibt einen globalen Skill gleichen Namens

## Tipps für gute Skills

- Kurz und konkret: Was zuerst prüfen, welche Befehle, woran erkennt man Erfolg.
- Lieber mehrere kleine Skills als einen riesigen (Anleitungen werden bei ${SKILL_MAX_CHARS} Zeichen gekürzt).
- Beispiel für einen Schritt: "Vor dem Umbenennen einer Funktion: \`grep\` nach allen Verwendungen, dann \`verify\` laufen lassen."
`

/**
 * Legt den globalen Skills-Ordner an und, falls noch kein Skill darin liegt, den Beispiel-Skill.
 * Gibt den Pfad der angelegten SKILL.md zurueck, sonst null. Wirft nie.
 */
export function ensureExampleSkill(globalDir: string): string | null {
  try {
    mkdirSync(globalDir, { recursive: true })
    if (scanDir(globalDir, 'global').length > 0) return null
    const dir = join(globalDir, EXAMPLE_SKILL_NAME)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'SKILL.md')
    if (existsSync(path)) return null
    writeFileSync(path, EXAMPLE_SKILL, 'utf8')
    return path
  } catch {
    return null
  }
}
