// Ruhige Zeile ueber der Zeitleiste: eine Frage der Seite (confirm, prompt), eine gesperrte Adresse, ein Hinweis (alert), der Wunsch zu
// drucken; Fehler der Seite und Teile aus dem Internet haben ihre eigene Zeile. Alles darin ist reiner Text der fremden Seite.
import React, { useLayoutEffect, useRef, useState } from 'react'
import { insertIntoComposer, send } from '../../state/store'
import { beantworteFrage, imBrowser, neuLaden, setzeVorschau, useVorschau } from '../../state/vorschau'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import Popover from '../ui/Popover'

/** Die Seite steht still, bis hier geantwortet ist (Enter = OK, Esc = Abbrechen). */
export function Frage(): React.JSX.Element | null {
  const frage = useVorschau((s) => s.frage)
  return frage ? <FrageZeile key={frage.id} /> : null
}
function FrageZeile(): React.JSX.Element {
  const f = useVorschau((s) => s.frage)!
  const [wert, setWert] = useState(f.vorgabe ?? '')
  const zeile = useRef<HTMLFormElement>(null)
  // Nur wer gerade in der Seite war, bekommt die Schreibmarke hierher: beim Tippen im Chat stoert keine Seite
  useLayoutEffect(() => {
    if (!/^(webview|iframe)$/i.test(document.activeElement?.tagName ?? '')) return
    const el = zeile.current?.querySelector<HTMLElement>(f.art === 'prompt' ? 'input' : '.ja')
    el?.focus()
    if (el instanceof HTMLInputElement) el.select()
  }, [f.art])
  return (
    <form ref={zeile} className="pv-m frage" role="alertdialog" aria-label="Frage der Seite" title="Die Seite wartet auf deine Antwort."
      onSubmit={(e) => { e.preventDefault(); beantworteFrage(true, f.art === 'prompt' ? wert : undefined) }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); beantworteFrage(false) } }}>
      <Icon name="ask" size={14} />
      <span className="pv-mt"><span className="pv-wer">Die Seite fragt:</span> {f.text || (f.art === 'prompt' ? 'Eingabe' : 'Fortfahren?')}</span>
      {f.art === 'prompt' && <input className="pv-ein" value={wert} aria-label="Antwort an die Seite" spellCheck={false} onChange={(e) => setWert(e.target.value)} />}
      <span className="pv-kn">
        {f.oft && <button type="button" className="sbtn" title="Weitere Fragen dieser Seite gelten bis zum Neuladen als abgebrochen." onClick={() => beantworteFrage(false, undefined, true)}>Nicht mehr fragen</button>}
        <button type="button" className="sbtn" onClick={() => beantworteFrage(false)}>Abbrechen</button>
        <button type="submit" className="sbtn ja">OK</button>
      </span>
    </form>
  )
}

/** Endlosschleife oder lange Rechnung: Forge laeuft weiter, die Seite nicht. Kommt sie von selbst zurueck, geht die Zeile weg. */
export function Haengt(): React.JSX.Element | null {
  const haengt = useVorschau((s) => s.haengt === 'ja')
  if (!haengt) return null
  return <div className="pv-m" role="status" title="Ihr Skript kommt seit Sekunden nicht zum Ende, zum Beispiel in einer Endlosschleife. „Neu laden“ beendet es und holt die Seite neu."><Icon name="warn" size={14} /><span className="pv-mt">Die Seite hängt und antwortet nicht.</span><button type="button" className="sbtn" onClick={neuLaden}>Neu laden</button></div>
}

/** Zeile mit „Ansehen“: der ganze Text steht im kleinen Fenster. */
function Mehr({ titel, zeilen, mono, children }: { titel: string; zeilen: string[]; mono?: boolean; children?: (zu: () => void) => React.ReactNode }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  const knopf = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button type="button" className="sbtn" ref={knopf} aria-expanded={auf} onClick={() => setAuf(!auf)}>Ansehen</button>
      {auf && (
        <Popover anchor={knopf} placement="top-end" onClose={() => setAuf(false)} className="info pv-fehler" role="dialog" label={titel} watch={zeilen.length}>
          <h4>{titel}</h4>
          <ul>{zeilen.map((f, i) => <li key={i} className={mono ? 'm' : 'pv-t'}>{f}</li>)}</ul>
          {children?.(() => setAuf(false))}
        </Popover>
      )}
    </>
  )
}

