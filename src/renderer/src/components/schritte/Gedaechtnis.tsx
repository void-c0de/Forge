// Welle 74: Gedaechtnis im Chat - zwei normale Schritt-Zeilen mit dem Lesezeichen (docs/design/DESIGN.md, "Gedächtnis"). "Erinnert" steht am
// Anfang des Laufs und zeigt aufgeklappt alle benutzten Eintraege, "Gemerkt" steht dort, wo es passiert, und ist gleich dort aenderbar.
import React, { useState } from 'react'
import type { MemoryRef } from '../../../../core/types'
import { useStore } from '../../state/store'
import { zeigeImGedaechtnis } from '../../lib/seitenfenster'
import { Icon } from '../ui/Icon'
import { artVon, geltung, Karte } from '../gedaechtnis/Karte'
import { Zeile } from './Zeile'

/** "Erinnert <Satz>": Eintraege, die das Modell in diesem Lauf wirklich gelesen hat (Welle 85: nichts wird mehr vorab ausgesucht). */
export function ErinnertZeile({ punkte, tokens }: { punkte: MemoryRef[]; tokens?: number }): React.JSX.Element | null {
  const alle = useStore((s) => s.memory)
  if (!punkte.length) return null
  const da = punkte.map((r) => ({ r, p: alle.find((x) => x.id === r.id) }))
  return (
    <Zeile symbol="mark" verb="Erinnert" ziel={(da[0].p ?? da[0].r).title} kennung="erinnert">
      {() => (
        <div>
          {da.map(({ r, p }) => p
            ? <button key={r.id} type="button" className="er" title="Im Gedächtnis ansehen" onClick={() => zeigeImGedaechtnis(r.id)}><Icon name={artVon(p).symbol} size={14} /><span className="nm">{p.title}</span><span className="dim">{geltung(p)}</span></button>
            : <div key={r.id} className="er"><Icon name="list" size={14} /><span className="nm">{r.title}</span><span className="dim">inzwischen vergessen</span></div>)}
          <div className="dim erh">Vom Modell im Gedächtnis nachgelesen{tokens ? `, zusammen ${tokens.toLocaleString('de-DE')} Token` : ''}.</div>
        </div>
      )}
    </Zeile>
  )
}

/** "Gemerkt <Satz>": gleich hier aenderbar. Ist der Eintrag vergessen, verschwindet die Zeile. */
export function GemerktZeile({ titel, text, id, verb = 'Gemerkt' }: { titel: string; text?: string; id?: string; verb?: string }): React.JSX.Element | null {
  const p = useStore((s) => s.memory.find((x) => (id ? x.id === id : x.title === titel)))
  const [vergessen, setVergessen] = useState(false)
  if (vergessen && !p) return null
  return (
    <Zeile symbol="mark" verb={verb} ziel={p?.title ?? titel} kennung="gemerkt">
      {() => (p ? <Karte p={p} onWeg={() => setVergessen(true)} /> : <div className="mk">{text && <p>{text}</p>}<div className="dim">Diesen Eintrag gibt es nicht mehr.</div></div>)}
    </Zeile>
  )
}
