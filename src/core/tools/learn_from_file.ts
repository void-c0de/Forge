// learn_from_file (Welle 11): Regeln, Fakten (mit Quelle) und Referenz-Links aus einer Textdatei oder einem Ordner in das
// Gedaechtnis uebernehmen. Aendert keine Projektdateien -> kind 'read'. Braucht ctx.memory und ctx.model (Lern-Aufrufe
// laufen ueber das Hauptmodell, ein Aufruf je Abschnitt ohne Nachdenken).
import { readdir, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve } from 'node:path'
import type { LearnFileResult, LearnMode, ToolDefinition } from '../types'
import { LEARN_FILE_EXTS, LEARN_FILE_TOOL, LEARN_MAX_CHUNKS_PER_FILE, LEARN_MAX_POINTS_PER_FILE } from '../types'
import { resolveInCwd } from './paths'
import { chunkText, formatLearnResult, isLearnableExt, learnFromFile, readLearnable } from '../memory/learn-files'

export const LEARN_TOOL_MAX_FILES = 20
export const LEARN_TOOL_MAX_TITLES = 15

/** Pfad aufloesen: absolut bleibt absolut (die Notizen des Benutzers liegen meist ausserhalb des Projekts), sonst relativ zu cwd. */
export function resolveLearnPath(cwd: string, p: string): string {
  const t = p.trim().replace(/^["']|["']$/g, '')
  return isAbsolute(t) ? resolve(t) : resolve(cwd, t)
}

/** Lernbare Dateien eines Ordners (nicht rekursiv, alphabetisch, max. LEARN_TOOL_MAX_FILES). */
export async function listLearnableFiles(dir: string): Promise<{ files: string[]; skipped: number }> {
  const names = (await readdir(dir)).filter((n) => !n.startsWith('.') && isLearnableExt(n)).sort((a, b) => a.localeCompare(b, 'de'))
  const files: string[] = []
  for (const n of names) {
    const p = join(dir, n)
    try {
      if ((await stat(p)).isFile()) files.push(p)
    } catch {
      // nicht lesbar -> ueberspringen
    }
  }
  return { files: files.slice(0, LEARN_TOOL_MAX_FILES), skipped: Math.max(0, files.length - LEARN_TOOL_MAX_FILES) }
}

/** Hinweis, wenn eine Datei mehr Abschnitte hat als gelernt werden (LEARN_MAX_CHUNKS_PER_FILE). */
async function truncationNote(absPath: string): Promise<string | null> {
  try {
    const l = await readLearnable(absPath)
    const { dropped } = chunkText(l.text, undefined, LEARN_MAX_CHUNKS_PER_FILE)
    return dropped > 0 ? `${l.name}: ${dropped} Abschnitt(e) nicht gelernt (Grenze ${LEARN_MAX_CHUNKS_PER_FILE} je Datei) – Datei teilen, um alles zu lernen.` : null
  } catch {
    return null
  }
}

export const learnFromFileTool: ToolDefinition = {
  name: LEARN_FILE_TOOL,
  kind: 'read',
  description:
    'Lernt dauerhaft Regeln, Fakten und Links aus einer Datei oder einem Ordner. Nur wenn der Benutzer es will („lerne aus <datei>“).',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Datei oder Ordner (nicht rekursiv, max. 20 Dateien)' },
      mode: { type: 'string', enum: ['beides', 'regeln', 'fakten'] },
      follow_urls: { type: 'boolean', description: 'verlinkte URLs mitlernen' },
      max_points: { type: 'integer', description: `Standard ${LEARN_MAX_POINTS_PER_FILE}` }
    },
    required: ['path']
  },
  async run(args, ctx) {
    if (!ctx.memory) return { ok: false, output: `${LEARN_FILE_TOOL}: Gedächtnis ist in diesem Lauf nicht verfügbar.` }
    if (!ctx.model) return { ok: false, output: `${LEARN_FILE_TOOL}: Kein Modell für die Lern-Aufrufe verfügbar.` }
    const raw = String(args.path ?? '').trim()
    if (!raw) return { ok: false, output: `${LEARN_FILE_TOOL}: path ist Pflicht.` }
    // Welle 74: mit Ordnerliste nur in den Ordnern des Projekts (ausserhalb fragt Forge vorher, siehe ordner-frage.ts)
    const target = ctx.folders ? resolveInCwd(ctx.folders, raw.replace(/^["']|["']$/g, '')) : resolveLearnPath(ctx.cwd, raw)
    const st = await stat(target).catch(() => null)
    if (!st) return { ok: false, output: `${LEARN_FILE_TOOL}: ${raw} nicht gefunden.` }

    let files: string[]
    const notes: string[] = []
    if (st.isDirectory()) {
      const l = await listLearnableFiles(target)
      files = l.files
      if (!files.length) return { ok: false, output: `${LEARN_FILE_TOOL}: Im Ordner ${raw} liegt keine lernbare Datei (${LEARN_FILE_EXTS.join(', ')}).` }
      if (l.skipped) notes.push(`${l.skipped} weitere Datei(en) im Ordner übersprungen (max. ${LEARN_TOOL_MAX_FILES} je Aufruf).`)
    } else files = [target]

    const modeRaw = String(args.mode ?? 'beides')
    const mode: LearnMode = modeRaw === 'regeln' || modeRaw === 'fakten' ? modeRaw : 'beides'
    const followUrls = typeof args.follow_urls === 'boolean' ? args.follow_urls : ctx.learnOptions?.followUrls ?? false
    const maxUrls = ctx.learnOptions?.maxUrls
    const mp = Number(args.max_points)
    const maxPoints = Number.isFinite(mp) && mp > 0 ? Math.floor(mp) : undefined

    // Welle 72: mitten im Lauf nicht lernen - je Abschnitt ein fremder Prompt verdraengte den Chat aus dem einzigen Cache-Platz
    if (ctx.queueLearn) {
      const waiting = ctx.queueLearn(files, { mode, followUrls, ...(maxUrls !== undefined ? { maxUrls } : {}), ...(maxPoints !== undefined ? { maxPoints } : {}), project: ctx.cwd })
      return {
        ok: true,
        output: [
          `Vorgemerkt: ${files.map((f) => basename(f)).join(', ')} – Forge lernt daraus nach diesem Auftrag, sobald der Benutzer eine Weile nicht am Rechner arbeitet (${waiting} Datei(en) in der Warteschlange).`,
          'Rufe das Werkzeug dafür nicht noch einmal auf. Brauchst du den Inhalt jetzt für die Aufgabe, lies die Datei mit read_file.',
          ...notes.map((n) => `Hinweis: ${n}`)
        ].join('\n')
      }
    }

    const results: LearnFileResult[] = []
    for (let i = 0; i < files.length; i++) {
      if (ctx.signal.aborted) break
      const r = await learnFromFile(ctx.memory, ctx.model, files[i], { mode, followUrls, maxUrls, maxPoints, project: ctx.cwd }, undefined, undefined, ctx.signal, {
        fileIndex: i + 1,
        fileCount: files.length
      })
      results.push(r)
      if (!r.error) {
        const n = await truncationNote(files[i])
        if (n) notes.push(n)
      }
    }

    const lines = results.map(formatLearnResult)
    const titles = results.flatMap((r) => r.points.map((p) => p.title))
    if (titles.length) {
      lines.push('Neue Punkte:')
      for (const t of titles.slice(0, LEARN_TOOL_MAX_TITLES)) lines.push(`- ${t}`)
      if (titles.length > LEARN_TOOL_MAX_TITLES) lines.push(`… und ${titles.length - LEARN_TOOL_MAX_TITLES} weitere`)
    }
    for (const n of notes) lines.push(`Hinweis: ${n}`)
    const ok = results.some((r) => !r.error) || results.some((r) => r.points.length > 0)
    const last = results.flatMap((r) => r.points).at(-1)
    const out = { ok, output: lines.join('\n') || `${LEARN_FILE_TOOL}: nichts gelernt (${basename(target)}).` }
    return last ? { ...out, memory: last } : out
  }
}
