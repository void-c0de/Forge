// Welle 9 (CORE-B): Projektgedaechtnis <cwd>/FORGE.md - Architektur, Build-Befehl, Fallen, Stil.
// Wird in jeden Systemprompt geladen; Forge traegt gelernte Projektregeln unter PROJECT_MEMORY_LEARNED_HEADING nach.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROJECT_MEMORY_FILE, PROJECT_MEMORY_LEARNED_HEADING, PROJECT_MEMORY_MAX_CHARS } from '../types'

export const PROJECT_MEMORY_MAX_LEARNED = 60
/** Kopf, mit dem appendLearned eine neue FORGE.md anlegt. */
export const PROJECT_MEMORY_AUTO_HEAD = '# Projektgedächtnis (FORGE.md)\n\nArchitektur, Build-Befehl, Fallen und Stil dieses Projekts. Forge lädt diese Datei in jeden Systemprompt.'

export function projectMemoryPath(cwd: string): string {
  return join(cwd, PROJECT_MEMORY_FILE)
}

/** Normalisierter Text fuer die Dedup (klein, ohne Satzzeichen/Mehrfach-Leerzeichen). */
export function normalizeLine(s: string): string {
  return s.toLowerCase().replace(/^[-*\s]+/, '').replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim()
}

/** Text in Abschnitt "Gelernt" und Rest zerlegen. */
function splitLearned(text: string): { before: string; learned: string[]; after: string; has: boolean } {
  const lines = text.split(/\r?\n/)
  const i = lines.findIndex((l) => l.trim() === PROJECT_MEMORY_LEARNED_HEADING)
  if (i < 0) return { before: text, learned: [], after: '', has: false }
  let j = i + 1
  while (j < lines.length && !/^#{1,2}\s/.test(lines[j])) j++
  return {
    before: lines.slice(0, i).join('\n'),
    learned: lines.slice(i + 1, j).filter((l) => /^\s*-\s+\S/.test(l)).map((l) => l.trim()),
    after: lines.slice(j).join('\n'),
    has: true
  }
}

/**
 * FORGE.md lesen ('' = keine Datei). Laenger als PROJECT_MEMORY_MAX_CHARS: Anfang (Architektur/Build) + Abschnitt
 * "Gelernt" (neueste Zeilen zuerst behalten) werden bevorzugt, der Rest gekuerzt.
 */
export function readProjectMemory(cwd: string, maxChars = PROJECT_MEMORY_MAX_CHARS): string {
  const p = projectMemoryPath(cwd)
  if (!existsSync(p)) return ''
  let text = ''
  try {
    text = readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim()
  } catch {
    return ''
  }
  if (text.length <= maxChars) return text
  const s = splitLearned(text)
  if (!s.has) return text.slice(0, maxChars - 20).trimEnd() + '\n… (gekürzt)'
  // Gelernt: bis max. die Haelfte, neueste (unten) zuerst
  const learnedBudget = Math.floor(maxChars / 2)
  const kept: string[] = []
  let used = PROJECT_MEMORY_LEARNED_HEADING.length + 1
  for (let k = s.learned.length - 1; k >= 0; k--) {
    if (used + s.learned[k].length + 1 > learnedBudget) break
    kept.unshift(s.learned[k])
    used += s.learned[k].length + 1
  }
  const learnedBlock = [PROJECT_MEMORY_LEARNED_HEADING, ...kept].join('\n')
  const head = (s.before + (s.after ? '\n' + s.after : '')).trim()
  const headBudget = maxChars - learnedBlock.length - 20
  const headCut = head.length > headBudget ? head.slice(0, Math.max(0, headBudget)).trimEnd() + '\n… (gekürzt)' : head
  return (headCut + '\n\n' + learnedBlock).trim()
}

/**
 * Eine gelernte Regel als "- "-Zeile unter PROJECT_MEMORY_LEARNED_HEADING anhaengen (Datei/Abschnitt werden angelegt).
 * Dedup nach normalisiertem Text, max. PROJECT_MEMORY_MAX_LEARNED Zeilen (aelteste fliegen raus). Rueckgabe: true = geschrieben.
 */
export function appendLearned(cwd: string, line: string): boolean {
  const clean = line.replace(/\s+/g, ' ').replace(/^[-*\s]+/, '').trim()
  if (!clean) return false
  const p = projectMemoryPath(cwd)
  let text = ''
  try {
    if (existsSync(p)) text = readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  } catch {
    return false
  }
  const s = splitLearned(text)
  const norm = normalizeLine(clean)
  if (s.learned.some((l) => normalizeLine(l) === norm)) return false
  const learned = [...s.learned, `- ${clean}`].slice(-PROJECT_MEMORY_MAX_LEARNED)
  const block = [PROJECT_MEMORY_LEARNED_HEADING, ...learned].join('\n')
  let out: string
  if (!text.trim()) {
    out = `${PROJECT_MEMORY_AUTO_HEAD}\n\n${block}\n`
  } else if (!s.has) {
    out = text.trimEnd() + '\n\n' + block + '\n'
  } else {
    out = (s.before.trimEnd() ? s.before.trimEnd() + '\n\n' : '') + block + '\n' + (s.after.trim() ? '\n' + s.after.trimStart() : '')
    if (!out.endsWith('\n')) out += '\n'
  }
  try {
    writeFileSync(p, out, 'utf8')
    return true
  } catch {
    return false
  }
}

/** Block fuer den Systemprompt ('' bei leerem Text). */
export function projectMemoryBlock(text: string): string {
  const t = text.trim()
  return t ? `Projektgedächtnis (FORGE.md – Build, Architektur, Fallen; beachte es):\n${t}` : ''
}

/**
 * FORGE.md fuer den Vergleich zerlegen (Welle 72): Kopf (alles ausser "Gelernt") und gelernte Zeilen getrennt. Forge traegt nach
 * Laeufen selbst Zeilen nach - die kommen als neue Zeilen in den Laufkontext; der Systemprompt eines Chats bleibt unberuehrt. Eine
 * neu angelegte Datei mit nur dem automatischen Kopf zaehlt wie "keine Datei".
 */
export function projectMemoryParts(text: string): { head: string; learned: string[] } {
  const s = splitLearned(text)
  const head = (s.before + (s.after ? '\n' + s.after : '')).trim()
  return { head: head === PROJECT_MEMORY_AUTO_HEAD ? '' : head, learned: s.learned }
}

const SOURCES_LINE_RE = /^(.*Verfügbare Quellen:\s*)(.+?)(\.?)$/i

function splitSourcesLine(line: string): { head: string; items: string[] } | null {
  const m = SOURCES_LINE_RE.exec(line.trim())
  if (!m) return null
  return { head: m[1].trim(), items: m[2].split(',').map((s) => s.trim()).filter(Boolean) }
}

/**
 * Welle 35: Statische Zusatzbloecke (Wissensquellen-Liste, Skills) innerhalb einer laufenden Sitzung stabil halten.
 * Kommen durch crawl_site/save_page/learn_from_file nur neue Quellen oder Zeilen hinzu (alle bisherigen bleiben enthalten), bleibt der
 * Systemprompt byte-gleich (kein KV-Cache-Verlust) und die neuen Eintraege wandern in den angehaengten Aufgaben-Kontext. Wurde etwas
 * entfernt oder geaendert (Benutzer in den Einstellungen), gilt der neue Stand im Systemprompt.
 */
export function stableAdditiveLines(snapshot: string | undefined, current: string): { system: string; added: string[]; snapshot: string } {
  if (snapshot === undefined || snapshot === current) return { system: current, added: [], snapshot: current }
  const oldLines = snapshot.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const newLines = current.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const newSet = new Set(newLines)
  const newSrcLine = newLines.map(splitSourcesLine).find((x) => x !== null) ?? null
  const added: string[] = []
  for (const l of oldLines) {
    if (newSet.has(l)) continue
    const oldSrc = splitSourcesLine(l)
    if (oldSrc && newSrcLine && oldSrc.head === newSrcLine.head && oldSrc.items.every((x) => newSrcLine.items.includes(x))) continue
    return { system: current, added: [], snapshot: current }
  }
  const oldSet = new Set(oldLines)
  const oldSrcLine = oldLines.map(splitSourcesLine).find((x) => x !== null) ?? null
  for (const l of newLines) {
    if (oldSet.has(l)) continue
    const curSrc = splitSourcesLine(l)
    if (curSrc && oldSrcLine && curSrc.head === oldSrcLine.head) {
      const fresh = curSrc.items.filter((x) => !oldSrcLine.items.includes(x))
      if (fresh.length) added.push(`Verfügbare Quellen: ${fresh.join(', ')}`)
    } else {
      added.push(l)
    }
  }
  return { system: snapshot, added, snapshot }
}
