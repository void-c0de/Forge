// Welle 74: Darstellungen im aufgeklappten Schritt (Vorlage: VIEW in docs/design/quelle/logik.js). Rechnet nichts selbst - siehe sicht.ts.
import React, { useMemo, useState } from 'react'
import type { StepDiff } from '../../../../core/types'
import { encodeRaw, visibleControls } from '../../lib/exact'
import { CopyRawButton } from '../ExactText'
import Markdown from '../Markdown'
import { Icon } from '../ui/Icon'
import { zeigeDatei } from '../../lib/seitenfenster'
import type { Sicht } from './sicht'
import { linkify } from './links'
import { useStore } from '../../state/store'

/** So viele Zeilen zeigt ein aufgeklappter Schritt sofort; der Rest kommt mit "Alles zeigen". */
export const ZEILEN_KURZ = 40

function Mehr({ rest, onAlle }: { rest: number; onAlle: () => void }): React.JSX.Element | null {
  return rest > 0 ? <div className="acts"><button type="button" className="sbtn" onClick={onAlle}>{`Alles zeigen (${rest.toLocaleString('de-DE')} weitere ${rest === 1 ? 'Zeile' : 'Zeilen'})`}</button></div> : null
}
/** Liste kuerzen; steckt der Rest unter fuenf Zeilen, steht gleich alles da. */
function useKurz<T>(alle: T[]): { zeigen: T[]; rest: number; alles: () => void } {
  const [voll, setVoll] = useState(false)
  const kurz = !voll && alle.length > ZEILEN_KURZ + 5
  return { zeigen: kurz ? alle.slice(0, ZEILEN_KURZ) : alle, rest: kurz ? alle.length - ZEILEN_KURZ : 0, alles: () => setVoll(true) }
}

/** Beim Darueberfahren „Kopieren“ - genau der urspruengliche Text, auch wenn die Anzeige gekuerzt ist oder Steuerzeichen sichtbar macht. */
function Kopierbar({ roh, children }: { roh: string; children: React.ReactNode }): React.JSX.Element {
  return <div className="kopierbar" data-raw={encodeRaw(roh)}>{children}<CopyRawButton title="Genau diesen Text kopieren" /></div>
}

function Kopfzeile({ links, rechts, datei }: { links: React.ReactNode; rechts?: string; datei?: string }): React.JSX.Element {
  return <div className="vh"><span data-file-path={datei}>{links}</span>{rechts && <span className="dim">{rechts}</span>}</div>
}

const PfadKnopf = ({ pfad, zeile }: { pfad: string; zeile?: number }): React.JSX.Element =>
  <button type="button" className="m pfad" title="Datei öffnen" onClick={() => zeigeDatei(zeile ? `${pfad}:${zeile}` : pfad)}>{pfad}</button>

function Zeilen({ s }: { s: Extract<Sicht, { art: 'zeilen' }> }): React.JSX.Element {
  const { zeigen, rest, alles } = useKurz(s.zeilen)
  const davor = s.von - 1
  const danach = s.gesamt - davor - s.zeilen.length
  return (
    <Kopierbar roh={s.zeilen.join('\n')}>
      <div className="dif">
        {davor > 0 && <div className="g"><span className="ln" />{`… ${davor} ${davor === 1 ? 'Zeile' : 'Zeilen'} davor`}</div>}
        {zeigen.map((t, i) => <div key={i}><span className="ln">{s.von + i}</span>{visibleControls(t)}</div>)}
        {!rest && danach > 0 && <div className="g"><span className="ln" />{`… ${danach} weitere ${danach === 1 ? 'Zeile' : 'Zeilen'}`}</div>}
      </div>
      <Mehr rest={rest} onAlle={alles} />
    </Kopierbar>
  )
}

/** Unterschied mit Zeilennummern: gruen = neu, rot = weg. */
export function Unterschied({ diff }: { diff: StepDiff }): React.JSX.Element {
  const { zeigen, rest, alles } = useKurz(diff.lines)
  return (
    <>
      <div className="dif" role="table" aria-label={`Unterschied in ${diff.path}: grün = neu, rot = entfernt`}>
        {zeigen.map((l, i) => l.k === '…'
          ? <div key={i} className="g"><span className="ln" />…</div>
          : <div key={i} className={l.k === '+' ? 'a' : l.k === '-' ? 'd' : undefined} role="row"><span className="ln">{l.n ?? ''}</span>{`${l.k === '-' ? '−' : l.k} ${visibleControls(l.t)}`}</div>)}
        {!rest && !!diff.more && <div className="g"><span className="ln" />{`… ${diff.more.toLocaleString('de-DE')} weitere ${diff.more === 1 ? 'Zeile' : 'Zeilen'}`}</div>}
      </div>
      <Mehr rest={rest} onAlle={alles} />
    </>
  )
}

