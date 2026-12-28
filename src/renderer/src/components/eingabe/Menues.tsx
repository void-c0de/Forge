// Knoepfe unter dem Textfeld: „+“, Modus, Modell mit Nachdenken und Profil, Pfeil neben „Senden“ waehrend eines Auftrags
// (docs/design/DESIGN.md, „Aufbau“ → Eingabefeld; Vorlage: #plus, #mode, #model in docs/design/quelle/logik.js). Alle Menues gehen nach oben auf.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useStore, setMode, loadModelsInfo, modelleBeimOeffnen, selectModel, startServer, chatProfile, setChatProfile, chatEffortInfo, setChatEffort, sandboxOn, toggleSandbox, type ProfileChoice } from '../../state/store'
import { effortMenu } from '../../../../core/effort'
import { modelFallbackText } from '../../../../core/model-fallback'
import { langsamAn } from '../../lib/takt'
import { MODES } from '../../lib/modus'
import { dazu, useBereich } from '../../state/ordner'
import OrdnerWahl from '../ordner/OrdnerWahl'
import { IconButton } from '../ui/Button'
import { Icon } from '../ui/Icon'
import Menu, { MenuItem, MenuPanel } from '../ui/Menu'

export interface PlusProps {
  dateien: () => void
  datei: () => void
  befehle: () => void
  hintergrund: () => void
  kannDatei: boolean
}

export function PlusMenue({ dateien, datei, befehle, hintergrund, kannDatei }: PlusProps): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState<'menue' | 'ordner' | null>(null)
  const b = useBereich()
  return (
    <>
      <button ref={ref} type="button" className="ib" aria-label="Hinzufügen" title="Dateien, Ordner, Befehle" aria-haspopup="menu" aria-expanded={auf === 'menue'} onClick={() => setAuf((x) => (x ? null : 'menue'))}><Icon name="plus" /></button>
      {auf === 'menue' && (
        <Menu anchor={ref} placement="top-start" label="Hinzufügen" onClose={() => setAuf(null)} entries={[
          { icon: 'clip', label: 'Dateien oder Fotos hinzufügen', keys: 'Strg U', hint: 'Gehen mit der Nachricht an das Modell. Du kannst sie auch ins Fenster ziehen oder mit Strg V einfügen.', run: dateien },
          { icon: 'folderPlus', label: 'Ordner hinzufügen', hint: 'Forge darf dort nachsehen, wenn es etwas braucht. Ändern darf es dort nur, wenn du es erlaubst.', run: () => setAuf('ordner') },
          { icon: 'file', label: 'Datei aus dem Ordner', keys: '@', disabled: !kannDatei, hint: kannDatei ? 'Öffnet die Dateien des Projekts zum Auswählen.' : 'Dieser Chat hat noch keinen Ordner.', run: datei },
          { icon: 'term', label: 'Befehle', keys: '/', hint: 'Schnellbefehle, Vorlagen und Skills.', run: befehle },
          { sep: true },
          { icon: 'bg', label: 'Im Hintergrund starten', keys: 'Strg Enter', hint: 'Startet den Text im Feld als eigenen Auftrag nebenher. Dieser Chat bleibt frei.', run: hintergrund }
        ]} />
      )}
      {auf === 'ordner' && <OrdnerWahl anchor={ref} placement="top-start" da={b.folders.map((f) => f.path)} onClose={() => setAuf(null)} onOk={(l) => void dazu(l.map((path) => ({ path })))} />}
    </>
  )
}

export function ModusMenue(): React.JSX.Element {
  const mode = useStore((s) => s.mode)
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  const m = MODES.find((x) => x.value === mode) ?? MODES[0]!
  return (
    <>
      <button ref={ref} type="button" className="pl" aria-haspopup="menu" aria-expanded={auf} aria-label={`Modus: ${m.label}`} title={m.desc} onClick={() => setAuf((x) => !x)}><span>{m.label}</span><Icon name="down" /></button>
      {auf && <Menu anchor={ref} placement="top-start" label="Modus" onClose={() => setAuf(false)} entries={MODES.map((x) => ({ id: x.value, label: x.label, desc: x.desc, checked: x.value === mode, run: () => setMode(x.value) }))} />}
    </>
  )
}

