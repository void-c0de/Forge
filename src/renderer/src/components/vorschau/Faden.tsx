// Offene Notiz an ihrer Marke: Notiz, Antwort, Stand und „Noch nicht ganz? Schreib, was fehlt“. Oben Haken (erledigt), „…“, X. Solange Forge
// daran arbeitet, ist sie gesperrt. Vorlage: thread in docs/design/quelle/logik.js.
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NOTIZ_STAND, type Rechteck, type SeitenNotiz } from '../../../../core/vorschau-types'
import { erledigeNotiz, loescheNotiz, notiz, setzeVorschau } from '../../state/vorschau'
import { useBild } from '../schritte/Bilder'
import Popover from '../ui/Popover'
import Menu from '../ui/Menu'
import { IconButton } from '../ui/Button'
import type { ChatImage } from '../../../../core/types'

export const standText = (n: SeitenNotiz): string => (n.st === 'fertig' && n.geaendert === false ? 'Beantwortet, nichts geändert. Passt es so?' : NOTIZ_STAND[n.st])

export function NotizBild({ img }: { img: ChatImage }): React.JSX.Element | null {
  const url = useBild(img)
  return url ? <img className="nimg" src={url} alt="" /> : null
}

export default function Faden({ n, anker, ebene, stelle, verschiebe }: { n: SeitenNotiz; anker: React.RefObject<{ pin: Rechteck; marke: Rechteck } | null>; ebene: React.RefObject<HTMLDivElement | null>; stelle: string; verschiebe: () => void }): React.JSX.Element {
  const [edit, setEdit] = useState(false)
  const [menue, setMenue] = useState(false)
  const pop = useRef<HTMLDivElement>(null)
  const mehr = useRef<HTMLButtonElement>(null)
  const feld = useRef<HTMLTextAreaElement>(null)
  const fest = n.st === 'arbeitet'
  const zu = (): void => setzeVorschau({ offen: null })
  // Unter der Marke; deckte das Fenster die Stelle zu, rueckt es darunter bzw. daneben
  const ort = useMemo(() => ({
    current: {
      contains: (t: Node) => !!ebene.current?.contains(t),
      getBoundingClientRect: () => {
        const a = anker.current
        const p = pop.current
        if (!a) return new DOMRect(0, 0, 0, 0)
        const w = p?.offsetWidth ?? 330
        const h = p ? p.scrollHeight : 200
        let left = Math.max(12, Math.min(a.pin.x - 140, window.innerWidth - w - 12))
        let top = a.pin.y + a.pin.h + 12
        const m = a.marke
        if (top < m.y + m.h + 8 && top + h > m.y - 8 && left < m.x + m.w + 8 && left + w > m.x - 8) {
          if (m.y + m.h + 14 + h < window.innerHeight) top = m.y + m.h + 14
          else if (m.x + m.w + 14 + w < window.innerWidth - 12) left = m.x + m.w + 14
          else if (m.x - 14 - w > 12) left = m.x - 14 - w
        }
        return new DOMRect(left, Math.min(top, window.innerHeight - 40), 1, 0)
      }
    } as unknown as HTMLElement
  }), [anker, ebene])
  useLayoutEffect(() => { if (edit && feld.current) { const x = feld.current; x.focus(); x.setSelectionRange(x.value.length, x.value.length) } }, [edit])
  const speichern = (): void => { const v = feld.current?.value.trim(); if (!v) return; if (v !== n.text) void notiz({ op: 'text', id: n.id, text: v }); zu() }
  const nach = (e: React.KeyboardEvent<HTMLInputElement>): void => { const v = e.currentTarget.value.trim(); if (e.key === 'Enter' && v) { e.preventDefault(); void notiz({ op: 'nach', id: n.id, text: v }); zu() } }
  return (
    <Popover anchor={ort} placement="bottom-start" gap={0} onClose={zu} className="info nth" role="dialog" label={`Notiz ${n.id}`} popRef={pop} watch={`${stelle}|${edit}|${n.st}|${n.re.length}`}>
      <div className="nk">
        <b>{n.n}</b><span className="dim">Notiz {n.id}</span><span className="sp" />
        {!fest && <IconButton icon="check" label="Erledigt" onClick={() => erledigeNotiz(n)} />}
        {!fest && <IconButton icon="dots" label="Mehr" btnRef={mehr} aria-expanded={menue} onClick={() => setMenue(!menue)} />}
        <IconButton icon="x" label="Schließen" onClick={zu} />
      </div>
      {menue && <Menu anchor={mehr} placement="bottom-end" gap={4} label="Notiz" onClose={() => setMenue(false)} entries={[
        { icon: 'pen', label: 'Bearbeiten', run: () => { setMenue(false); setEdit(true) } },
        { icon: 'pin', label: 'Markierung verschieben', run: verschiebe },
        { sep: true },
        { icon: 'trash', label: 'Löschen', run: () => loescheNotiz(n) }
      ]} />}
      {edit ? (
        <>
          <textarea ref={feld} className="ned" rows={2} defaultValue={n.text} aria-label="Notiz bearbeiten"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); speichern() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setEdit(false) } }} />
          <div className="acts"><button type="button" className="sbtn" onClick={speichern}>{n.st === 'offen' ? 'Speichern' : 'Speichern und neu senden'}</button><button type="button" className="sbtn" onClick={() => setEdit(false)}>Abbrechen</button></div>
        </>
      ) : (
        <>
          <div className="nx">{n.text}</div>
          {n.img && <NotizBild img={n.img} />}
          {n.re.map((x, i) => <div key={i} className={`nx${x.me ? ' me' : ' dim2'}`}>{x.t}{x.img && <NotizBild img={x.img} />}</div>)}
          <div className="dim">{standText(n)}</div>
          {n.st === 'offen' && <div className="acts"><button type="button" className="sbtn" onClick={() => { zu(); void notiz({ op: 'senden', ids: [n.id] }) }}>An Forge senden</button></div>}
          {n.st === 'fertig' && (
            <>
              <input className="ni2" placeholder="Noch nicht ganz? Schreib, was fehlt" aria-label="Noch nicht ganz? Schreib, was fehlt" onKeyDown={nach} />
              <div className="acts"><button type="button" className="sbtn" onClick={() => erledigeNotiz(n)}>Passt so</button><span className="dim">oder die Markierung an den Ecken verschieben</span></div>
            </>
          )}
        </>
      )}
    </Popover>
  )
}
