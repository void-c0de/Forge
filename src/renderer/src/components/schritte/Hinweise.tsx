// Welle 74: alles, was zwischen den Schritten sonst noch passiert, als dieselbe ruhige Zeile: Schnellpruefung (nur bei Fehlern), Hooks,
// Zusammenfassen des Verlaufs, Etappen, unabhaengige Pruefung. Keine eigenen Kaesten.
import React, { useEffect, useRef } from 'react'
import type { HookNote } from '../../state/store'
import { compressAbort, hookNoteText } from '../../state/store'
import { kuerzungZahlen, kuerzungZeile, type Kuerzung } from '../../../../core/kuerzung'
import { seit } from '../../lib/dauer'
import { langsamAn } from '../../lib/takt'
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

/** Uhr ohne React (Muster: eingabe/Etappen.tsx): schreibt einmal je Sekunde den Text, und nur, wenn man das Fenster sieht. */
function LaufUhr({ von }: { von: number }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const zeig = (): void => { if (ref.current) ref.current.textContent = seit(Date.now() - von) }
    zeig()
    return langsamAn(zeig, 1000)
  }, [von])
  return <span ref={ref} className="kz-uhr">{seit(Date.now() - von)}</span>
}

/**
 * Welle 91: Zeile zu „Verlauf zusammenfassen“ (/komprimieren, Knopf, Befehlsliste) und „Alte Ausgaben entfernen“. Solange es läuft:
 * drehendes Zeichen (das gemeinsame Laderad, kein eigener Zeitgeber), „Fasst den Verlauf zusammen“ und die laufende Zeit, daneben „Abbrechen“. Danach steht an derselben Stelle das Ergebnis
 * als gewöhnliche Schritt-Zeile; aufgeklappt zeigt sie die Zusammenfassung, wie das Modell sie bekommt. Die Zeile ist keine Nachricht und
 * geht nie ans Modell (core/kuerzung.ts).
 */
export function KuerzungZeile({ k }: { k: Kuerzung }): React.JSX.Element {
  const z = kuerzungZeile(k)
  if (k.stand === 'laeuft') {
    return (
      <div className="schritt now kz" role="status" data-schritt="kuerzung" data-stand="laeuft">
        <span className="spinner" aria-hidden="true" />
        <span className="v">{z.verb}</span>
        <span className="o">{k.method === 'summarize' && <button type="button" className="kz-ab" title="Bricht das Zusammenfassen ab. Der Verlauf bleibt, wie er ist. Geht auch mit Esc im Eingabefeld." onClick={() => compressAbort()}>Abbrechen</button>}</span>
        <span className="r"><LaufUhr von={k.at} /></span>
        <span className="cv" />
      </div>
    )
  }
  const fertig = k.stand === 'fertig'
  return (
    <div className="kz" role="status" data-stand={k.stand}>
      <Zeile symbol={k.stand === 'fehler' ? 'warn' : 'pack'} verb={z.verb} ergebnis={z.ergebnis} ton={z.ton} kennung="kuerzung">
        {() => (
          <div>
            <SichtView s={{ art: 'angaben', liste: [
              ...(fertig && k.before !== undefined && k.after !== undefined ? [{ name: 'Vorher', wert: `${k.before.toLocaleString('de-DE')} Token` }, { name: 'Nachher', wert: `${k.after.toLocaleString('de-DE')} Token` }] : []),
              ...(k.endAt ? [{ name: 'Dauer', wert: seit(k.endAt - k.at) }] : []),
              { name: 'Dein Chat', wert: 'Bleibt vollständig stehen. Gekürzt wird nur, was das Modell davon bekommt' },
              ...(fertig ? [{ name: 'Kostet', wert: 'Einmal neu lesen, danach geht es schneller' }] : [])] }} />
            {fertig && k.text ? <><div className="b">Das bekommt das Modell statt des alten Verlaufs</div><Markdown source={k.text} /></>
              : fertig ? <p>Ältere Ausgaben von Werkzeugen wurden entfernt. Deine Nachrichten und die Antworten sind vollständig da.</p>
              : <p>{z.ergebnis}.</p>}
          </div>
        )}
      </Zeile>
    </div>
  )
}

/** "Verlauf zusammengefasst": was Forge sich gemerkt hat bzw. wie viel wegfiel. */
export function ZusammengefasstZeile({ text, weniger, vorher, nachher }: { text?: string; weniger?: number; vorher?: number; nachher?: number }): React.JSX.Element {
  return (
    <Zeile symbol="pack" verb="Verlauf zusammengefasst" ergebnis={vorher && nachher ? kuerzungZahlen(vorher, nachher) : weniger ? `${kurz(weniger)} Token weniger` : ''} kennung="zusammengefasst">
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
