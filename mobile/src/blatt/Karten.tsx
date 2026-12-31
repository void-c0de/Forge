// Ruhige Karten ueber dem Eingabefeld: Forge wartet auf dich (Frage, Ordner-Frage, Erlaubnis, Pruefer) oder es gibt eine Entscheidung nach
// dem Ende (Plan umsetzen, weiter, Schleife). Immer nur eine auf einmal, die dringendste zuerst.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { satzIst } from '../lib/stuecke'
import { ASK_OTHER_LABEL, askAnswered, askComplete, emptyAskAnswers, setAskOther, toggleAskOption } from '../lib/ask'
import { loopAction, loopQuestions } from '../lib/ask-cards'
import { commandOfCall, looksLikePlan } from '../lib/steer'
import { planFromMessages } from '../../../src/core/prompts/plan' // Welle 84: hinter dem Plan kann eine kurze Antwort von zwischendurch stehen
import { ticken } from '../lib/native'
import type { AskAnswer, AskQuestion, PermissionPrompt } from '../lib/types'
import { clearContinueOffer, continueRun, continueWith, gpuYield, implementPlan, replyAsk, replyPermission, retryDifferent, revisePlan, stopAfterLoop, useStore } from '../state/store'
import { fenster, fensterZu } from '../state/ui'
import { Icon } from '../components/Icon'
import { Knopf, Satz, Schalter } from '../ui/Teile'
import { freigabeSatz } from '../../../src/core/freigabe-art'
import { yieldOffer } from '../../../src/renderer/src/lib/waitphases'
import { Code } from './Schritte'
import { prueferFenster } from './Pruefer'

/** Fragen nacheinander: Antwort antippen, eigene Antwort schreiben. Eine einzelne Frage ohne Mehrfachwahl geht nach dem Antippen mit "Antworten". */
export function FrageForm({ fragen, onAntwort, knopf = 'Antworten', eigene = 'Etwas anderes …' }: { fragen: AskQuestion[]; onAntwort: (a: AskAnswer[]) => void; knopf?: string; eigene?: string }): React.JSX.Element {
  const [a, setA] = useState<AskAnswer[]>(() => emptyAskAnswers(fragen))
  const [i, setI] = useState(0)
  const [weg, setWeg] = useState(false)
  const q = fragen[i]!
  const x = a[i] ?? { selected: [] }
  const setze = (n: AskAnswer): void => setA((c) => c.map((y, k) => (k === i ? n : y)))
  const letzte = i === fragen.length - 1
  // Naechste Frage: von oben, auch wenn in der vorigen gerollt wurde
  const kasten = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { const k = kasten.current?.closest('.karte, .sb'); if (k) k.scrollTop = 0 }, [i])
  const angabe = [fragen.length > 1 && `${i + 1} von ${fragen.length}`, q.multiSelect && 'Mehrere sind möglich'].filter(Boolean).join(' · ')
  const los = (): void => {
    if (weg) return
    if (!letzte) { setI(i + 1); return }
    if (!askComplete(fragen, a)) { setI(Math.max(0, fragen.findIndex((_, k) => !askAnswered(a[k])))); return }
    setWeg(true)
    ticken(true)
    onAntwort(a)
  }
  return (
    <div className="frage" ref={kasten}>
      <p className="p">{q.question}{angabe && <small> {angabe}</small>}</p>
      {q.folder && <p className="note m umbruch">{q.folder.path}</p>}
      <div className="kg" role={q.multiSelect ? 'group' : 'radiogroup'} aria-label={q.question}>
        {q.options.map((o, k) => {
          const an = x.selected.includes(k)
          return <button key={o.label} type="button" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={an} disabled={weg} onClick={() => { ticken(); setze(toggleAskOption(q, x, k)) }}><span className={`t${an ? ' on' : ''}`}>{o.label}{(o.description || q.recommended === k) && <small>{o.description}{q.recommended === k ? `${o.description ? ' ' : ''}(empfohlen)` : ''}</small>}</span>{an && <span className="on"><Icon name="check" /></span>}</button>
        })}
        <div className="eigen"><input className="kbd" value={x.other ?? ''} disabled={weg} onChange={(e) => setze(setAskOther(q, x, e.target.value))} placeholder={eigene} aria-label={ASK_OTHER_LABEL} enterKeyHint="send" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (askAnswered(x)) los() } }} /></div>
      </div>
      <div className="acts">{i > 0 && <Knopf text="Zurück" onClick={() => setI(i - 1)} />}<Knopf haupt text={weg ? 'Gesendet' : letzte ? knopf : 'Weiter'} aus={weg || !askAnswered(x)} onClick={los} /></div>
    </div>
  )
}

