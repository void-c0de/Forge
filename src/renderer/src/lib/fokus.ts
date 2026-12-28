// Schreibmarke: Nach dem Start, nach „Neuer Chat“, beim Oeffnen eines Chats und nach dem Schliessen eines Dialogs steht sie im
// Eingabefeld - man kann sofort tippen. Wer gerade in ein anderes Feld schreibt (Umbenennen, Suche), dem wird sie nicht genommen.
import { useEffect, useRef } from 'react'
import { openDialogs, useLayers } from './layers'
import { useStore } from '../state/store'

const FELD = '.composer textarea'
export function schreibmarke(): void {
  if (openDialogs() > 0) return
  const a = document.activeElement
  if (a instanceof HTMLElement && a !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return
  const ta = document.querySelector<HTMLTextAreaElement>(FELD)
  if (!ta || ta.disabled) return
  ta.focus({ preventScroll: true })
  const n = ta.value.length
  ta.setSelectionRange(n, n)
}

/** Nach Enter, Esc oder Entf verschwindet das Element mit dem Fokus. Damit die naechste Taste nicht ins Leere geht: nach dem Zeichnen dorthin -
 *  aber nur, wenn der Fokus wirklich weg ist (nach dem Loeschen des offenen Chats steht er schon im Eingabefeld). */
export function fokusWennWeg(ziel: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const a = document.activeElement
    if (!a || a === document.body) ziel()?.focus()
  }))
}
const chatZeile = (id: string | undefined): HTMLElement | null => (id ? document.querySelector<HTMLElement>(`.side .sb-item[data-id="${CSS.escape(id)}"]`) : null)
/** Zeile loeschen, die in der Leiste gerade den Fokus hat: danach steht er auf der naechsten (sonst der vorigen), geoeffnet wird sie nicht. */
export async function loescheMitTaste(zeile: HTMLElement, weg: readonly string[], loeschen: () => void | Promise<void>): Promise<void> {
  const alle = [...document.querySelectorAll<HTMLElement>('.side .sb-item')].filter((e) => !e.closest('.klapp:not(.auf)'))
  const i = alle.indexOf(zeile)
  const bleibt = (e: HTMLElement): boolean => !weg.includes(e.dataset.id ?? '')
  const id = (alle.slice(i + 1).find(bleibt) ?? alle.slice(0, Math.max(0, i)).reverse().find(bleibt))?.dataset.id
  await loeschen()
  fokusWennWeg(() => chatZeile(id))
}
export const fokusChatZeile = (id: string): void => fokusWennWeg(() => chatZeile(id))

export function useSchreibmarke(): void {
  const n = useStore((s) => s.fokusFeld)
  useEffect(() => {
    // erst nachdem das neue Eingabefeld gezeichnet ist und Menues ihren Fokus zurueckgegeben haben
    const t = setTimeout(schreibmarke, 0)
    return () => clearTimeout(t)
  }, [n])
  // Aus den Einstellungen oder dem Gedaechtnis zurueck (Esc, Alt links): Mit der Seite verschwand das Feld mit dem Fokus. Steht er dagegen noch
  // auf einem Knopf der Leiste, bleibt er dort.
  const seite = useStore((s) => s.settingsOpen || s.memoryOpen)
  const warSeite = useRef(seite)
  useEffect(() => {
    if (warSeite.current && !seite) fokusWennWeg(() => { schreibmarke(); return null })
    warSeite.current = seite
  }, [seite])
  const dialoge = useLayers(openDialogs)
  const vorher = useRef(dialoge)
  useEffect(() => {
    const war = vorher.current
    vorher.current = dialoge
    if (dialoge > 0 || war === 0) return
    const t = setTimeout(schreibmarke, 0)
    return () => clearTimeout(t)
  }, [dialoge])
}
