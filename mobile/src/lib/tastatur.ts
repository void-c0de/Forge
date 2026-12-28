// Bildschirmtastatur: ist sie offen, gleitet die Leiste weg und das Eingabefeld sitzt direkt ueber ihr; geht sie zu, kommt die Leiste
// wieder - auch wenn Android die Tastatur mit "Zurueck" schliesst und das Feld dabei den Zeiger behaelt (dann wird es losgelassen).
const FELD = '#feld,#neu,.kbd'

export function tastaturAn(ph: HTMLElement, neu: () => void): () => void {
  let uhr: ReturnType<typeof setTimeout> | undefined
  let voll = window.innerHeight
  let klein = false
  const setze = (an: boolean): void => { if (ph.classList.contains('kb') !== an) { ph.classList.toggle('kb', an); neu() } }
  const rein = (e: FocusEvent): void => { if ((e.target as Element).matches?.(FELD)) { clearTimeout(uhr); setze(true) } }
  const raus = (e: FocusEvent): void => { if ((e.target as Element).matches?.(FELD)) { clearTimeout(uhr); uhr = setTimeout(() => setze(false), 90) } }
  const hoehe = (): void => {
    const h = window.innerHeight
    voll = Math.max(voll, h)
    if (h < voll - 120) { klein = true; return }
    if (!klein) return
    klein = false // Fenster ist wieder ganz hoch: Tastatur ist zu
    const f = document.activeElement as HTMLElement | null
    if (f?.matches?.(FELD)) f.blur()
  }
  const dreh = (): void => { voll = window.innerHeight; klein = false }
  ph.addEventListener('focusin', rein)
  ph.addEventListener('focusout', raus)
  addEventListener('resize', hoehe)
  screen.orientation?.addEventListener?.('change', dreh)
  return () => { clearTimeout(uhr); ph.removeEventListener('focusin', rein); ph.removeEventListener('focusout', raus); removeEventListener('resize', hoehe); screen.orientation?.removeEventListener?.('change', dreh) }
}
