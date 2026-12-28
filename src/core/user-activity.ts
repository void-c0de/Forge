// Welle 72: "Der Benutzer ist da" - ein echtes Signal statt der Vermutung ueber Vorwaerm-Anfragen (150 Tasten in 5 Minuten ergaben
// vorher keine einzige Meldung, der automatische Pruefer hielt den tippenden Benutzer fuer abwesend und verdraengte seinen Chat).
// Gemeinsam fuer das PC-Fenster und die Android-App: hoert passiv auf Tippen, Zeiger, Mausrad und Beruehrung und meldet hoechstens
// alle ACTIVITY_THROTTLE_MS. Je Ereignis nur ein Zeitvergleich - kein Layout, kein Zustand, keine Neuzeichnung.
// Absichtlich NICHT 'scroll': das feuert auch, wenn Forge beim Streamen selbst mitscrollt.

export const ACTIVITY_THROTTLE_MS = 5000

type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

const editable = (t: EventTarget | null): boolean => {
  const el = t as { tagName?: string; isContentEditable?: boolean } | null
  return !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable === true)
}

/** Meldet Aktivitaet an send(typing). typing = Eingabe in einem Textfeld. Rueckgabe: abmelden. */
export function startActivityReports(target: Target, send: (typing: boolean) => void, o: { throttleMs?: number; now?: () => number } = {}): () => void {
  const now = o.now ?? Date.now
  const gap = o.throttleMs ?? ACTIVITY_THROTTLE_MS
  let any = -Infinity
  let typed = -Infinity
  let x = NaN
  let y = NaN
  const note = (typing: boolean): void => {
    const t = now()
    if (t - (typing ? typed : any) < gap) return
    any = t
    if (typing) typed = t
    try { send(typing) } catch { /* nur ein Hinweis */ }
  }
  const onKey = (e: Event): void => note(editable(e.target))
  const onPoint = (): void => note(false)
  // Chromium schickt auch dann pointermove, wenn sich nur der Inhalt unter der ruhenden Maus bewegt - das ist kein Benutzer
  const onMove = (e: Event): void => {
    const p = e as unknown as { screenX: number; screenY: number }
    if (p.screenX === x && p.screenY === y) return
    const first = Number.isNaN(x)
    x = p.screenX
    y = p.screenY
    if (!first) note(false)
  }
  const list: [string, (e: Event) => void][] = [['keydown', onKey], ['input', onKey], ['pointerdown', onPoint], ['wheel', onPoint], ['touchmove', onPoint], ['pointermove', onMove]]
  const opt = { capture: true, passive: true }
  for (const [n, fn] of list) target.addEventListener(n, fn, opt)
  return () => { for (const [n, fn] of list) target.removeEventListener(n, fn, opt) }
}