/** Nur zu sehen, solange Forge in einer Kopie arbeitet. */
export function KopieKnopf(): React.JSX.Element | null {
  if (!useStore((s) => sandboxOn(s))) return null
  return <button type="button" className="pl" aria-label="Arbeitet in einer Kopie" title="Forge arbeitet in einer Kopie deines Projekts. Am Ende übernimmst oder verwirfst du die Änderungen im Reiter „Änderungen“. Klick schaltet das für die nächsten Aufträge aus." onClick={toggleSandbox}><Icon name="box" /><span>Kopie</span></button>
}

export const PROFILE: { value: ProfileChoice; label: string; desc: string }[] = [
  { value: 'standard', label: 'Standard', desc: 'Prüft mit Tests, zweiter Blick nur bei Auffälligem' },
  { value: 'gruendlich', label: 'Gründlich', desc: 'Sieht jede Änderung ein zweites Mal durch' },
  { value: 'schnell', label: 'Schnell', desc: 'Ohne zweite Prüfung, am schnellsten fertig' }
]
export const NEU_LESEN = 'Ein Wechsel mitten im Chat liest den Verlauf einmal neu ein.'

export function ModellMenue(): React.JSX.Element {
  const info = useStore((s) => s.modelsInfo)
  const loading = useStore((s) => s.modelsLoading)
  const model = useStore((s) => s.model)
  const server = useStore((s) => s.serverStatus)
  const serverBusy = useStore((s) => s.serverBusy)
  // einzelne Werte, damit useStore nicht bei jedem Aufruf ein neues Objekt vergleicht
  const effort = useStore((s) => chatEffortInfo(s).value)
  const family = useStore((s) => chatEffortInfo(s).family)
  const angebot = useStore((s) => chatEffortInfo(s).angebot)
  const vorn = useStore((s) => chatEffortInfo(s).vorn)
  const stufe = useStore((s) => chatEffortInfo(s).stufe)
  const neuLesen = useStore((s) => { const e = chatEffortInfo(s); return e.hasMessages && e.early === true })
  const profil = useStore((s) => chatProfile(s))
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  const zu = useCallback((): void => setAuf(false), [])
  // Beim Oeffnen laden, dann alle 30 s solange offen
  useEffect(() => {
    if (!auf) return
    void modelleBeimOeffnen()
    return langsamAn(() => void loadModelsInfo(true), 30_000)
  }, [auf])

  const current = info?.models.find((x) => x.id === model)
  // Eingestelltes Modell fehlt auf dem Server -> Forge nimmt das vorhandene (Hinweis am Knopf und in der Liste)
  const ersatz = info?.status === 'ok' && info.fallback && info.fallback.wanted === model ? info.fallback : null
  const startet = server?.state === 'starting' || serverBusy
  const name = current?.name ?? model
  const ersatzText = ersatz ? modelFallbackText(ersatz.wanted, ersatz.used, info?.models.find((x) => x.id === ersatz.used)?.name) : ''
  const denken = effortMenu(family, angebot, effort, info?.status === 'ok' ? current?.loaded : undefined, vorn, stufe) // nur, was das Modell wirklich kennt
  return (
    <>
      <button ref={ref} type="button" className={`pl modell${ersatz ? ' warn' : ''}`} aria-haspopup="menu" aria-expanded={auf} aria-label={`Modell: ${name}${denken.label ? `, Nachdenken: ${denken.label}` : ''}`}
        title={ersatz ? ersatzText : `${model}${current?.loaded ? ' (geladen)' : ''}${denken.label ? `\nNachdenken: ${denken.label}` : ''}`} onClick={() => setAuf((x) => !x)}>
        <span className="pl-name">{name}</span>{denken.label && <span className="dim">{denken.label}</span>}<Icon name="down" />
      </button>
      {auf && (
        <MenuPanel anchor={ref} placement="top-start" label="Modell" className="modell-menue" onClose={zu} watch={info}>
          <div className="mi-head"><span>Modell</span><IconButton icon="again" size={14} label="Liste neu laden" onClick={() => void loadModelsInfo(true)} /></div>
          {loading && !info && <div className="mi-text">Lädt …</div>}
          {ersatz && <div className="mi-text warn" role="note">{ersatzText}</div>}
          {info?.status === 'error' && info.error && (
            <div className="mi-text fehler">
              <div>{info.error.message}</div>
              {info.error.hint && <div>{info.error.hint}</div>}
              {(server?.state === 'stopped' || server?.state === 'error' || !server) && <button type="button" className="sbtn" disabled={startet} onClick={() => void startServer()}>{startet ? 'Startet …' : 'Modell-Server starten'}</button>}
              {server?.state === 'foreign' && <div>Ein fremder Modell-Server läuft bereits. Forge startet keinen zweiten.</div>}
            </div>
          )}
          {info?.status === 'ok' && info.models.length === 0 && <div className="mi-text">In llama-swap.yaml steht noch kein Modell.</div>}
          {info && info.models.length > 0 && (
            <div className="mi-scroll">
              {info.models.map((x) => <MenuItem key={x.id} kind="radio" checked={x.id === model} hint={`${x.id}${x.loaded ? ' (geladen)' : ''}`} onClick={() => { void selectModel(x.id); zu() }}>{x.name ?? x.id}</MenuItem>)}
            </div>
          )}
          <hr role="separator" />
          <div className="mi-head" title="Mehr Nachdenken = gründlichere Antworten, dauert aber länger. Gilt für diesen Chat.">Nachdenken</div>
          {denken.options.map((o) => (
            <MenuItem key={o.value} kind="radio" checked={o.value === denken.value} hint={[o.note, o.recommended ? 'empfohlen' : '', neuLesen && o.value !== denken.value ? NEU_LESEN : ''].filter(Boolean).join('. ') || undefined}
              onClick={() => { void setChatEffort(o.value); zu() }}>{o.label}</MenuItem>
          ))}
          {denken.text && <div className="mi-text">{denken.text}</div>}
          {neuLesen && denken.options.length > 0 && <div className="mi-text">{NEU_LESEN}</div>}
          <hr role="separator" />
          <div className="mi-head" title="Wie gründlich Forge am Ende eines Auftrags prüft. Gilt für diesen Chat.">Prüfen</div>
          {PROFILE.map((p) => <MenuItem key={p.value} kind="radio" checked={p.value === profil} hint={p.desc} onClick={() => { void setChatProfile(p.value); zu() }}>{p.label}</MenuItem>)}
        </MenuPanel>
      )}
    </>
  )
}

