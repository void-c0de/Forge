// Rechtsklick-Menue fuer Dateien (Dateibaum, Schritt-Zeilen, Endzeile, Änderungen, Anhaenge, Kopf der Datei-Ansicht, Dateipfade in Antworten).
// EIN Menue fuer alle Stellen: Sie markieren den Pfad nur mit data-file-path (bzw. .file-link[data-path] aus Markdown/Tool-Ausgabe), dieser
// Baustein hoert zentral auf Rechtsklick, Umschalt+F10 und die Kontextmenue-Taste; „⋯“ in der Datei-Ansicht oeffnet es ueber dateiMenue().
// Ob die Datei existiert und zum Projekt gehoert, prueft der Hauptprozess erst beim Oeffnen. Vorlage: fmenu in docs/design/quelle/logik.js.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { FileMenuInfo } from '../../../core/types'
import { getApi } from '../state/api'
import { getState, insertIntoComposer, openFile, revealInTree, toast, errText } from '../state/store'
import { bereich, zeigeImExplorer } from '../state/ordner'
import { absolutePath, fileMenuItems, findFileTarget, plainPath, relativePath, type ElLike, type FileMenuItem, type FileTarget } from '../lib/filemenu'
import { erwaehnung, stelleVon, vollPfad, zeigePfad } from '../lib/baum'
import { openFileInEditor } from '../lib/editor'
import ContextMenu, { isContextMenuKey } from './ui/ContextMenu'
import type { MenuAction, MenuEntry } from './ui/Menu'
import type { IconName } from './ui/Icon'
import { openChanges, runChangingFile } from './ChangesPanel'
import { copyText } from './Markdown'

export interface FileMenuState { target: FileTarget; x: number; y: number; viaKey: boolean; info: FileMenuInfo | null | undefined; sessionId: string | null; mehr?: MenuAction[] }

/** Im neuen Chat gibt es noch keine Unterhaltung, die der Hauptprozess pruefen koennte - Dateien aus dem Baum gibt es aber sicher. */
function ausBaum(path: string): FileMenuInfo | null {
  const { folders } = bereich()
  const z = stelleVon(folders, plainPath(path))
  return z ? { allowed: true, abs: vollPfad(folders[z.i]!, z.rel), rel: zeigePfad(folders[z.i]!, z.rel), exists: true, isDir: false } : null
}

/** Zustand + Oeffnen/Schliessen des Datei-Menues (Pruefung beim Hauptprozess, spaete Antworten verwerfen). */
export function useFileContextMenu(): { menu: FileMenuState | null; open: (target: FileTarget, x: number, y: number, viaKey: boolean, mehr?: MenuAction[]) => void; close: () => void } {
  const [menu, setMenu] = useState<FileMenuState | null>(null)
  const nonce = useRef(0)
  const open = useCallback((target: FileTarget, x: number, y: number, viaKey: boolean, mehr?: MenuAction[]): void => {
    const n = ++nonce.current
    const sessionId = getState().session?.id ?? null
    const stat = getApi().files.menuStat
    setMenu({ target, x, y, viaKey, mehr, info: stat && sessionId ? undefined : sessionId ? null : ausBaum(target.path), sessionId })
    if (!stat || !sessionId) return
    stat({ sessionId, path: plainPath(target.path) })
      .then((info) => { if (nonce.current === n) setMenu((m) => (m ? { ...m, info } : m)) })
      .catch((e: unknown) => { if (nonce.current === n) setMenu((m) => (m ? { ...m, info: { allowed: false, reason: errText(e), exists: false, isDir: false } } : m)) })
  }, [])
  const close = useCallback((): void => { nonce.current++; setMenu(null) }, [])
  return { menu, open, close }
}

async function runItem(id: FileMenuItem['id'], m: FileMenuState, changedRunId: string | null): Promise<void> {
  const rel = relativePath(m.target, m.info)
  const abs = absolutePath(m.target, m.info)
  switch (id) {
    case 'show': void openFile(m.target.path); return
    case 'tree': revealInTree(m.target.path); return
    case 'editor': await openFileInEditor(m.target.path); return
    case 'open':
    case 'reveal': {
      if (id === 'reveal' && !m.sessionId) { await zeigeImExplorer(abs); return }
      const act = getApi().files.menuAction
      if (!act || !m.sessionId) return
      try {
        const r = await act({ sessionId: m.sessionId, path: plainPath(m.target.path), action: id })
        if (r.message) toast(r.message, r.ok ? 'info' : 'error')
      } catch (e) { toast(`${id === 'open' ? 'Öffnen' : 'Im Explorer zeigen'} fehlgeschlagen: ${errText(e)}`, 'error') }
      return
    }
    case 'copy':
    case 'copyRel':
      toast(await copyText(id === 'copy' ? abs : rel ?? '') ? 'Pfad kopiert' : 'Kopieren ging nicht – die Zwischenablage ist gesperrt.', 'info')
      return
    case 'mention':
      if (rel) insertIntoComposer(erwaehnung(rel), { inline: true, ...(m.info?.isDir || /\s/.test(rel) ? {} : { mention: { rel, abs } }) })
      return
    case 'changes':
      if (changedRunId) openChanges(changedRunId)
  }
}

