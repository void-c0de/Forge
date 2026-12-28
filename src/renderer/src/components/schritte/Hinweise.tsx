// Welle 74: alles, was zwischen den Schritten sonst noch passiert, als dieselbe ruhige Zeile: Schnellpruefung (nur bei Fehlern), Hooks,
// Zusammenfassen des Verlaufs, Etappen, unabhaengige Pruefung. Keine eigenen Kaesten.
import React from 'react'
import type { HookNote } from '../../state/store'
import { hookNoteText } from '../../state/store'
import type { StageCard } from '../../../../core/stage-cards'
import Markdown from '../Markdown'
import { SichtView } from './Sichten'
import { Zeile } from './Zeile'

/** Syntaxfehler direkt nach einer Aenderung, je Datei nur der letzte Stand; nach der Korrektur verschwindet die Zeile. */
export function SyntaxZeilen({ notes }: { notes?: { path: string; ok: boolean; output: string }[] }): React.JSX.Element | null {
  const last = new Map<string, { path: string; ok: boolean; output: string }>()
  for (const n of notes ?? []) last.set(n.path, n)
  const bad = [...last.values()].filter((n) => !n.ok)
  if (!bad.length) return null
  return (
    <>
      {bad.map((n) => (
        <Zeile key={n.path} symbol="check" verb="Geprüft" ziel={n.path} klein datei={n.path} ergebnis="Syntaxfehler" ton="schlecht" kennung="syntax">
          {() => <SichtView s={{ art: 'befehl', befehl: n.path, stand: 'Syntaxfehler', aus: n.output.trim() || 'Ohne Meldung' }} />}
        </Zeile>
      ))}
    </>
  )
}

/** Hooks aus forge.json: nur, was gesperrt hat oder schiefging, steht im Chat; alles andere im Terminal. */
export function HookZeilen({ notes }: { notes?: HookNote[] }): React.JSX.Element | null {
  const bad = (notes ?? []).filter((n) => n.blocked || !n.ok).slice(-6)
  if (!bad.length) return null
  return (
    <>
      {bad.map((n, i) => (
        <Zeile key={i} symbol={n.blocked ? 'ban' : 'term'} verb={n.blocked ? 'Gesperrt' : 'Hook ausgeführt'} ziel={hookNoteText(n)} klein ergebnis={n.blocked ? '' : 'Fehler'} ton={n.blocked ? undefined : 'schlecht'} kennung="hook">
          {() => <SichtView s={{ art: 'befehl', befehl: n.command, stand: n.blocked ? 'Hat den Schritt gesperrt' : 'Fehler', aus: n.output?.trim() || 'Keine Ausgabe' }} />}
        </Zeile>
      ))}
    </>
  )
}

const kurz = (n: number): string => (n >= 1000 ? `${(n / 1000).toLocaleString('de-DE', { maximumFractionDigits: n < 10_000 ? 1 : 0 })} Tsd.` : String(n))

/** "Verlauf zusammengefasst": was Forge sich gemerkt hat bzw. wie viel wegfiel. */
export function ZusammengefasstZeile({ text, weniger, vorher, nachher }: { text?: string; weniger?: number; vorher?: number; nachher?: number }): React.JSX.Element {
  return (
    <Zeile symbol="pack" verb="Verlauf zusammengefasst" ergebnis={vorher && nachher ? `${kurz(vorher)} → ${kurz(nachher)}` : weniger ? `${kurz(weniger)} Token weniger` : ''} kennung="zusammengefasst">
      {() => (
        <div>
          <SichtView s={{ art: 'angaben', liste: [
            ...(vorher && nachher ? [{ name: 'Vorher', wert: `${vorher.toLocaleString('de-DE')} Token` }, { name: 'Nachher', wert: `${nachher.toLocaleString('de-DE')} Token` }] : weniger ? [{ name: 'Weggefallen', wert: `${weniger.toLocaleString('de-DE')} Token` }] : []),
            { name: 'Kostet', wert: 'Einmal neu lesen, danach geht es schneller' }] }} />
          {text ? <><div className="b">Was Forge sich gemerkt hat</div><Markdown source={text} /></> : <p>Ältere Ausgaben von Werkzeugen wurden entfernt. Deine Nachrichten und die Antworten sind vollständig da.</p>}
        </div>
      )}
    </Zeile>
  )
}

/** Eine beendete Etappe: "Etappe fertig  Datenquelle finden  1 von 3". */
export function EtappenZeile({ card }: { card: StageCard }): React.JSX.Element {
  const fertig = card.tasks.filter((t) => t.status === 'done').length
  const titel = card.tasks[card.finished - 1]?.title ?? ''
  return (
    <Zeile symbol="list" verb={card.ok ? 'Etappe fertig' : 'Etappe nicht geschafft'} ziel={titel} ergebnis={`${fertig} von ${card.tasks.length}`} ton={card.ok ? undefined : 'schlecht'} kennung="etappe">
      {() => <SichtView s={{ art: 'liste', punkte: card.tasks.map((t) => ({ text: t.title, stand: t.status })) }} />}
    </Zeile>
  )
}
