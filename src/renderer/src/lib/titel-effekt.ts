// Titelwechsel „Glut“ (docs/design/quelle/titel-effekt.js, Werte 1:1), gleich am PC und am Handy: Die alten Buchstaben sinken weg, die neuen
// steigen in der Signalfarbe auf und kuehlen auf die Textfarbe ab. Danach steht wieder ganz normaler Text da (Auslassungspunkte, Kopieren).
// Ohne React und ohne Import von GSAP: Das bringt der Aufrufer mit - am PC erst beim ersten Wechsel geladen (components/ui/Titel.tsx), in
// der App fest eingebaut (mobile/src/components/Titel.tsx).
interface Zeitleiste {
  to(ziel: ArrayLike<Element>, werte: object, wann?: number): Zeitleiste
  fromTo(ziel: ArrayLike<Element>, von: object, bis: object, wann?: number): Zeitleiste
  kill(): unknown
}
/** Was der Effekt von GSAP braucht. */
export interface Gsap { timeline(o?: object): Zeitleiste }
export interface GsapQuelle {
  /** schon geladen? */
  da(): Gsap | null
  lade(): Promise<Gsap | null>
  /** letzter Effekt vorbei */
  ruhe?(): void
  /** Ein Effekt hat begonnen: den Taktgeber von GSAP durch den gemeinsamen Takt des Fensters ersetzen. */
  anTakt?(): void
  /** Schreibt das Modell gerade? Dann wartet der Wechsel und los kommt spaeter; Rueckgabe: abbestellen. undefined = gleich. */
  warte?(los: () => void): (() => void) | undefined
}

/** So lange muss es still sein, bis ein wartender Wechsel faehrt: Erst steht die fertige Antwort da, und die naechste laeuft nicht schon ein. */
const STILLE_MS = 100
/**
 * Titelwechsel zurueckstellen, solange Text oder Gedanken einlaufen: Der laufende Text braucht seine 60 Bilder selbst. Bis dahin steht der alte
 * Titel da, der Effekt kommt beim naechsten Schritt bzw. am Ende. Kein Zeitgeber, solange geschrieben wird.
 */
export function wartenBisStill(schreibt: () => boolean, abonniere: (l: () => void) => () => void): NonNullable<GsapQuelle['warte']> {
  return (los) => {
    if (!schreibt()) return undefined
    let uhr: ReturnType<typeof setTimeout> | undefined
    const ab = abonniere(() => {
      if (schreibt()) { clearTimeout(uhr); uhr = undefined } else uhr ??= setTimeout(() => { ab(); los() }, STILLE_MS)
    })
    return () => { clearTimeout(uhr); ab() }
  }
}

/** Laenger faehrt nichts ein: Was dahinter kaeme, ist in der Leiste ohnehin abgeschnitten. */
const ZEICHEN_MAX = 48

/** Ist dieser Titel gerade zu sehen? Zugeklappt, weggescrollt oder Fenster verdeckt = kein Effekt, nur neuer Text. */
export function sichtbar(e: HTMLElement): boolean {
  if (document.hidden || !e.isConnected) return false
  const r = e.getBoundingClientRect()
  if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) return false
  // in einem zugeklappten oder gescrollten Kasten: die Mitte der Zeile muss hineinragen
  const y = r.top + r.height / 2
  for (let p = e.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue
    const b = p.getBoundingClientRect()
    if (y < b.top || y > b.bottom) return false
  }
  return true
}

function zeile(text: string): HTMLSpanElement {
  const s = document.createElement('span')
  s.style.cssText = 'grid-area:1/1;white-space:pre;display:block'
  for (const c of [...text].slice(0, ZEICHEN_MAX)) {
    const b = document.createElement('span')
    b.textContent = c
    b.style.display = 'inline-block'
    b.style.whiteSpace = 'pre'
    s.append(b)
  }
  return s
}

