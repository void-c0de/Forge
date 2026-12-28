// Der Pruefbefehl, den Forge sich fuer ein Projekt gemerkt hat ("Gemerkt `npm test` prüft dieses Projekt"): im Verlauf und im Gedaechtnis dasselbe
// Fenster mit Ändern und Vergessen. Ausgefuehrt wird er immer nach Berechtigung und Befehlsregeln, er gibt keine Rechte.
import { useState } from 'react'
import { pruefbefehlAendern, pruefbefehlVergessen, pruefbefehlVon, usePruefbefehle } from '../state/pruefbefehle'
import { fenster, uiStand, weiter } from '../state/ui'
import { Knopf, Satz } from '../ui/Teile'

export function pruefbefehlFenster(cwd: string, befehl: string): void {
  const s = { name: 'Gemerkt', inhalt: <Seite cwd={cwd} befehl={befehl} /> }
  if (uiStand().seiten.length) weiter(s); else fenster(s)
}
/** befehl = der hier gemerkte; gilt heute ein anderer oder keiner, steht das da. */
function Seite({ cwd, befehl }: { cwd: string; befehl: string }): React.JSX.Element {
  const l = usePruefbefehle()
  const gilt = pruefbefehlVon(l, cwd)
  const [zeigt, setZeigt] = useState(befehl) // nach dem Ändern der neue
  const [neu, setNeu] = useState<string | null>(null)
  const alt = l !== null && gilt !== zeigt
  const sichern = (): void => { const b = neu?.trim(); if (b) void pruefbefehlAendern(cwd, b).then((ok) => { if (ok) { setZeigt(b); setNeu(null) } }) }
  if (neu !== null) {
    return (
      <>
        <input className="feld kbd m" value={neu} maxLength={500} autoFocus autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" aria-label="Prüfbefehl" onChange={(e) => setNeu(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sichern() } }} />
        <p className="note">Zum Beispiel <code>npm test</code>. Er läuft im Ordner des Projekts und nur so, wie du es Forge bei Befehlen erlaubst.</p>
        <div className="acts"><Knopf haupt text="Speichern" aus={!neu.trim()} onClick={sichern} /><Knopf text="Abbrechen" onClick={() => setNeu(null)} /></div>
      </>
    )
  }
  return (
    <>
      <p className="p"><Satz text={`\`${zeigt}\` prüft dieses Projekt`} /></p>
      <p className="note">{alt ? (gilt ? `Inzwischen geändert: Heute prüft Forge mit ${gilt}.` : 'Inzwischen vergessen. Forge wählt den nächsten Prüfbefehl wieder selbst.') : 'Damit prüft Forge jede Änderung in diesem Projekt, bevor es einen Auftrag abschließt.'}</p>
      {!alt && l !== null && <div className="acts"><Knopf text="Ändern" onClick={() => setNeu(zeigt)} /><Knopf text="Vergessen" onClick={() => void pruefbefehlVergessen(cwd, zeigt)} /></div>}
    </>
  )
}
