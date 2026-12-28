// Titel eines Chats in der App (Liste, Chat-Kopf): gewoehnlicher Text. Wechselt Forge ihn, waehrend er zu sehen ist, laeuft einmal der Effekt
// „Glut“ - dieselbe Funktion wie am PC (src/renderer/src/lib/titel-effekt.ts), GSAP wird erst beim ersten Wechsel geladen und schlaeft ohne
// Arbeit von selbst. Kein Effekt beim eigenen Umbenennen, beim Oeffnen eines anderen Chats (key={id} setzen) und bei „weniger Bewegung“.
import React, { useLayoutEffect, useRef } from 'react'
import { reducedMotion } from '../lib/native'
import { abonniere, getState } from '../state/store'
import { titelSetzen, wartenBisStill, type Gsap, type GsapQuelle } from '../../../src/renderer/src/lib/titel-effekt'

/** wie am PC: Schreibt das Modell gerade, wartet der Wechsel */
const warte = wartenBisStill(() => { const s = getState(); return !!(s.liveContent || s.liveReasoning) }, abonniere)
// GSAP kommt erst beim ersten Wechsel (eigenes Stueck in der App, nicht aus dem Netz)
let g: Gsap | null = null
const quelle: GsapQuelle = { da: () => g, lade: async () => (g ??= (await import('gsap')).default), warte }

export interface TitelProps { title: string; /** Titel stammt von Forge (nicht selbst umbenannt): Ein Wechsel darf auffallen. */ vonForge?: boolean; className?: string; style?: React.CSSProperties }

export default function Titel({ title, vonForge = false, className, style }: TitelProps): React.JSX.Element {
  const el = useRef<HTMLSpanElement>(null)
  const stand = useRef({ zuSehen: title })
  useLayoutEffect(() => (el.current ? titelSetzen(el.current, stand.current, title, vonForge && !reducedMotion(), quelle) : undefined), [title, vonForge])
  return <span ref={el} className={`title-text${className ? ` ${className}` : ''}`} style={style}>{title}</span>
}
