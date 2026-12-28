// Welle 14 Teil 2: globale Regeln (<Datenordner>/FORGE.md) und /init (Vorschlag fuer <Projekt>/FORGE.md, Speichern erst nach Freigabe).
//
// Die Logik steckt in reinen Funktionen ohne Electron-Import (test/welle14b-*.test.ts); 'electron', Einstellungen und Sitzungen werden
// erst in registerRulesIpc dynamisch geladen (wie fork.ts / backups.ts). Rueckgaben/Fehler deutsch.
import { z } from 'zod'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { IPC } from '../core/ipc-channels'
import { GLOBAL_RULES_FILE, PROJECT_MEMORY_FILE, type InitDraft } from '../core/types'
import { buildInitDraft } from '../core/memory/init'

/** Groesste FORGE.md, die Forge liest/schreibt (globale Regeln und /init). */
export const RULES_MAX_CHARS = 100_000

/** Pfad der globalen FORGE.md im Datenordner. */
export function globalRulesPath(dir: string): string {
  return join(dir, GLOBAL_RULES_FILE)
}

/** Inhalt der globalen FORGE.md ('' = keine Datei / nicht lesbar). Wirft nie. */
export function readGlobalRules(dir: string): string {
  try {
    const p = globalRulesPath(dir)
    if (!existsSync(p) || !statSync(p).isFile() || statSync(p).size > RULES_MAX_CHARS * 4) return ''
    return readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  } catch {
    return ''
  }
}

/** Globale FORGE.md speichern (leer = Datei bleibt, aber leer - Forge laedt dann nichts). expectCurrent = Stand, den man vor sich hatte
 *  (Handy): hat er sich geaendert, wird nichts ueberschrieben. Wirft deutsch. */
export function writeGlobalRules(dir: string, content: string, expectCurrent?: string): string {
  if (content.length > RULES_MAX_CHARS) throw new Error(`Die globalen Regeln sind zu lang (höchstens ${RULES_MAX_CHARS.toLocaleString('de-DE')} Zeichen).`)
  if (expectCurrent !== undefined && readGlobalRules(dir).trimEnd() !== expectCurrent.replace(/\r\n/g, '\n').trimEnd()) throw new Error('Die Regeln haben sich inzwischen geändert.')
  const p = globalRulesPath(dir)
  mkdirSync(dirname(p), { recursive: true })
  const text = content.replace(/\r\n/g, '\n')
  writeFileAtomicSync(p, text.trim() ? text.trimEnd() + '\n' : '')
  return p
}

/** /init: Vorschlag fuer <cwd>/FORGE.md (vorhandene Datei wird zusammengefuehrt, nichts wird geschrieben). */
export async function initDraft(cwd: string, o: { verifyOverride?: string; repoMap?: boolean } = {}): Promise<InitDraft> {
  if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error('Der Projektordner ist hier nicht erreichbar.')
  const path = join(resolve(cwd), PROJECT_MEMORY_FILE)
  let current = ''
  const exists = existsSync(path)
  if (exists) {
    if (!statSync(path).isFile()) throw new Error('FORGE.md im Projekt ist keine normale Datei.')
    if (statSync(path).size > RULES_MAX_CHARS * 4) throw new Error('Die vorhandene FORGE.md ist zu groß für /init – bitte von Hand kürzen.')
    current = readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
  }
  const { draft, facts } = await buildInitDraft(cwd, current, o)
  return { cwd: resolve(cwd), path, exists, current, draft, verifyCommand: facts.verifyCommand }
}

/**
 * /init freigegeben: <cwd>/FORGE.md schreiben. expectCurrent = Inhalt, den der Benutzer beim Vorschlag gesehen hat - hat sich die
 * Datei seitdem geaendert (z. B. Forge hat eine gelernte Regel nachgetragen), wird nichts ueberschrieben. Wirft deutsch.
 */
export function saveInit(cwd: string, content: string, expectCurrent?: string): string {
  if (!content.trim()) throw new Error('Die FORGE.md ist leer – nichts gespeichert.')
  if (content.length > RULES_MAX_CHARS) throw new Error(`Die FORGE.md ist zu lang (höchstens ${RULES_MAX_CHARS.toLocaleString('de-DE')} Zeichen).`)
  if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error('Der Projektordner ist hier nicht erreichbar.')
  const path = join(resolve(cwd), PROJECT_MEMORY_FILE)
  if (expectCurrent !== undefined) {
    let now = ''
    try { if (existsSync(path)) now = readFileSync(path, 'utf8').replace(/\r\n/g, '\n') } catch { now = '' }
    if (now !== expectCurrent.replace(/\r\n/g, '\n')) throw new Error('FORGE.md wurde inzwischen geändert (z. B. eine gelernte Regel) – bitte /init noch einmal aufrufen.')
  }
  writeFileAtomicSync(path, content.replace(/\r\n/g, '\n').trimEnd() + '\n')
  return path
}

