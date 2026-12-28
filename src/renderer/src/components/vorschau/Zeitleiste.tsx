// Zeitleiste unter der Seite: je Schritt, der etwas geaendert hat, ein Punkt. Ziehen zeigt die Seite in diesem Stand, der Arbeitsordner
// bleibt dabei unberuehrt; erst „Ab hier weiter“ setzt die Dateien zurueck (mit „Rückgängig“). Vorlage: .tl in docs/design/quelle.
import React from 'react'
import { abHierWeiter, useVorschau, zeigePunkt } from '../../state/vorschau'
import { useStore } from '../../state/store'

export default function Zeitleiste(): React.JSX.Element {
  const punkte = useVorschau((s) => s.punkte)
  const punkt = useVorschau((s) => s.punkt)
  const laeuft = useStore((s) => !!s.activeRunId)
  const n = punkte.length
  const at = punkt ? Math.max(0, punkte.findIndex((p) => p.id === punkt)) : n - 1
  const jetzt = punkt === null
  const name = jetzt ? 'Jetzt' : punkte[at]?.t ?? 'Jetzt'
  return (
    <div className="tl">
      <span className="tn" title={name}>{name}</span>
      <div className="tw" title={n > 1 ? undefined : 'Sobald Forge etwas an den Dateien ändert, kommt hier je Schritt ein Punkt dazu. Ziehen zeigt die Seite von damals.'}>
        {n > 1 && punkte.map((p, i) => <i key={p.id} style={{ left: `calc(7px + (100% - 14px)*${i / (n - 1)})` }} />)}
        <input type="range" min={0} max={Math.max(1, n - 1)} value={n > 1 ? at : 1} disabled={n < 2} aria-label="Verlauf der Seite" aria-valuetext={name}
          onChange={(e) => void zeigePunkt(punkte[Number(e.target.value)]?.id ?? null)} />
      </div>
      {!jetzt && <button type="button" className="sbtn" disabled={laeuft} title={laeuft ? 'Geht, sobald der laufende Auftrag fertig ist.' : 'Setzt die Dateien auf diesen Stand. Der Chat bleibt, „Rückgängig“ geht danach.'} onClick={() => void abHierWeiter()}>Ab hier weiter</button>}
    </div>
  )
}
