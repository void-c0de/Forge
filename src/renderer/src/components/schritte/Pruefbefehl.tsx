// Welle 74: Der Pruefbefehl, den Forge sich still gemerkt hat (docs/design/DESIGN.md, "Prüfen (verify) und Plaudern"). Im Verlauf eine normale
// Schritt-Zeile, im Gedaechtnis des Projekts dieselbe Karte: Ändern (gilt dann als vom Benutzer eingetragen) und Vergessen.
import React, { useState } from 'react'
import { getApi } from '../../state/api'
import { errText, toast, useStore } from '../../state/store'
import { useGemerkteBefehle, vergissPruefbefehl } from '../../state/pruefbefehle'
import { Zeile } from './Zeile'

export function PruefbefehlKarte({ cwd, befehl }: { cwd: string; befehl: string }): React.JSX.Element {
  const [neu, setNeu] = useState<string | null>(null)
  if (neu !== null) {
    const ende = (): void => setNeu(null)
    const ok = async (): Promise<void> => {
      if (!neu.trim()) return
      try {
        await getApi().verify.set({ cwd, command: neu.trim() })
        await getApi().verify.set({ cwd, forget: true })
        ende()
        toast(`Forge prüft dieses Projekt ab jetzt mit ${neu.trim()}`)
      } catch (e) { toast(`Prüfbefehl nicht gespeichert: ${errText(e)}`, 'error') }
    }
    return (
      <div className="mk">
        <input type="text" className="ni2 mono" aria-label="Prüfbefehl" value={neu} maxLength={500} autoFocus spellCheck={false} onChange={(e) => setNeu(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void ok() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ende() } }} />
        <div className="acts"><button type="button" className="sbtn" disabled={!neu.trim()} onClick={() => void ok()}>Speichern</button><button type="button" className="sbtn" onClick={ende}>Abbrechen</button></div>
      </div>
    )
  }
  return (
    <div className="mk">
      <p>Mit <code>{befehl}</code> prüft Forge jede Änderung in diesem Projekt, bevor es einen Auftrag abschließt.</p>
      <div className="acts">
        <button type="button" className="sbtn" onClick={() => setNeu(befehl)}>Ändern</button>
        <button type="button" className="sbtn" onClick={() => void vergissPruefbefehl(cwd, befehl)}>Vergessen</button>
      </div>
    </div>
  )
}

/** "Gemerkt `npm test` prüft dieses Projekt" - an der Stelle im Verlauf, an der es passiert ist. */
export function PruefbefehlZeile({ befehl }: { befehl: string }): React.JSX.Element {
  const cwd = useStore((s) => s.session?.cwd ?? '')
  const gilt = useGemerkteBefehle().find((x) => x.cwd === cwd)?.command === befehl
  return (
    <Zeile symbol="mark" verb="Gemerkt" ziel={<><code>{befehl}</code> prüft dieses Projekt</>} kennung="pruefbefehl">
      {() => gilt && cwd ? <PruefbefehlKarte cwd={cwd} befehl={befehl} /> : <div className="mk"><p>Mit <code>{befehl}</code> prüfte Forge dieses Projekt.</p><div className="dim">Inzwischen geändert oder vergessen. Was gilt, steht unter Einstellungen → Verhalten → Prüfbefehl.</div></div>}
    </Zeile>
  )
}
