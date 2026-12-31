// Befehle aus dem Eingabefeld ("/neu", "/prüfen" …). Der PC kennt sie nur in seinem eigenen Eingabefeld: Was die App als Text schickte, bekaeme
// das Modell als Nachricht. Darum fuehrt sie die App hier selbst aus. Was nur am PC geht (Datei speichern, FORGE.md, Vorlagen, Lernen), steht
// nicht in der Liste; getippt nennt die App den Grund.
import { parseSlashCommand } from '../../../src/renderer/src/lib/commands'
import { aufwandFenster, modellFenster, waehleModell } from '../blatt/Modell'
import { updateFenster } from '../blatt/Update'
import { draftOf } from '../lib/entwurf'
import { NUR_PC } from '../lib/slash-commands'
import { CH } from '../lib/types'
import { call, checkUpdates, errText, getState, send } from '../state/store'
import { bgStarten, klartext, verkleinern } from '../state/taten'
import { fenster, fensterZu, melde } from '../state/ui'
import { neuerChat } from './gehen'
import { Gruppe, Zeig } from './Teile'

export type SendeExtra = NonNullable<Parameters<typeof send>[1]>
/** Was aus dem Feld wird: weg = erledigt (leeren), bleibt = Text steht noch da, auftrag = nur diesen Teil senden (so). */
export type Befehl = { art: 'weg' | 'bleibt' } | { art: 'auftrag'; text: string; so: SendeExtra }

/** null = kein Befehl, sondern eine Nachricht. setze schreibt ins Eingabefeld. */
export async function befehl(id: string, eingabe: string, setze: (t: string, zeiger?: number) => void): Promise<Befehl | null> {
  const c = parseSlashCommand(eingabe)
  if (!c?.known) return null
  const zurueck = (): void => { if (!draftOf(id)) setze(eingabe) } // ging nicht: der Text steht wieder da, ausser es wurde schon weitergeschrieben
  const [WEG, BLEIBT] = [{ art: 'weg' }, { art: 'bleibt' }] as const
  if (NUR_PC.has(c.name)) { melde('Das geht nur am PC, im Eingabefeld von Forge.'); return BLEIBT }
  switch (c.name) {
    case 'neu': { const s = getState().session; setze(''); if (!(await neuerChat(s?.noFolder ? '' : s?.cwd ?? ''))) zurueck(); return BLEIBT }
    case 'plan':
      if (!c.arg) { setze('/plan ', 6); melde('Schreib dahinter, was geplant werden soll.'); return BLEIBT }
      if (getState().activeRunId) { melde('Planen geht, sobald der laufende Auftrag fertig ist.'); return BLEIBT }
      return { art: 'auftrag', text: c.arg, so: { einmal: 'plan' } }
    case 'bg':
      if (!c.arg) { setze('/bg ', 4); melde('Schreib dahinter, was im Hintergrund laufen soll.'); return BLEIBT }
      setze('') // gleich leeren: ein zweiter Tipp startete sonst dasselbe noch einmal
      if (!(await bgStarten(c.arg, { sessionId: id }))) zurueck()
      return BLEIBT
    case 'verify': void pruefen(id); return WEG
    case 'komprimieren':
      if (getState().activeRunId) { melde('Geht, sobald der laufende Auftrag fertig ist.'); return BLEIBT }
      void verkleinern(id, c.arg); return WEG
    case 'modell':
      if (c.arg && !waehleModell(c.arg)) melde(`Ein Modell „${c.arg}“ gibt es am PC nicht.`)
      else if (c.arg) return WEG
      modellFenster(); return WEG
    case 'denken': aufwandFenster(); return WEG
    case 'skill':
      if (c.arg) { const t = skillText(c.arg); setze(t, t.length) } else void skills(setze)
      return BLEIBT
    case 'stichwoerter': void stichwoerter(); return WEG
    case 'update': // Forge am PC (runs.ts, updateCommandOf) und die App selbst (Karte auf der Startseite)
      if (getState().conn !== 'connected') { updateFenster(); return WEG }
      if (getState().activeRunId) { melde('Geht hier, sobald der laufende Auftrag fertig ist. In einem neuen Chat geht es sofort.'); return BLEIBT }
      void checkUpdates()
      return { art: 'auftrag', text: '/update', so: {} }
    default: return null
  }
}