const tonDerZeile = (l: string): string | undefined =>
  /^\s*(\u2713|\u2714|\u221a|ok\b|PASS\b|\+ )/.test(l) ? 'good'
    : /(^|\s)(FAIL|\u2717|\u2718|\u00d7|Error|error|Fehler|FEHLER|Traceback|panic)\b|^\s*(\u2717|\u2718|\u00d7)|nicht gefunden|erwartet .*bekommen|expected .*received/i.test(l) && !/\b0 (failed|errors?|Fehler)\b/i.test(l) ? 'err'
      : /^\s*(\d+ (bestanden|rot|grün)|Dauer|Tests?:?\s|Test Files|Duration)/.test(l) ? 'b' : undefined

export function Ausgabe({ text }: { text: string }): React.JSX.Element {
  const alle = useMemo(() => text.split('\n'), [text])
  const { zeigen, rest, alles } = useKurz(alle)
  return (
    <Kopierbar roh={text}>
      <pre onClick={onLink}>{zeigen.map((l, i) => <span key={i} className={tonDerZeile(l)} dangerouslySetInnerHTML={{ __html: linkify(visibleControls(l)) + (i < zeigen.length - 1 ? '\n' : '') }} />)}</pre>
      <Mehr rest={rest} onAlle={alles} />
    </Kopierbar>
  )
}
function onLink(e: React.MouseEvent<HTMLElement>): void {
  const link = (e.target as HTMLElement).closest<HTMLElement>('.file-link')
  if (link?.dataset.path) { e.preventDefault(); e.stopPropagation(); zeigeDatei(link.dataset.path) }
}

function Trefferliste({ s }: { s: Extract<Sicht, { art: 'treffer' }> }): React.JSX.Element {
  const re = useMemo(() => { try { return s.muster ? new RegExp(`(${s.muster})`, 'i') : null } catch { return null } }, [s.muster])
  const [voll, setVoll] = useState(false)
  let platz = voll ? Infinity : ZEILEN_KURZ
  let rest = 0
  return (
    <div>
      {s.dateien.map((d) => {
        const zeigen = d.treffer.slice(0, Math.max(0, platz))
        platz -= zeigen.length
        rest += d.treffer.length - zeigen.length
        if (!zeigen.length) return null
        const n = d.treffer.filter((t) => !t.umgebung).length
        return (
          <React.Fragment key={d.name}>
            {d.name && <Kopfzeile links={<PfadKnopf pfad={d.name} zeile={d.treffer.find((t) => !t.umgebung)?.nr} />} rechts={`${n} Treffer`} datei={d.name} />}
            <div className="dif">
              {zeigen.map((t, i) => (
                <div key={i} className={t.umgebung ? 'g' : undefined}>
                  <span className="ln">{t.nr}</span>
                  {re && !t.umgebung ? visibleControls(t.text).split(re).map((x, k) => (x !== undefined && re.test(x) ? <mark key={k}>{x}</mark> : x)) : visibleControls(t.text)}
                </div>
              ))}
            </div>
          </React.Fragment>
        )
      })}
      <Mehr rest={rest} onAlle={() => setVoll(true)} />
    </div>
  )
}

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
/** Treffer aus einer Wissensquelle: liegt sie im Projektordner, oeffnet der Titel die Stelle. */
function DokuTitel({ datei, doku }: { datei: string; doku: { quelle: string; von: number; bis: number } }): React.JSX.Element {
  const quelle = useStore((s) => s.knowledge.find((x) => x.name === doku.quelle)?.path)
  const cwd = useStore((s) => s.session?.cwd ?? '')
  const drin = !!quelle && !!cwd && (norm(quelle) === norm(cwd) || norm(quelle).startsWith(`${norm(cwd)}/`))
  if (!drin) return <div className="b">{datei}</div>
  const rel = quelle.replace(/\\/g, '/').replace(/\/+$/, '').slice(cwd.replace(/[\\/]+$/, '').length).replace(/^\/+/, '')
  const pfad = `${rel ? `${rel}/` : ''}${datei}`
  return <button type="button" className="b pfad" title="Stelle öffnen" data-file-path={pfad} onClick={() => zeigeDatei(`${pfad}:${doku.von}-${doku.bis}`)}>{datei}</button>
}

