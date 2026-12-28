// Welle 18 (App, Idee 18): Chat-Komfort wie am PC - "Zum Ende springen" mit Zaehler und Kopieren (Antworten und Code).
// Reine Helfer ohne React (testbar); Beschriftungen wie am PC (src/renderer/src/components/JumpToEnd.tsx).

/** Beschriftung neben dem Pfeil: '' = nur Pfeil. streaming = das Modell schreibt gerade. */
export function jumpLabel(newCount: number, streaming: boolean, note = ''): string {
  if (streaming) return 'Neue Antwort'
  const n = newCount === 1 ? '1 neue Nachricht' : newCount > 1 ? `${newCount > 99 ? '99+' : newCount} neue Nachrichten` : ''
  // Welle 33: z. B. „Prüfbericht da“ - kein Hochspringen, der Knopf sagt Bescheid
  return [n, note].filter(Boolean).join(' · ')
}

/** Neue Bloecke seit dem letzten Mal unten (nie negativ). */
export function newSinceBottom(count: number, seenAtBottom: number, atBottom: boolean): number {
  return atBottom ? 0 : Math.max(0, count - seenAtBottom)
}

/** Ist der Bereich (fast) ganz unten? Toleranz wie bisher in der App (80 px). */
export function isAtBottom(el: { scrollHeight: number; scrollTop: number; clientHeight: number }, tolerance = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < tolerance
}

interface ClipboardLike { writeText(text: string): Promise<void> }
interface DocLike {
  createElement(tag: 'textarea'): { value: string; setAttribute(n: string, v: string): void; style: Record<string, string>; select(): void; remove(): void }
  body: { appendChild(el: unknown): unknown } | null
  execCommand?(cmd: string): boolean
}

/**
 * Text in die Zwischenablage: zuerst navigator.clipboard (App laeuft im sicheren Kontext), sonst der alte Weg ueber ein
 * unsichtbares Textfeld (aeltere Android-WebViews). false = ging nicht.
 */
export async function copyText(
  text: string,
  clip: ClipboardLike | undefined = typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
  doc: DocLike | undefined = typeof document !== 'undefined' ? (document as unknown as DocLike) : undefined
): Promise<boolean> {
  try {
    if (clip) { await clip.writeText(text); return true }
  } catch { /* Rueckfall */ }
  try {
    if (!doc?.body || !doc.execCommand) return false
    const ta = doc.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    doc.body.appendChild(ta)
    ta.select()
    const ok = doc.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}
