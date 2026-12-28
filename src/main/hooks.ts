// Welle 14 Teil 3: Hooks pro Projekt (forge.json "hooks") - Freigabe durch den Benutzer, gemerkt je Projekt mit Pruefsumme in
// <Datenordner>/hook-approvals.json. Aendert sich forge.json (auch durch das Modell), passt die Pruefsumme nicht mehr: die Hooks laufen
// erst nach einer neuen Freigabe. Freigeben/Ablehnen nur am PC (Kanaele nicht im Fernzugriff).
//
// Reine Funktionen ohne Electron-Import (test/welle14c-*.test.ts); 'electron', Einstellungen und Sitzungen laedt registerHooksIpc dynamisch.
import { z } from 'zod'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { IPC } from '../core/ipc-channels'
import { hooksHash, parseHooks } from '../core/hooks'
import { sameProject } from '../core/permissions'
import type { ForgeHooks, HookApproval, HooksState } from '../core/types'

/** Hoechstens so viele gemerkte Entscheidungen (aelteste fallen weg). */
export const HOOK_APPROVALS_MAX = 300

export function approvalsPath(dir: string): string {
  return join(dir, 'hook-approvals.json')
}

/** Gemerkte Entscheidungen (kaputte Datei/Eintraege = keine). Wirft nie. */
export function readApprovals(dir: string): HookApproval[] {
  try {
    const p = approvalsPath(dir)
    if (!existsSync(p)) return []
    const v = JSON.parse(readFileSync(p, 'utf8')) as unknown
    if (!Array.isArray(v)) return []
    return v.filter((a): a is HookApproval => !!a && typeof a === 'object' && typeof (a as HookApproval).cwd === 'string' && typeof (a as HookApproval).hash === 'string' &&
      ((a as HookApproval).decision === 'approved' || (a as HookApproval).decision === 'denied'))
  } catch {
    return []
  }
}

function writeApprovals(dir: string, list: HookApproval[]): void {
  writeFileAtomicSync(approvalsPath(dir), JSON.stringify(list.slice(-HOOK_APPROVALS_MAX), null, 2))
}

/** Hooks aus <cwd>/forge.json (ohne Datei/ohne "hooks" = null; fehlerhaft = error). Wirft nie. */
export function readProjectHooks(cwd: string): { hooks: ForgeHooks | null; error?: string } {
  const p = join(cwd, 'forge.json')
  if (!cwd || !existsSync(p)) return { hooks: null }
  let raw: unknown
  let text = ''
  try {
    text = readFileSync(p, 'utf8')
    raw = JSON.parse(text)
  } catch (e) {
    // Pruefung: kaputte forge.json OHNE Hooks ist kein Hooks-Fehler (sonst Karte "Hooks fehlerhaft" in Projekten ohne Hooks)
    if (!/"hooks"\s*:/.test(text)) return { hooks: null }
    return { hooks: null, error: `forge.json ist kein gültiges JSON (${(e as Error).message}).` }
  }
  return parseHooks(raw && typeof raw === 'object' ? (raw as Record<string, unknown>).hooks : undefined)
}

/** Zustand der Hooks eines Projekts. enabled = Einstellung agent.hooks. */
export function hooksStateFor(cwd: string, dir: string, enabled = true): HooksState {
  const { hooks, error } = readProjectHooks(cwd)
  if (error) return { cwd, status: 'invalid', hooks: null, hash: '', error }
  if (!hooks) return { cwd, status: 'none', hooks: null, hash: '' }
  const hash = hooksHash(hooks)
  if (!enabled) return { cwd, status: 'off', hooks, hash }
  const mine = readApprovals(dir).filter((a) => sameProject(a.cwd, cwd))
  const exact = mine.find((a) => a.hash === hash)
  if (exact) return { cwd, status: exact.decision === 'approved' ? 'approved' : 'denied', hooks, hash }
  // Frueher freigegebene, inzwischen geaenderte Hooks: laufen nicht, neue Freigabe noetig (Karte sagt "geändert")
  return { cwd, status: mine.some((a) => a.decision === 'approved') ? 'changed' : 'pending', hooks, hash }
}

/** Hooks, die dieser Lauf ausfuehren darf (nur exakt freigegebene). null = keine. */
export function approvedHooksFor(cwd: string, dir: string, enabled = true): ForgeHooks | null {
  const st = hooksStateFor(cwd, dir, enabled)
  return st.status === 'approved' ? st.hooks : null
}

/**
 * Entscheidung des Benutzers fuer genau die Hooks mit dieser Pruefsumme. Hat sich forge.json seit der Anzeige geaendert (andere
 * Pruefsumme), wird nichts gespeichert (Fehler, deutsch) - so kann nie etwas anderes freigegeben werden als gezeigt.
 */
export function decideHooks(cwd: string, dir: string, hash: string, approve: boolean, now = Date.now()): HooksState {
  const { hooks, error } = readProjectHooks(cwd)
  if (error) throw new Error(error)
  if (!hooks) throw new Error('In forge.json stehen keine Hooks (mehr).')
  if (hooksHash(hooks) !== hash) throw new Error('Die Hooks in forge.json wurden inzwischen geändert – bitte die neue Fassung ansehen und erneut entscheiden.')
  const rest = readApprovals(dir).filter((a) => !sameProject(a.cwd, cwd))
  writeApprovals(dir, [...rest, { cwd, hash, decision: approve ? 'approved' : 'denied', decidedAt: now, hooks }])
  return hooksStateFor(cwd, dir)
}

/** Entscheidung fuer ein Projekt loeschen (Forge fragt wieder). */
export function revokeHooks(cwd: string, dir: string): HookApproval[] {
  const list = readApprovals(dir).filter((a) => !sameProject(a.cwd, cwd))
  writeApprovals(dir, list)
  return list
}

/** Von main/ipc.ts aufgerufen. */
export function registerHooksIpc(): void {
  void Promise.all([import('electron'), import('./settings'), import('./sessions')]).then(([{ ipcMain }, settings, sessions]) => {
    const cwdOf = (o: { sessionId?: string; cwd?: string }): string => {
      if (o.sessionId) return sessions.getSession(o.sessionId).cwd
      if (o.cwd) return o.cwd
      throw new Error('Kein Projekt angegeben.')
    }
    const enabled = (): boolean => settings.loadSettings().agent.hooks !== false
    ipcMain.handle(IPC.HOOKS_STATE, (_e, o: unknown) => {
      const p = z.object({ sessionId: z.string().optional(), cwd: z.string().max(4096).optional() }).parse(o ?? {})
      return hooksStateFor(cwdOf(p), settings.dataDir(), enabled())
    })
    ipcMain.handle(IPC.HOOKS_DECIDE, (_e, o: unknown) => {
      const p = z.object({ sessionId: z.string().optional(), cwd: z.string().max(4096).optional(), hash: z.string().regex(/^[0-9a-f]{32}$/), approve: z.boolean() }).parse(o)
      decideHooks(cwdOf(p), settings.dataDir(), p.hash, p.approve)
      return hooksStateFor(cwdOf(p), settings.dataDir(), enabled())
    })
    ipcMain.handle(IPC.HOOKS_LIST, () => readApprovals(settings.dataDir()))
    ipcMain.handle(IPC.HOOKS_REVOKE, (_e, o: unknown) => revokeHooks(z.object({ cwd: z.string().min(1).max(4096) }).parse(o).cwd, settings.dataDir()))
  })
}