/** Welle 74: FORGE.md eines Projekts fuer die Seite „Gedächtnis“ (fehlt sie, ist content leer und exists false). */
export function readProjectRules(cwd: string): { path: string; content: string; exists: boolean } {
  if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error('Der Projektordner ist hier nicht erreichbar.')
  const path = join(resolve(cwd), PROJECT_MEMORY_FILE)
  if (!existsSync(path)) return { path, content: '', exists: false }
  if (!statSync(path).isFile()) throw new Error('FORGE.md im Projekt ist keine normale Datei.')
  if (statSync(path).size > RULES_MAX_CHARS * 4) throw new Error('Diese FORGE.md ist zu groß, um sie hier zu bearbeiten.')
  return { path, content: readFileSync(path, 'utf8').replace(/\r\n/g, '\n').trimEnd(), exists: true }
}
/** Welle 74: FORGE.md eines Projekts speichern. Hat sie sich seit dem Lesen geaendert (gelernte Regel), wird nichts ueberschrieben. */
export function writeProjectRules(cwd: string, content: string, expectCurrent: string): { path: string; content: string; exists: boolean } {
  const da = readProjectRules(cwd)
  if (content.length > RULES_MAX_CHARS) throw new Error(`Die FORGE.md ist zu lang (höchstens ${RULES_MAX_CHARS.toLocaleString('de-DE')} Zeichen).`)
  if (da.content !== expectCurrent.replace(/\r\n/g, '\n').trimEnd()) throw new Error('FORGE.md hat sich inzwischen geändert. Sie wird neu geladen.')
  if (!content.trim() && !da.exists) return da
  writeFileAtomicSync(da.path, content.trim() ? content.replace(/\r\n/g, '\n').trimEnd() + '\n' : '')
  return readProjectRules(cwd)
}

/** Von main/ipc.ts aufgerufen: globale Regeln lesen/schreiben, /init Vorschlag + Speichern. */
export function registerRulesIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./sessions')]).then(([{ ipcMain }, settings, sessions]) => {
    ipcMain.handle(IPC.RULES_GLOBAL_GET, () => {
      const dir = settings.dataDir()
      return { path: globalRulesPath(dir), content: readGlobalRules(dir) }
    })
    ipcMain.handle(IPC.RULES_GLOBAL_SET, (_e, o: unknown) => {
      const { content, expectCurrent } = z.object({ content: z.string().max(RULES_MAX_CHARS), expectCurrent: z.string().max(RULES_MAX_CHARS * 4).optional() }).parse(o)
      const dir = settings.dataDir()
      return { path: writeGlobalRules(dir, content, expectCurrent), content: readGlobalRules(dir) }
    })
    // Nur Ordner, die Forge schon kennt (Projektliste bzw. Chats) - die Oberflaeche kann keine beliebige Datei beschreiben
    const bekannt = (cwd: string): string => {
      const norm = (p: string): string => resolve(p).toLowerCase()
      if (!sessions.listProjects().some((p) => norm(p) === norm(cwd)) && !sessions.listSessions().some((s) => norm(s.cwd) === norm(cwd))) throw new Error('Dieses Projekt kennt Forge nicht.')
      return cwd
    }
    ipcMain.handle(IPC.RULES_PROJECT_GET, (_e, o: unknown) => readProjectRules(bekannt(z.object({ cwd: z.string().min(1) }).parse(o).cwd)))
    ipcMain.handle(IPC.RULES_PROJECT_SET, (_e, o: unknown) => {
      const { cwd, content, expectCurrent } = z.object({ cwd: z.string().min(1), content: z.string().max(RULES_MAX_CHARS), expectCurrent: z.string().max(RULES_MAX_CHARS * 4) }).parse(o)
      return writeProjectRules(bekannt(cwd), content, expectCurrent)
    })
    ipcMain.handle(IPC.PROJECT_INIT_DRAFT, (_e, o: unknown) => {
      const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(o)
      const st = settings.loadSettings()
      return initDraft(sessions.getSession(sessionId).cwd, { verifyOverride: st.agent.verifyCommand, repoMap: true })
    })
    ipcMain.handle(IPC.PROJECT_INIT_SAVE, (_e, o: unknown) => {
      const { sessionId, content, expectCurrent } = z.object({ sessionId: z.string().min(1), content: z.string().max(RULES_MAX_CHARS), expectCurrent: z.string().max(RULES_MAX_CHARS * 4).optional() }).parse(o)
      return { path: saveInit(sessions.getSession(sessionId).cwd, content, expectCurrent) }
    })
  })
}