function Erlaubnis({ p, mehr }: { p: PermissionPrompt; mehr: number }): React.JSX.Element {
  const a = p.call.arguments ?? {}
  const befehl = commandOfCall(p.call)
  const inhalt = typeof a['command'] === 'string' ? a['command'] : typeof a['content'] === 'string' ? a['content'] : typeof a['new_string'] === 'string' ? a['new_string'] : ''
  const zeilen = inhalt.split('\n')
  const immer = (
    <div className="kg">
      <button type="button" onClick={() => { fensterZu(); void replyPermission(p, true, true) }}><span className="t">Für diesen Auftrag<small>{freigabeSatz(p.call.name, p.call.arguments)}</small></span></button>
      {befehl && <button type="button" onClick={() => { fensterZu(); void replyPermission(p, true, false, befehl) }}><span className="t">Genau diesen Befehl, immer<small>Gilt in diesem Projekt, am PC zurücknehmbar</small></span></button>}
    </div>
  )
  return (
    <div className="frage" role="alertdialog" aria-label="Forge braucht deine Erlaubnis">
      <p className="p">{befehl ? 'Darf Forge diesen Befehl ausführen?' : <>Darf Forge das? <Satz text={satzIst(p.call)} /></>}{mehr > 0 && <small> und {mehr} weitere</small>}</p>
      {inhalt && <><Code zeilen={zeilen.slice(0, 6)} />{zeilen.length > 6 && <button type="button" className="mehr" onClick={() => fenster({ name: 'Ganzer Inhalt', inhalt: <Code zeilen={zeilen} /> })}>Alles zeigen ({zeilen.length} Zeilen)</button>}</>}
      <div className="acts"><Knopf haupt text="Erlauben" onClick={() => void replyPermission(p, true, false)} /><Knopf text="Nein" onClick={() => void replyPermission(p, false, false)} /><Knopf text="Immer …" onClick={() => fenster({ name: 'Immer erlauben', inhalt: immer })} /></div>
    </div>
  )
}

const Kasten = ({ text, klein, children }: { text: string; klein?: string; children: React.ReactNode }): React.JSX.Element => <div className="frage" role="group" aria-label={text}><p className="p">{text}</p>{klein && <p className="note">{klein}</p>}<div className="acts">{children}</div></div>

