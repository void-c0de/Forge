// Welle 43/74: Pruefbefehl je Projekt, wie ihn der Benutzer in den Einstellungen festlegt (forge.json) oder bewusst weglaesst. Eine Karte gibt
// es nicht mehr: ohne Eintrag waehlt Forge selbst und still (core/verify/gemerkt.ts). Die Entscheidung liegt in <Datenordner>/verify-prompts.json
// ({ "<projektordner>": "set" | "none" }; aeltere Eintraege "never" = "none"). Nur Dateizugriffe, keine Electron-Abhaengigkeit.
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { VerifyChoice, VerifyProjectInfo } from '../types'
import { detectVerifyCommand, verifyCandidates } from './detect'

/** Dateiname im Forge-Datenordner. */
export const VERIFY_CHOICE_FILE = 'verify-prompts.json'

type Store = Record<string, string>

function readStore(file: string): Store {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Store) : {}
  } catch {
    return {}
  }
}

function writeStore(file: string, store: Store): void {
  writeFileSync(file, JSON.stringify(store, null, 2), 'utf8')
}

/** Gespeicherte Entscheidung fuer dieses Projekt (null = noch keine). "never" (aeltere Versionen, App) zaehlt als "none". */
export function verifyChoiceOf(storeFile: string, cwd: string): VerifyChoice | null {
  const v = readStore(storeFile)[cwd]
  if (v === 'set') return 'set'
  if (v === 'none' || v === 'never') return 'none'
  return null
}

/** forge.json mit "verify" schreiben (vorhandene Schluessel bleiben, huebsch formatiert). */
export function writeForgeJsonVerify(cwd: string, command: string): void {
  const p = join(cwd, 'forge.json')
  let cfg: Record<string, unknown> = {}
  if (existsSync(p)) {
    try {
      const v = JSON.parse(readFileSync(p, 'utf8')) as unknown
      if (v && typeof v === 'object' && !Array.isArray(v)) cfg = v as Record<string, unknown>
    } catch {
      cfg = {}
    }
  }
  writeFileSync(p, JSON.stringify({ ...cfg, verify: command }, null, 2) + '\n', 'utf8')
}

/** "verify" aus forge.json entfernen (andere Schluessel bleiben; nur "verify" -> Datei geloescht). */
function removeForgeJsonVerify(cwd: string): void {
  const p = join(cwd, 'forge.json')
  if (!existsSync(p)) return
  let cfg: Record<string, unknown>
  try {
    cfg = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
  } catch {
    return // fremde/kaputte Datei nicht anfassen
  }
  if (!cfg || typeof cfg !== 'object' || !('verify' in cfg)) return
  const { verify: _v, ...rest } = cfg
  if (Object.keys(rest).length === 0) {
    // leere forge.json waere nur Rauschen im Projekt
    try { unlinkSync(p) } catch { /* bleibt */ }
    return
  }
  writeFileSync(p, JSON.stringify(rest, null, 2) + '\n', 'utf8')
}

/**
 * Antwort der Einstellungen (und der Schritt-Zeile „Gemerkt … prüft dieses Projekt“):
 * - command: forge.json mit "verify" schreiben, Entscheidung "set" (ein laufender Lauf nimmt ihn beim naechsten verify)
 * - none/never: „Ohne Prüfbefehl arbeiten“ - Forge merkt sich keinen, keine Hinweise an das Modell
 * - reset: Entscheidung vergessen (Forge waehlt wieder selbst); removeVerify zusaetzlich "verify" aus forge.json entfernen
 */
export function applyVerifyChoice(cwd: string, storeFile: string, choice: { command?: string; never?: boolean; none?: boolean; reset?: boolean; removeVerify?: boolean }): boolean {
  const command = choice.command?.trim()
  const store = readStore(storeFile)
  if (command) {
    writeForgeJsonVerify(cwd, command)
    store[cwd] = 'set'
  } else if (choice.none || choice.never) {
    store[cwd] = 'none'
  } else if (choice.reset || choice.removeVerify) {
    if (choice.removeVerify) removeForgeJsonVerify(cwd)
    delete store[cwd]
  } else return false
  writeStore(storeFile, store)
  return true
}

/** Einstellungen → Verhalten → Prüfbefehl: aktueller Befehl, Entscheidung und Vorschlaege fuer ein Projekt. gemerkt = von Forge gemerkt. */
export function verifyProjectInfo(cwd: string, storeFile: string, gemerkt?: string | null): VerifyProjectInfo {
  const e = detectVerifyCommand(cwd)
  const d = !e.command && gemerkt && verifyChoiceOf(storeFile, cwd) !== 'none' ? { command: gemerkt, source: 'gemerkt' } : e
  return { cwd, command: d.command, source: d.source, choice: verifyChoiceOf(storeFile, cwd), candidates: verifyCandidates(cwd) }
}
