import React, { useMemo } from 'react'
import { renderMarkdownCached } from '../lib/markdown'
import { openFile, toast } from '../state/store'
import { openFileInEditor } from '../lib/editor'
import { copySource } from '../lib/exact'

/** Welle 18: Text in die Zwischenablage; false = nicht moeglich (z. B. vom System verweigert). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

// Code nach rechts gerollt: die Zeilennummern bleiben stehen (chat.css .quer), auch wenn die Maus den Block verlaesst.
if (typeof document !== 'undefined') document.addEventListener('scroll', (e) => {
  const t = e.target
  if (t instanceof HTMLPreElement) t.parentElement?.classList.toggle('quer', t.scrollLeft > 0)
}, { capture: true, passive: true })

// Klick-Delegation: Dateipfade oeffnen die Vorschau (Strg+Klick: im eigenen Editor, Welle 18), Kopieren-Buttons kopieren den
// Codeblock (ohne Zeilennummern).
export function handleContentClick(e: React.MouseEvent<HTMLElement>): void {
  const target = e.target as HTMLElement
  const link = target.closest<HTMLElement>('.file-link')
  if (link?.dataset.path) {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) void openFileInEditor(link.dataset.path)
    else void openFile(link.dataset.path)
    return
  }
  const copy = target.closest<HTMLButtonElement>('.code-copy')
  if (copy) {
    // Welle 18d: Original aus data-raw (bytegenau, ohne Zeilennummern); textContent nur als Rueckfall
    const code = copySource(copy)
    void copyText(code).then((ok) => {
      if (!ok) { toast('Kopieren nicht möglich – bitte den Code markieren und mit Strg C kopieren.', 'error'); return }
      copy.textContent = 'Kopiert'
      copy.classList.add('done')
      setTimeout(() => { copy.textContent = 'Kopieren'; copy.classList.remove('done') }, 1400)
    })
  }
}

/** Welle 18: Mittelklick auf einen Dateipfad (Link mit href="#") wuerde ein neues Fenster versuchen - stattdessen nichts. */
export function handleContentAuxClick(e: React.MouseEvent<HTMLElement>): void {
  if (e.button === 1 && (e.target as HTMLElement).closest('.file-link')) e.preventDefault()
}

/** Fertiger Text. Laufender Text: components/LiveText.tsx. */
function MarkdownImpl({ source, className }: { source: string; className?: string }): React.JSX.Element {
  const html = useMemo(() => (source ? renderMarkdownCached(source) : ''), [source])
  return <div className={`md ${className ?? ''}`} onClick={handleContentClick} onAuxClick={handleContentAuxClick} dangerouslySetInnerHTML={{ __html: html }} />
}

// Welle 47: gleiche Quelle -> kein erneutes Zeichnen (lange Chats)
const Markdown = React.memo(MarkdownImpl)
export default Markdown
