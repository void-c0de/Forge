// Liste ordnet sich neu: Jede Zeile faehrt von ihrem alten an ihren neuen Platz, neue blenden ein (Vorlage: gleiten in
// docs/design/quelle/titel-effekt.js, 0,36 s). Ohne React, fuer PC (lib/umordnen.tsx) und App (mobile/src/components/Umordnen.tsx).
//
// Im Dokument: Zeilen tragen data-k (eindeutig, bleibt beim Umordnen gleich), ein Kasten mit mehreren Zeilen (Projekt) zusaetzlich
// data-block. Ein Projekt faehrt als Ganzes, seine Chats nur um das, was sie sich IN ihm verschieben - so schneidet kein Rand eine Zeile an.
// Bewegt wird nur, was zu sehen ist, und nur per transform/Deckkraft im Browser selbst (danach 0 Bilder). Klicks gehen die ganze Zeit durch:
// Solange eine Taste oder ein Finger auf der Liste liegt, halten die Zeilen an - sonst glitte die getroffene weg und der Klick ginge verloren.

// power3.out wie in der Vorlage
const FAHRT = { duration: 360, easing: 'cubic-bezier(.165, .84, .44, 1)' } as const
const NEU = { duration: 340, easing: FAHRT.easing } as const

export type Plaetze = Map<string, number>
const laufend = new WeakMap<HTMLElement, Animation[]>()
/** Zugeklapptes bleibt aussen vor: Dort ist nichts zu sehen, und beim Aufklappen fahren die Zeilen ohnehin mit. */
const zeilen = (kasten: HTMLElement): HTMLElement[] => [...kasten.querySelectorAll<HTMLElement>('[data-k]')].filter((e) => e.offsetHeight !== 0 && !e.closest('.klapp:not(.auf)'))

const gehalten = new WeakSet<HTMLElement>()
function halteBeimDruecken(kasten: HTMLElement): void {
  if (gehalten.has(kasten)) return
  gehalten.add(kasten)
  kasten.addEventListener('pointerdown', () => {
    const faehrt = (laufend.get(kasten) ?? []).filter((a) => a.playState === 'running')
    if (!faehrt.length) return
    for (const a of faehrt) a.pause()
    // erst nach dem Klick weiter (der kommt nach dem Loslassen)
    const weiter = (): void => {
      for (const t of ['pointerup', 'pointercancel', 'dragend']) window.removeEventListener(t, weiter, true)
      setTimeout(() => { for (const a of faehrt) if (a.playState === 'paused') a.play() }, 0)
    }
    for (const t of ['pointerup', 'pointercancel', 'dragend']) window.addEventListener(t, weiter, true)
  }, true)
}

/** VOR der Aenderung: wo steht was? */
export function plaetze(kasten: HTMLElement): Plaetze {
  return new Map(zeilen(kasten).map((e) => [e.dataset.k!, e.getBoundingClientRect().top]))
}

/** NACH der Aenderung: von dort an den neuen Platz gleiten. */
export function gleiteVon(kasten: HTMLElement, vor: Plaetze): void {
  if (!vor.size) return
  for (const a of laufend.get(kasten) ?? []) a.finish() // steht damit ohne transform da
  const k = kasten.getBoundingClientRect()
  const drin = (oben: number, unten: number): boolean => unten > k.top - 40 && oben < k.bottom + 8
  // erst alles messen, dann alles bewegen (sonst rechnet der Browser je Zeile einmal neu)
  const plan: [HTMLElement, number | null][] = []
  let block = null as HTMLElement | null
  let mit = 0 // so weit faehrt der Kasten der naechsten Zeilen schon selbst; NaN = er blendet als Ganzes ein
  for (const e of zeilen(kasten)) {
    const r = e.getBoundingClientRect()
    const war = vor.get(e.dataset.k!)
    const dy = war === undefined ? null : war - r.top
    if (e.dataset.block !== undefined) { block = e; mit = dy ?? NaN } else if (!block?.contains(e)) mit = 0
    const eigen = e === block || dy === null ? dy : dy - (Number.isNaN(mit) ? 0 : mit)
    if (eigen === null) { if (drin(r.top, r.bottom) && (e === block || !Number.isNaN(mit))) plan.push([e, null]) }
    else if (Math.abs(eigen) > 1 && (drin(r.top, r.bottom) || drin(r.top + dy!, r.bottom + dy!))) plan.push([e, eigen])
  }
  const neu: Animation[] = []
  for (const [e, y] of plan) {
    const a = y === null
      ? e.animate?.([{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], NEU)
      : e.animate?.([{ transform: `translateY(${y}px)` }, { transform: 'none' }], FAHRT)
    if (a) neu.push(a)
  }
  laufend.set(kasten, neu)
  if (neu.length) halteBeimDruecken(kasten)
}
