// Welle 74: ein ruhiger Tooltip fuer ganz Forge. Statt der gelben bzw. weissen Kaestchen des Betriebssystems zeigt Forge den vorhandenen
// Hilfetext (title) selbst an - in Hell und Dunkel passend, mehrzeilig, nie abgeschnitten. Alle bestehenden title-Texte bleiben, wo sie sind.
import React, { useEffect, useRef, useState } from 'react'
import Portal from './Portal'
import { place } from '../../lib/place'

export const TIP_DELAY_MS = 500

interface Tip { text: string; el: HTMLElement }

export default function TooltipHost(): React.JSX.Element | null {
  const [tip, setTip] = useState<Tip | null>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let held: { el: HTMLElement; text: string; /** mit Tab erreicht, nicht mit der Maus */ taste: boolean } | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    // Der Text aendert sich, waehrend er offen ist (Wartezeile: Zahlen laufen mit): mitziehen, und unter der Maus nie das Kaestchen des Systems
    const mit = new MutationObserver(() => {
      const el = held?.el
      const text = el?.getAttribute('title')
      if (!held || !el || !text?.trim()) return
      if (!held.taste) el.removeAttribute('title')
      if (text === held.text) return
      held.text = text
      setTip((t) => (t?.el === el ? { el, text } : t))
    })
    const release = (): void => {
      mit.disconnect()
      if (timer) { clearTimeout(timer); timer = null }
      // Text zurueckgeben - ausser React hat inzwischen einen neuen gesetzt
      if (held && !held.el.hasAttribute('title')) held.el.setAttribute('title', held.text)
      held = null
      setTip(null)
      setAt(null)
    }
    const take = (el: HTMLElement, taste = false): void => {
      const text = el.getAttribute('title') ?? ''
      if (!text.trim()) return
      held = { el, text, taste }
      if (!taste) el.removeAttribute('title') // sonst kaeme zusaetzlich das Kaestchen des Systems (bei der Tastatur kommt keins, und Vorleser brauchen den Text)
      mit.observe(el, { attributes: true, attributeFilter: ['title'] })
      timer = setTimeout(() => { timer = null; if (held?.el === el && el.isConnected && !(el.hasAttribute('aria-haspopup') && el.getAttribute('aria-expanded') === 'true')) setTip({ text: held.text, el }) }, TIP_DELAY_MS)
    }
    // Die Maus ruht und die Seite schiebt etwas darunter (neue Zeile nach dem Senden, Rollen): kein Hilfetext, bis sie sich wirklich bewegt
    let ort: { x: number; y: number } | null = null
    let geschoben = false
    const bewegt = (e: MouseEvent): boolean => { const ja = !ort || ort.x !== e.clientX || ort.y !== e.clientY; ort = { x: e.clientX, y: e.clientY }; return ja }
    const over = (e: MouseEvent): void => {
      const target = e.target as Element | null
      const ruht = !bewegt(e)
      if (held && target && held.el.contains(target)) {
        const inner = target.closest<HTMLElement>('[title]')
        if (!inner || !held.el.contains(inner)) return
      }
      geschoben = ruht
      if (ruht) { if (!held?.taste) release(); return }
      release()
      const el = target?.closest?.<HTMLElement>('[title]')
      if (el && !(el instanceof HTMLIFrameElement)) take(el)
    }
    const move = (e: MouseEvent): void => {
      if (!bewegt(e) || !geschoben) return
      geschoben = false
      const el = held ? null : (e.target as Element | null)?.closest?.<HTMLElement>('[title]')
      if (el && !(el instanceof HTMLIFrameElement)) take(el)
    }
    // Mit Tab erreicht: Knoepfe, Links und Reiter erklaeren sich auch ohne Maus. Eingabefelder nicht, sonst kaeme es bei jedem Klick ins Schreibfeld
    let tab = false
    const key = (e: KeyboardEvent): void => { tab = e.key === 'Tab'; release() }
    const down = (): void => { tab = false; release() }
    const focus = (e: FocusEvent): void => {
      const el = e.target as HTMLElement | null
      if (!tab || !el?.matches?.('button[title], a[title], [role="tab"][title], [data-hilfe][title]') || !el.matches(':focus-visible')) return
      release()
      take(el, true)
    }
    const blur = (e: FocusEvent): void => { if (held?.taste && held.el === e.target) release() }
    const scroll = (): void => { if (!(held?.taste && timer)) release() } // Tab rollt selbst: der wartende Hilfetext bleibt
    const out = (e: MouseEvent): void => { if (held && !held.taste && !(e.relatedTarget instanceof Node && held.el.contains(e.relatedTarget))) release() }
    document.addEventListener('mouseover', over)
    document.addEventListener('mouseout', out)
    document.addEventListener('mousemove', move, { passive: true })
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blur)
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('blur', release)
    return () => {
      release()
      document.removeEventListener('mouseover', over)
      document.removeEventListener('mouseout', out)
      document.removeEventListener('mousemove', move)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', blur)
      document.removeEventListener('mousedown', down, true)
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('blur', release)
    }
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!tip || !el) return
    if (!tip.el.isConnected) { setTip(null); return }
    const p = place(tip.el.getBoundingClientRect(), el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight, 'bottom', 6)
    setAt({ left: p.left, top: p.top })
  }, [tip])
  if (!tip) return null
  return <Portal><div ref={ref} className="tooltip" role="tooltip" style={at ? { left: at.left, top: at.top } : { visibility: 'hidden' }}>{tip.text}</div></Portal>
}