export function SichtView({ s }: { s: Sicht }): React.JSX.Element {
  switch (s.art) {
    case 'zeilen': return <><>{s.datei && <Kopfzeile links={<PfadKnopf pfad={s.datei} zeile={s.von} />} rechts={`${s.zeilen.length.toLocaleString('de-DE')} von ${s.gesamt.toLocaleString('de-DE')}`} datei={s.datei} />}</><Zeilen s={s} /></>
    case 'diff': return <>{s.diffs.map((d) => <React.Fragment key={d.path}>{s.diffs.length > 1 && <Kopfzeile links={<PfadKnopf pfad={d.path} />} rechts={`+${d.added} −${d.removed}`} datei={d.path} />}<Unterschied diff={d} /></React.Fragment>)}</>
    case 'befehl': return <div><Kopfzeile links={<code>{s.befehl}</code>} rechts={s.stand} />{s.aus && <Ausgabe text={s.aus} />}</div>
    case 'treffer': return <Trefferliste s={s} />
    case 'frage': return (
      <div>{s.fragen.map((f, k) => (
        <div key={k} className="frage">
          <div className="b">{f.frage}</div>
          {f.optionen.map((o) => { const an = f.gewaehlt.includes(o); return <div key={o} className={`op${an ? ' on' : ''}`}>{an ? <Icon name="check" label="gewählt" /> : <span />}<span>{o}</span></div> })}
        </div>
      ))}</div>
    )
    case 'web': return <div>{s.liste.map((w, i) => <div key={i} className="wr">{w.doku ? <DokuTitel datei={w.titel} doku={w.doku} /> : <div className="b">{w.titel}</div>}{w.adresse && <div className="dim">{/^https?:\/\//.test(w.adresse) ? <a href={w.adresse} target="_blank" rel="noopener">{w.adresse.replace(/^https?:\/\//, '')}</a> : w.adresse}</div>}{w.text && <div className="wr-text">{w.text}</div>}</div>)}</div>
    case 'seite': return <div><Kopfzeile links={<span className="b">{s.titel}</span>} rechts={s.adresse.replace(/^https?:\/\//, '')} /><Text text={s.text.replace(/\n{2,}/g, '\n')} roh={s.text} absatz /></div>
    case 'angaben': return <div className="kvs">{s.liste.map((x, i) => <React.Fragment key={i}><span className="dim">{x.name}</span><span className={x.klein ? 'm' : undefined}>{x.wert}</span></React.Fragment>)}</div>
    case 'tabelle': return <div className="tw2"><table><thead><tr>{s.kopf.map((k) => <th key={k}>{k.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>{s.zeilen.slice(0, 200).map((z, i) => <tr key={i}>{z.map((x, j) => <td key={j}>{x}</td>)}</tr>)}</tbody></table>{s.zeilen.length > 200 && <div className="dim">{`… ${s.zeilen.length - 200} weitere Zeilen`}</div>}</div>
    case 'liste': return <div>{s.punkte.map((p, i) => <div key={i} className={`op${p.stand === 'running' ? ' jetzt' : p.stand === 'done' ? ' fertig' : ''}`}>{p.stand === 'done' ? <Icon name="check" label="fertig" /> : p.stand === 'failed' ? <Icon name="x" label="nicht geschafft" /> : <span className="nr">{i + 1}</span>}<span>{p.text}</span></div>)}</div>
    case 'text': return <div>{s.ueber && <div className="b">{s.ueber}</div>}{s.md ? <Markdown source={s.text} /> : <Text text={s.text} schlecht={s.schlecht} />}</div>
  }
}

function Text({ text, roh, schlecht, absatz }: { text: string; roh?: string; schlecht?: boolean; absatz?: boolean }): React.JSX.Element {
  const alle = useMemo(() => text.split('\n'), [text])
  const { zeigen, rest, alles } = useKurz(alle)
  return <Kopierbar roh={roh ?? text}>{absatz ? <div className="text" onClick={onLink}>{zeigen.map((z, i) => <p key={i} dangerouslySetInnerHTML={{ __html: linkify(visibleControls(z)) }} />)}</div> : <div className={`text${schlecht ? ' schlecht' : ''}`} onClick={onLink} dangerouslySetInnerHTML={{ __html: linkify(visibleControls(zeigen.join('\n'))) }} />}<Mehr rest={rest} onAlle={alles} /></Kopierbar>
}