export function Meldung(): React.JSX.Element {
  return <><Hinweis /><Netz /><Fehler /></>
}
/** Stile, Schriften oder Bilder von draussen: Die Vorschau holt sie nicht, darum sieht die Seite hier anders aus als im Browser. */
function Netz(): React.JSX.Element | null {
  const hosts = useVorschau((s) => s.fehltNetz)
  const weg = useVorschau((s) => s.netzWeg)
  if (hosts.every((h) => weg.includes(h))) return null
  const zu = (): void => setzeVorschau({ netzWeg: [...weg, ...hosts] })
  const namen = hosts.length > 3 ? `${hosts.slice(0, 2).join(', ')} und ${hosts.length - 2} weitere` : hosts.join(', ')
  return (
    <div className="pv-m netz" role="status">
      <Icon name="globe" size={14} />
      <span className="pv-mt" title={hosts.join('\n')}>Die Seite lädt Teile aus dem Internet ({namen}). Die Vorschau holt nichts aus dem Internet, darum sieht sie hier anders aus.</span>
      <span className="pv-kn">
        <button type="button" className="sbtn" onClick={() => imBrowser()}>Im Browser öffnen</button>
        <button type="button" className="sbtn" title="Schickt Forge eine Nachricht: Diese Teile sollen als Dateien ins Projekt. Dann geht die Seite auch ohne Internet." onClick={() => { zu(); void send(insProjekt(hosts)) }}>Ins Projekt holen lassen</button>
        <IconButton icon="x" size={14} label="Schließen" onClick={zu} />
      </span>
    </div>
  )
}
export const insProjekt = (hosts: readonly string[]): string => `Die Seite lädt Teile aus dem Internet: ${hosts.join(', ')}. Bitte leg diese Stile, Skripte, Schriften und Bilder als Dateien ins Projekt und binde sie von dort ein, damit die Seite auch ohne Internet richtig aussieht.`
function Hinweis(): React.JSX.Element | null {
  const gesperrt = useVorschau((s) => s.gesperrt)
  const hinweise = useVorschau((s) => s.hinweise)
  const drucken = useVorschau((s) => s.drucken)
  if (gesperrt) {
    let host = gesperrt
    try { host = new URL(gesperrt).host } catch { /* roh zeigen */ }
    return <div className="pv-m" role="status"><Icon name="ban" size={14} /><span className="pv-mt" title={gesperrt}>Die Seite wollte zu {host}. Hier erscheinen nur Seiten von diesem PC.</span><button type="button" className="sbtn" onClick={() => { imBrowser(gesperrt); setzeVorschau({ gesperrt: null }) }}>Im Browser öffnen</button><IconButton icon="x" size={14} label="Schließen" onClick={() => setzeVorschau({ gesperrt: null })} /></div>
  }
  if (drucken) return <div className="pv-m" role="status"><Icon name="globe" size={14} /><span className="pv-mt">Die Seite möchte drucken. Das geht im Browser.</span><button type="button" className="sbtn" onClick={() => { imBrowser(); setzeVorschau({ drucken: false }) }}>Im Browser öffnen</button><IconButton icon="x" size={14} label="Schließen" onClick={() => setzeVorschau({ drucken: false })} /></div>
  const letzter = hinweise.at(-1)
  if (letzter === undefined) return null
  return (
    <div className="pv-m" role="status">
      <Icon name="globe" size={14} /><span className="pv-mt" title={letzter}><span className="pv-wer">Die Seite meldet:</span> {letzter}{hinweise.length > 1 ? ` (${hinweise.length} Hinweise)` : ''}</span>
      {(hinweise.length > 1 || letzter.length > 60 || letzter.includes('\n')) && <Mehr titel="Hinweise der Seite" zeilen={hinweise} />}
      <IconButton icon="x" size={14} label="Schließen" onClick={() => setzeVorschau({ hinweise: [] })} />
    </div>
  )
}
function Fehler(): React.JSX.Element | null {
  const fehler = useVorschau((s) => s.fehler)
  if (!fehler.length) return null
  return (
    <div className="pv-m pv-f" role="status">
      <Icon name="warn" size={14} /><span className="pv-mt" title={fehler[0]}>{fehler.length === 1 ? '1 Fehler auf der Seite' : `${fehler.length} Fehler auf der Seite`}</span>
      <Mehr titel="Fehler der Seite" zeilen={fehler} mono>{(zu) => <div className="acts"><button type="button" className="sbtn" onClick={() => { zu(); insertIntoComposer(`Die Seite in der Vorschau meldet Fehler. Bitte beheben:\n\n\`\`\`\n${fehler.map((f) => f.replace(/`{3,}/g, "'''")).join('\n')}\n\`\`\``) }}>Ins Eingabefeld übernehmen</button></div>}</Mehr>
      <IconButton icon="x" size={14} label="Schließen" onClick={() => setzeVorschau({ fehler: [] })} />
    </div>
  )
}