export interface SendenProps {
  laeuft: boolean
  hatText: boolean
  /** statt „Senden“, z. B. „Antworten“ */
  name?: string
  senden: () => void
  jetzt: () => void
  einreihen: () => void
  stopp: () => void
}
/** Ruhe: ein Knopf. Laeuft etwas: Stopp; steht dabei Text im Feld, davor „Einspeisen“ mit kleinem Pfeil. */
export function SendeKnoepfe({ laeuft, hatText, name, senden, jetzt, einreihen, stopp }: SendenProps): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  useEffect(() => { if (!laeuft || !hatText) setAuf(false) }, [laeuft, hatText])
  if (!laeuft) return <button type="button" className="go" aria-disabled={!hatText || undefined} aria-label={name ?? 'Senden'} title={`${name ?? 'Senden'} (Enter)`} onClick={senden}><Icon name="up" /></button>
  return (
    <>
      {hatText && (
        <span className="go-doppel">
          <button type="button" className="go" aria-label={name ?? 'Einspeisen'} title={name ? `${name} (Enter)` : 'An den laufenden Auftrag geben (Enter): kommt vor dem nächsten Schritt dran, nichts wird abgebrochen'} onClick={senden}><Icon name="up" /></button>
          {!name && <button ref={ref} type="button" className="go-mehr" aria-label="Anders senden" title="Jetzt senden oder einreihen" aria-haspopup="menu" aria-expanded={auf} onClick={() => setAuf((x) => !x)}><Icon name="down" size={14} /></button>}
        </span>
      )}
      <button type="button" className="go stop" aria-label="Stoppen" title="Stoppen (Strg .)" onClick={stopp}><Icon name="stop" /></button>
      {auf && (
        <Menu anchor={ref} placement="top-end" label="Anders senden" onClose={() => setAuf(false)} entries={[
          { label: 'Jetzt senden', desc: 'Unterbricht nur die laufende Antwort', keys: 'Umschalt Strg Enter', run: jetzt },
          { label: 'Einreihen', desc: 'Geht raus, wenn der Auftrag fertig ist', keys: 'Alt Enter', run: einreihen }
        ]} />
      )}
    </>
  )
}