/** `var(--live)` und die Textfarbe als fertige Farbe - light-dark() kann GSAP nicht mischen. */
function farbe(e: HTMLElement, wert: string): string {
  const p = document.createElement('i')
  p.style.color = wert
  e.append(p)
  const c = getComputedStyle(p).color
  p.remove()
  return c
}

/**
 * Wechselt den Text von e sichtbar von alt nach neu. Rueckgabe beendet sofort und sauber (zweiter Wechsel, Chat gewechselt): Es steht der
 * neue Text da, kein Rest. fertig kommt in jedem Fall genau einmal.
 */
export function titelWechsel(e: HTMLElement, alt: string, neu: string, g: Gsap, fertig?: () => void): () => void {
  const ink = getComputedStyle(e).color
  const A = zeile(alt), B = zeile(neu)
  const w = document.createElement('span')
  w.setAttribute('aria-hidden', 'true')
  w.style.cssText = 'display:inline-grid;overflow:hidden;vertical-align:bottom;max-width:100%'
  w.append(A, B)
  // Vorlesen: waehrend des Effekts steht der neue Titel als ganzer Text da, nur nicht sichtbar
  const lesen = document.createElement('span')
  lesen.textContent = neu
  lesen.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap'
  e.textContent = ''
  e.append(w, lesen)
  const glut = farbe(e, 'var(--live)')
  const n = B.children.length || 1
  const takt = Math.min(0.024, 0.5 / n)
  let vorbei = false
  const ende = (): void => {
    if (vorbei) return
    vorbei = true
    tl.kill()
    e.textContent = neu
    fertig?.()
  }
  const tl = g.timeline({ onComplete: ende })
  tl.to(A.children, { yPercent: 70, opacity: 0, duration: 0.26, ease: 'power2.in', stagger: takt / 2 }, 0)
    .fromTo(B.children, { yPercent: -85, opacity: 0, color: glut }, { yPercent: 0, opacity: 1, duration: 0.5, ease: 'power3.out', stagger: takt }, 0.16)
    .to(B.children, { color: ink, duration: 0.6, ease: 'power1.inOut', stagger: takt }, 0.5)
  return ende
}

let laufen = 0
/** So viele Titel wechseln gerade (Tests und Messung). */
export const titelLaufen = (): number => laufen

/**
 * Titel eines Elements auf den neuen Stand bringen - mit Effekt, wenn es darf und zu sehen ist, sonst einfach als Text. stand merkt sich,
 * was gerade dasteht (gehoert zum Element). Rueckgabe: aufraeumen (naechster Wechsel, Chat gewechselt).
 */
export function titelSetzen(e: HTMLElement, stand: { zuSehen: string }, neu: string, darf: boolean, quelle: GsapQuelle): (() => void) | undefined {
  const alt = stand.zuSehen
  const nurText = (): void => { stand.zuSehen = neu; if (e.textContent !== neu || e.childElementCount) e.textContent = neu }
  if (alt === neu || !darf || !sichtbar(e)) { nurText(); return undefined }
  let ende: (() => void) | null = null
  let weg = false
  const los = (g: Gsap): void => {
    laufen++
    stand.zuSehen = neu
    ende = titelWechsel(e, alt, neu, g, () => { if (--laufen === 0) quelle.ruhe?.() })
    if (laufen > 0) quelle.anTakt?.()
  }
  const start = (): void => {
    const g = quelle.da()
    if (g) { los(g); return }
    e.textContent = alt // bis GSAP da ist (einmal, aus der eigenen Datei), bleibt der alte Titel stehen
    void quelle.lade().then((x) => {
      if (weg) return
      if (x && sichtbar(e)) los(x)
      else nurText()
    })
  }
  const warten = quelle.warte?.(() => { if (sichtbar(e)) start(); else nurText() })
  if (warten) e.textContent = alt
  else start()
  return () => { weg = true; warten?.(); ende?.() }
}