type Ergebnis = { ok: boolean; output: string; command: string }
/** Pruefbefehl des Projekts laufen lassen. Er darf laenger dauern, als ein Aufruf wartet: dann haengt sich der naechste an denselben Lauf. */
async function pruefen(id: string): Promise<void> {
  melde('Prüft …')
  for (let i = 0; ; i++) {
    try {
      const r = await call<Ergebnis>(CH.VERIFY_NOW, { sessionId: id })
      if (!r.command) { melde('Für dieses Projekt gibt es noch keinen Prüfbefehl.'); return }
      melde(r.ok ? 'Geprüft: grün' : /^VERIFY ROT/.test(r.output) ? 'Geprüft: rot' : 'Die Prüfung hat zu lange gedauert', 'Anzeigen', () => fenster({ name: 'Geprüft', inhalt: <Ausgabe {...r} /> }))
      return
    } catch (e) { if (i < 60 && (e as { zuSpaet?: boolean }).zuSpaet) continue; melde(`Prüfen ging nicht: ${klartext(e)}`); return }
  }
}
function Ausgabe({ command, output }: Ergebnis): React.JSX.Element {
  return <><div className="h3">Befehl</div><div className="co quer"><div>{command}</div></div><div className="h3">Ausgabe</div><div className="co quer">{output.split('\n').slice(2).map((z, i) => <div key={i}>{z || ' '}</div>)}</div></>
}

const skillText = (name: string): string => `Nutze den Skill ${name}: `
async function skills(setze: (t: string, zeiger?: number) => void): Promise<void> {
  try {
    const l = await call<{ name: string; description: string }[]>(CH.SKILLS_LIST, { cwd: getState().session?.cwd || undefined })
    if (!l?.length) { melde('Am PC sind keine Skills eingerichtet.'); return }
    fenster({ name: 'Skills', inhalt: <Gruppe>{l.map((s) => <Zeig key={s.name} text={s.name} klein={s.description} onClick={() => { fensterZu(); const t = skillText(s.name); setze(t, t.length) }} />)}</Gruppe> })
  } catch (e) { melde(klartext(e)) }
}

/** Dieselben Woerter wie in der Hilfe am PC; geladen erst, wenn jemand nachsieht. */
async function stichwoerter(): Promise<void> {
  const { RULES, RULE_GROUPS } = await import('../../../src/core/prompts/directive-patterns')
  fenster({ name: 'Stichwörter', inhalt: (
    <>
      <p className="note">Was du meinst, versteht das Modell selbst. Forge führt nur aus, was hier steht, und nur in genau dieser Schreibweise. Eigene Stichwörter legst du am PC an.</p>
      {RULE_GROUPS.map((g) => {
        const je = new Map<string, { hilfe: string; worte: string[] }>()
        for (const r of RULES) if (r.group === g.id) { const e = je.get(r.label); if (e) e.worte.push(...r.examples); else je.set(r.label, { hilfe: r.help, worte: [...r.examples] }) }
        return je.size > 0 && <div key={g.id}><div className="h3">{g.title}</div><Gruppe>{[...je].map(([k, v]) => <div key={k}><span className="t">{[...new Set(v.worte)].slice(0, 5).join(' · ')}<small>{k}: {v.hilfe}</small></span></div>)}</Gruppe></div>
      })}
      <div className="h3">Quellen</div>
      <Gruppe>
        <div><span className="t">#Name<small>Durchsucht diesen Ordner zum Nachschlagen. Der Name muss genau stimmen oder eindeutig so anfangen.</small></span></div>
        <div><span className="t">github:owner/repo<small>Legt Übersicht und Dateiliste dieses Projekts von GitHub bei.</small></span></div>
      </Gruppe>
    </>
  ) })
}
