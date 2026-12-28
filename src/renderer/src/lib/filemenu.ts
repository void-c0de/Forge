// Welle 41: Rechtsklick-Menue fuer Dateien im Chat - reine Logik (ohne DOM/React, in test/w41-file-menu.test.tsx geprueft).
// Ziel finden (data-file-path bzw. .file-link[data-path]), Menuepunkte und ob sie gehen. Ob die Datei existiert und im Projekt
// liegt, prueft der Hauptprozess erst beim Rechtsklick (files.menuStat) - beim Anzeigen kostet das nichts.
import type { FileMenuInfo } from '../../../core/types'
import { parsePathRef } from './paths'

/** Was im Chat angeklickt wurde: Pfad wie angezeigt (evtl. mit ":12"), optional der Lauf, der die Datei geaendert hat. */
export interface FileTarget { path: string; runId?: string; /** aus dem Dateibaum: „Im Ordner zeigen“ entfaellt */ imBaum?: boolean; /** Ordner */ dir?: boolean }

/** Minimal-Element (DOM-Element oder Test-Attrappe). */
export interface ElLike { dataset?: Record<string, string | undefined>; classList?: { contains(c: string): boolean }; parentElement?: ElLike | null }

/** Naechstes Element mit Dateipfad (data-file-path oder Datei-Link aus Markdown/Tool-Ausgabe). */
export function findFileTarget(start: ElLike | null | undefined): FileTarget | null {
  for (let el = start, depth = 0; el && depth < 30; el = el.parentElement, depth++) {
    const d = el.dataset ?? {}
    const runId = d.runId || undefined
    if (d.filePath) return { path: d.filePath, ...(runId ? { runId } : {}), ...(d.dir ? { dir: true } : {}), ...(d.f || d.dir ? { imBaum: true } : {}) }
    if (d.path && el.classList?.contains('file-link')) return { path: d.path }
  }
  return null
}

const isAbsPath = (p: string): boolean => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')

/** Pfad ohne Zeilenangabe ("src/a.ts:12-20" -> "src/a.ts"). */
export function plainPath(ref: string): string {
  return parsePathRef(ref).path.trim()
}

/** Relativer Pfad (mit "/"), sofern bekannt: aus der Pruefung, sonst der angezeigte, wenn er relativ und im Projekt ist. */
export function relativePath(target: FileTarget, info: FileMenuInfo | null | undefined): string | null {
  if (info?.allowed) return info.rel ?? null
  if (info && !info.allowed) return null
  const p = plainPath(target.path).replace(/\\/g, '/').replace(/^\.\//, '')
  if (!p || isAbsPath(p) || p === '..' || p.startsWith('../')) return null
  return p
}

/** Absoluter Pfad, sofern bekannt; sonst der Pfad wie angezeigt (Kopieren geht immer). */
export function absolutePath(target: FileTarget, info: FileMenuInfo | null | undefined): string {
  return info?.allowed && info.abs ? info.abs : plainPath(target.path)
}

/** Text der @-Erwaehnung (ohne Leerzeichen - die Erwaehnung endet am ersten Leerzeichen). */
export function mentionText(rel: string): string {
  return `@${rel.replace(/^\.\//, '')}`
}

export type FileMenuItemId = 'show' | 'tree' | 'editor' | 'open' | 'reveal' | 'copy' | 'copyRel' | 'mention' | 'changes'
export interface FileMenuItem { id: FileMenuItemId; label: string; title: string; enabled: boolean }

/**
 * Menuepunkte fuer eine Datei. info: undefined = Pruefung laeuft noch, null = Hauptprozess kennt den Kanal nicht (alt/Mock).
 * changedRunId: Lauf, der die Datei geaendert hat (dann gibt es „Änderungen anzeigen“). canMention: Eingabefeld vorhanden.
 */
export function fileMenuItems(o: { target: FileTarget; info: FileMenuInfo | null | undefined; changedRunId?: string | null; canMention?: boolean; /** false = neuer Chat ohne Unterhaltung */ hatChat?: boolean }): FileMenuItem[] {
  const { target, info } = o
  const checking = info === undefined
  const usable = !!info && info.allowed && info.exists
  const why = checking ? 'Forge prüft noch, ob es die Datei gibt …'
    : info === null ? 'Diese Version des Hauptprozesses kann das noch nicht.'
    : !info.allowed ? (info.reason ?? 'Die Datei liegt außerhalb des Projektordners.')
    : !info.exists ? 'Die Datei gibt es nicht (mehr) – z. B. gelöscht oder umbenannt. Nur der Pfad lässt sich kopieren.' : ''
  const rel = relativePath(target, info)
  const abs = absolutePath(target, info)
  const isDir = info?.isDir || !!target.dir
  const mentionOk = !!o.canMention && usable && !!rel && rel !== '.'
  const chat = o.hatChat !== false
  const items: FileMenuItem[] = [
    ...(isDir ? [] : [{ id: 'show' as const, label: 'Öffnen', enabled: usable, title: usable ? `Hier im Seitenfenster ansehen:\n${abs}` : why }]),
    { id: 'tree', label: 'Im Ordner zeigen', enabled: usable && !!rel, title: usable ? 'Den Dateibaum öffnen und die Datei darin zeigen.' : why },
    { id: 'mention', label: 'In die Nachricht einfügen', enabled: mentionOk,
      title: mentionOk ? `„${mentionText(rel!)}“ ins Eingabefeld schreiben${isDir ? '.' : ' – die Datei geht beim Senden als Anhang mit (wie bei der Auswahl mit „@“).'}`
        : !o.canMention ? 'Kein Eingabefeld offen.' : why || 'Nur für Dateien in den Ordnern des Projekts.' },
    { id: 'copy', label: 'Pfad kopieren', enabled: true, title: `Vollständigen Pfad in die Zwischenablage kopieren:\n${abs}` },
    { id: 'reveal', label: 'Im Explorer zeigen', enabled: usable, title: usable ? `Den Ordner im Datei-Explorer (Linux: Dateimanager) öffnen und die Datei markieren:\n${abs}` : why },
    ...(isDir || !chat ? [] : [{ id: 'editor' as const, label: 'Im Editor öffnen', enabled: usable, title: usable ? 'Im eigenen Editor öffnen (Standard: VS Code; änderbar unter Einstellungen → Allgemein → Dateien öffnen mit).' : why }]),
    ...(chat ? [{ id: 'open' as const, label: isDir ? 'Ordner im System öffnen' : 'Mit dem Standardprogramm öffnen', enabled: usable,
      title: usable ? `Mit dem Standardprogramm des Systems öffnen:\n${abs}\nProgramme und Skripte startet Forge nicht – sie werden nur im Ordner markiert.` : why }] : []),
    { id: 'copyRel', label: 'Relativen Pfad kopieren', enabled: !!rel,
      title: rel ? `Pfad relativ zum Projektordner kopieren:\n${rel}` : 'Die Datei liegt nicht im Projektordner – es gibt keinen relativen Pfad.' }
  ]
  if (o.changedRunId) items.push({ id: 'changes', label: 'Änderungen anzeigen', enabled: true, title: 'Panel „Änderungen“ für den Lauf öffnen, der diese Datei geändert hat: Diff ansehen und bei Bedarf zurücksetzen.' })
  return items
}
