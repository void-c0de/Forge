// Welle 74: der wachsende Teil eines laufenden Auftrags - Gedanke, Antwort, Code beim Schreiben, Wartezeile. Eigene Bauteile, damit beim
// Einlaufen des Texts keine Zeile des Verlaufs neu gezeichnet wird. Der Text selbst kommt aus lib/strom.ts (components/LiveText.tsx).
import React, { useLayoutEffect, useRef, useState } from 'react'
import { useStore, type LiveStep } from '../state/store'
import type { ContextStats } from '../../../core/types'
import { merkeAuswahl, stelleAuswahlHer, type GemerkteAuswahl } from '../lib/auswahl'
import LiveText from './LiveText'
import { liveStepCall } from './TaskList'
import { Zeile } from './schritte/Zeile'
import { kopfVon } from './schritte/verben'

/** Markierung im laufenden Text, waehrend er zur fertigen Nachricht wird (ChatView stellt sie danach wieder her). */
let gemerkt: GemerkteAuswahl | null = null
export function auswahlUebernehmen(root: HTMLElement | null): void {
  const g = gemerkt
  gemerkt = null
  if (!g || !root) return
  const alle = root.querySelectorAll<HTMLElement>('.msg.assistant:not(.live) .md')
  const ziel = alle[alle.length - 1]
  if (ziel) stelleAuswahlHer(ziel, g)
}

/** Laufender Gedanke: offen, solange nur gedacht wird; beginnt die Antwort, bleibt eine Zeile. klein (Welle 84) = darunter wartet eine eigene
 *  Nachricht, gleich hoert der Gedanke auf: schon jetzt eine Zeile, damit die Nachricht beim Einspeisen nicht nach oben springt. */
function LiveGedanke({ runId, offen: vonSelbst, klein }: { runId: string; offen: boolean; klein: boolean }): React.JSX.Element {
  const [selbst, setSelbst] = useState<boolean | null>(null)
  return (
    <Zeile symbol="think" verb={vonSelbst ? 'Denkt nach' : 'Nachgedacht'} laeuft={vonSelbst} auf={selbst ?? (vonSelbst && !klein)} onAuf={setSelbst} kennung="denkt">
      {() => <div className="gedanke live"><LiveText runId={runId} kanal="reasoning" strich={vonSelbst} /></div>}
    </Zeile>
  )
}

export function LiveAntwort({ runId, klein = false }: { runId: string | null; klein?: boolean }): React.JSX.Element | null {
  const text = useStore((s) => s.liveText)
  const denkt = useStore((s) => s.liveDenkt)
  const runde = useStore((s) => s.liveRunde)
  if (!runId || (!text && !denkt)) return null
  return <Laufend key={`${runId}:${runde}`} runId={runId} text={text} denkt={denkt} klein={klein} />
}
function Laufend({ runId, text, denkt, klein }: { runId: string; text: boolean; denkt: boolean; klein: boolean }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  // Beim Entfernen steht der Text noch da: Markierung mitnehmen
  useLayoutEffect(() => { const el = ref.current; return () => { const md = el?.querySelector<HTMLElement>('.md'); gemerkt = md ? merkeAuswahl(md) : null } }, [])
  return (
    <div className="msg assistant live" ref={ref}>
      {denkt && <LiveGedanke runId={runId} offen={!text} klein={klein} />}
      {text && <div className="antwort"><LiveText runId={runId} kanal="content" art="md" /></div>}
    </div>
  )
}

/** Merkt sich fuer dieses Fenster, ob man beim Schreiben zusehen will (einmal aufgeklappt = auch beim naechsten Schritt offen). */
let zusehen = false
/** Werkzeug-Aufruf, den das Modell gerade schreibt: eine Schritt-Zeile; aufgeklappt laeuft der Code mit (Datei, Befehl). */
export function LiveSchritt({ runId, schritt }: { runId: string; schritt: LiveStep }): React.JSX.Element {
  const [offen, setOffen] = useState(zusehen)
  const k = kopfVon(liveStepCall(schritt))
  return (
    <Zeile symbol={k.symbol} verb={k.ist} ziel={k.ziel} klein={k.klein} datei={k.datei} laeuft kennung="entsteht" titel="Das Modell schreibt gerade diesen Schritt. Klick zeigt live, was es schreibt."
      auf={offen} onAuf={(a) => { zusehen = a; setOffen(a) }}>
      {() => <div className="live-code"><LiveText runId={runId} kanal="code" className="live-code-text" strich /></div>}
    </Zeile>
  )
}

/** Laufender Schritt bzw. Wartezeile. warten = Bauteil der Wartezeile (ChatView). dazwischen (Welle 84) = wartende eigene Nachrichten: Der Schritt
 *  steht darueber, die Wartezeile darunter - genau so liegen sie auch, wenn die Nachricht im Verlauf ist. */
export function LiveArbeit({ activeRunId, blocked, stats, warten, dazwischen = null }: {
  activeRunId: string | null; blocked: boolean; stats: ContextStats | null | undefined; dazwischen?: React.ReactNode
  warten: (o: { runId: string; stats: ContextStats | null | undefined }) => React.JSX.Element
}): React.JSX.Element | null {
  const liveStep = useStore((s) => s.liveStep)
  const laeuft = useStore((s) => s.liveText || s.liveDenkt)
  const an = !blocked && activeRunId
  return (
    <>
      {an && liveStep && <LiveSchritt runId={an} schritt={liveStep} />}
      {dazwischen}
      {an && !liveStep && !laeuft && warten({ runId: an, stats })}
    </>
  )
}