const ICON: Record<FileMenuItem['id'], IconName> = { show: 'file', tree: 'folder', mention: 'note', copy: 'clip', reveal: 'bg', editor: 'pen', open: 'extern', copyRel: 'clip', changes: 'pen' }

/** Das Menue selbst - dasselbe Kontextmenue wie ueberall (components/ui/ContextMenu.tsx). */
export function FileContextMenu({ menu, onClose }: { menu: FileMenuState; onClose: () => void }): React.JSX.Element {
  const changedRunId = menu.target.runId ?? runChangingFile(menu.target.path)
  const items = fileMenuItems({ target: menu.target, info: menu.info, changedRunId, canMention: true, hatChat: !!menu.sessionId })
  const name = plainPath(menu.target.path).split(/[\\/]/).pop() || menu.target.path
  const zeile = (id: FileMenuItem['id']): MenuEntry => {
    const it = items.find((x) => x.id === id)
    return it ? { id, icon: ICON[id], label: it.label, hint: it.title, keys: id === 'mention' ? '@' : undefined, disabled: !it.enabled, run: () => void runItem(id, menu, changedRunId) } : null
  }
  const weitere = [zeile('open'), zeile('copyRel')].filter(Boolean)
  return (
    <ContextMenu at={menu} label={`Datei ${name}`} className="file-ctx-menu" onClose={onClose}
      entries={[zeile('show'), menu.target.imBaum ? null : zeile('tree'), zeile('mention'), zeile('copy'), zeile('changes'), ...(menu.mehr ?? []), { sep: true }, zeile('reveal'), zeile('editor'), ...(weitere.length ? [{ icon: 'dots' as const, label: 'Weiteres', sub: weitere }] : [])]} />
  )
}

let oeffner: ((target: FileTarget, x: number, y: number, viaKey: boolean, mehr?: MenuAction[]) => void) | null = null
/** Dasselbe Menue an einem Knopf („⋯“); mehr = zusaetzliche Punkte dieser Stelle. */
export function dateiMenue(target: FileTarget, at: { x: number; y: number }, mehr: MenuAction[] = []): void { oeffner?.(target, at.x, at.y, true, mehr) }

/** Einmal in App eingehaengt: hoert auf Rechtsklick/Umschalt+F10 ueber Dateipfaden und zeigt das Menue. */
export default function FileContextMenuHost(): React.JSX.Element | null {
  const { menu, open, close } = useFileContextMenu()
  useEffect(() => {
    oeffner = open
    const onCtx = (e: MouseEvent): void => {
      const t = findFileTarget(e.target as unknown as ElLike)
      if (!t) return
      e.preventDefault()
      open(t, e.clientX, e.clientY, false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!isContextMenuKey(e)) return
      const el = document.activeElement as HTMLElement | null
      if (!el || el.closest('.file-ctx-menu')) return
      // fokussiertes Element selbst (Datei-Link) oder Knopf, der einen Pfad enthaelt (Zeile in „Geänderte Dateien“, Tool-Kopf)
      const holder = findFileTarget(el as unknown as ElLike) ? el : el.querySelector<HTMLElement>('[data-file-path], .file-link[data-path]')
      const t = holder ? findFileTarget(holder as unknown as ElLike) : null
      if (!t || !holder) return
      e.preventDefault()
      e.stopPropagation()
      const r = holder.getBoundingClientRect()
      open(t, r.left + 8, r.bottom + 2, true)
    }
    document.addEventListener('contextmenu', onCtx)
    document.addEventListener('keydown', onKey, true)
    return () => { oeffner = null; document.removeEventListener('contextmenu', onCtx); document.removeEventListener('keydown', onKey, true) }
  }, [open])
  return menu ? <FileContextMenu menu={menu} onClose={close} /> : null
}