/** Die eine Karte dieses Chats, null = nichts zu entscheiden. */
export function Karte(): React.JSX.Element | null {
  const s = useStore((x) => x.session)
  const id = s?.id
  const lauf = useStore((x) => x.activeRunId)
  const ids = useStore((x) => x.runs)
  const asks = useStore((x) => x.asks)
  const permissions = useStore((x) => x.permissions)
  const pr = useStore((x) => (id ? x.pruefer[id] : undefined))
  const weiterA = useStore((x) => (id ? x.continueOffer[id] : undefined))
  if (!s || !id) return null
  const hier = (runId: string): boolean => runId === lauf || ids.some((r) => r.runId === runId && r.sessionId === id)
  const a = asks.find((x) => hier(x.runId))
  if (a) return <Rahmen><FrageForm key={a.askId} fragen={a.questions} onAntwort={(x) => void replyAsk(a, x)} /></Rahmen>
  const ps = permissions.filter((x) => hier(x.runId))
  if (ps[0]) return <Rahmen><Erlaubnis key={ps[0].call.id} p={ps[0]} mehr={ps.length - 1} /></Rahmen>
  if (pr?.phase === 'frage') return <Rahmen><Kasten text="Der Prüfer hat eine Frage" klein={pr.question?.question}><Knopf haupt text="Ansehen" onClick={() => prueferFenster(id)} /></Kasten></Rahmen>
  if (lauf) return <Warteschlange runId={lauf} />
  if (weiterA?.loop) {
    return <Rahmen><p className="note">{weiterA.message}</p><FrageForm fragen={loopQuestions('')} knopf="Los" eigene="Eigene Anweisung" onAntwort={(x) => { const l = loopAction(x); if (l.kind === 'weiter') void continueRun(id); else if (l.kind === 'anders') void retryDifferent(id); else if (l.kind === 'stopp') stopAfterLoop(id); else void continueWith(id, l.text) }} /></Rahmen>
  }
  if (weiterA) return <Rahmen><Kasten text="Noch nicht fertig" klein={weiterA.message}><Knopf haupt text="Weitermachen" onClick={() => void continueRun(id)} /><Knopf text="Lassen" onClick={() => clearContinueOffer(id)} />{weiterA.detail && <Knopf text="Einzelheiten" onClick={() => fenster({ name: 'Einzelheiten', inhalt: <Code zeilen={weiterA.detail!.split('\n')} /> })} />}</Kasten></Rahmen>
  const letzter = ids.filter((r) => r.sessionId === id).sort((x, y) => y.startedAt - x.startedAt)[0]
  const lm = s.messages.filter((m) => !m.hidden).at(-1)
  if (letzter?.mode === 'plan' && letzter.status === 'success' && lm?.role === 'assistant' && looksLikePlan(lm.zwischen ? planFromMessages(s.messages) : lm.content)) return <Rahmen><Kasten text="Der Plan steht"><Knopf haupt text="Umsetzen" onClick={() => void implementPlan(id)} /><Knopf text="Ändern" onClick={revisePlan} /></Kasten></Rahmen>
  return null
}
/** Eine Pruefung belegt gerade die Grafikkarte: pausieren und weiterarbeiten? Oder nur "Vorziehen", wenn das geht. */
function Warteschlange({ runId }: { runId: string }): React.JSX.Element | null {
  const p = useStore((s) => s.waitProgress)
  const [immer, setImmer] = useState(false)
  const [weg, setWeg] = useState('')
  const o = yieldOffer(p)
  const kennung = `${p?.phase}|${p?.holder}`
  useEffect(() => { if (!o) setWeg('') }, [o]) // wartet er spaeter noch einmal, wird auch wieder gefragt
  if (!o || weg === kennung) return null
  const antwort = (pause: boolean): void => { setWeg(kennung); void gpuYield(runId, pause, immer) }
  return (
    <Rahmen>
      <Kasten text={o === 'ask' ? 'Prüfung pausieren und weiterarbeiten?' : 'Forge wartet auf die Grafikkarte'} klein={`Gerade rechnet dort: ${p?.detail || p?.holder || 'etwas anderes'}. Es macht danach von selbst weiter.`}>
        <Knopf haupt text={o === 'ask' ? 'Pausieren' : 'Vorziehen'} onClick={() => antwort(true)} />{o === 'ask' && <Knopf text="Warten" onClick={() => antwort(false)} />}
      </Kasten>
      {o === 'ask' && <div className="kg"><Schalter text="Antwort merken" klein="Beim nächsten Mal nicht mehr fragen" an={immer} onChange={setImmer} /></div>}
    </Rahmen>
  )
}
const Rahmen = ({ children }: { children: React.ReactNode }): React.JSX.Element => <div className="karte">{children}</div>
