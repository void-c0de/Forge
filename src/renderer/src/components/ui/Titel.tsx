// Titel eines Chats (Leiste links, Kopf): gewoehnlicher Text. Wechselt Forge ihn, waehrend er zu sehen ist, laeuft einmal der Effekt „Glut“
// (lib/titel-effekt.ts) - in Leiste und Kopf zugleich. Kein Effekt beim eigenen Umbenennen, beim Oeffnen eines anderen Chats (der Aufrufer
// gibt je Chat einen eigenen key) und bei „weniger Bewegung“. Schreibt das Modell gerade, wartet der Wechsel bis zum naechsten Schritt. GSAP wird erst beim ersten Wechsel geladen und schlaeft danach wieder.
import React, { useLayoutEffect, useRef } from 'react'
import { animOn } from '../../lib/anim'
import { taktAn } from '../../lib/takt'
import { titelSetzen, wartenBisStill, type GsapQuelle } from '../../lib/titel-effekt'
import { abonniere, getState } from '../../state/store'

type Echt = typeof import('gsap').gsap
let gsap: Echt | null = null
let takt: (() => void) | null = null
let laedt: Promise<Echt | null> | null = null
const quelle: GsapQuelle = {
  da: () => gsap,
  lade: () => (laedt ??= import('gsap').then((m) => { gsap = m.gsap; return gsap }, () => { laedt = null; return null })),
  // GSAPs eigener Taktgeber schlaeft immer: Die Schlaege kommen vom gemeinsamen Takt (lib/takt.ts), hoechstens 60 je Sekunde und gar
  // keine, wenn niemand hinsieht. Eine neue Bewegung weckt ihn, darum nach jedem Beginn wieder schlafen legen.
  anTakt: () => { gsap?.ticker.sleep(); takt ??= taktAn(() => gsap?.ticker.tick()) },
  ruhe: () => { takt?.(); takt = null; gsap?.ticker.sleep() },
  warte: wartenBisStill(() => { const s = getState(); return s.liveText || s.liveDenkt }, abonniere)
}
/** Fuer Tests und Messung: Ist GSAP schon geladen? */
export const gsapGeladen = (): boolean => gsap !== null

export interface TitelProps { title: string; /** Titel stammt von Forge (nicht selbst umbenannt): Ein Wechsel darf auffallen. */ vonForge?: boolean; className?: string }

export default function Titel({ title, vonForge = false, className }: TitelProps): React.JSX.Element {
  const el = useRef<HTMLSpanElement>(null)
  const stand = useRef({ zuSehen: title })
  useLayoutEffect(() => (el.current ? titelSetzen(el.current, stand.current, title, vonForge && animOn(), quelle) : undefined), [title, vonForge])
  return <span ref={el} className={`title-text${className ? ` ${className}` : ''}`}>{title}</span>
}
