// Einstellungen -> Daten: Forge unter Windows UND Linux (Dual-Boot) mit denselben Daten benutzen.
// Gemeinsamer Datenordner (Zeiger, Sperre, Daten kopieren) und Pfad-Zuordnung Windows <-> Linux. Jedes Feld mit Hilfetext.
import React, { useEffect, useState } from 'react'
import type { DataDirCheck, DataDirInfo, PathMapRule } from '../../../preload/api'
import { getApi } from '../state/api'
import { errText, toast, useStore } from '../state/store'
import { bereich } from '../state/einstellungen'
import { Button, IconButton } from './ui/Button'
import { fragen } from './ui/Frage'
import { Feld, Nachfrage, Opt } from './einstellungen/Zeilen'
import { mapPath, ruleError } from '../../../core/paths/map'
import { WinDataSection } from './WinDataPanel'

const LOCK_TEXT: Record<DataDirInfo['lock']['state'], string> = {
  frei: 'In Ordnung – nur diese Forge-Instanz benutzt den Ordner.',
  eigen: 'In Ordnung – nur diese Forge-Instanz benutzt den Ordner.',
  uebernommen: 'Übernommen – Forge war zuletzt nicht sauber beendet.',
  fremd: 'Übernommen von einem anderen System – bitte lesen.',
  besetzt: 'Besetzt – eine andere Forge-Instanz benutzt den Ordner.',
  fehler: 'Fehler – Sperrdatei nicht schreibbar.'
}

export default function DataPane(): React.JSX.Element {
  const draft = useStore((s) => s.settings.data) ?? { pathMap: [], perOs: {} }
  const d = bereich('data')
  const api = (getApi() as Partial<ReturnType<typeof getApi>>).dataDir
  const [info, setInfo] = useState<DataDirInfo | null>(null)
  const [dir, setDir] = useState('')
  const [check, setCheck] = useState<DataDirCheck | null>(null)
  const [copy, setCopy] = useState(true)
  const [overwrite, setOverwrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const [probe, setProbe] = useState('')

  useEffect(() => {
    if (!api) return
    let alive = true
    api.info().then((i) => { if (alive) setInfo(i) }).catch((e) => setMsg({ text: errText(e), ok: false }))
    return () => { alive = false }
  }, [api])

  if (!api) return <Opt name="Datenordner" hilfe="Diese Version kennt den gemeinsamen Datenordner noch nicht." />

  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true); setMsg(null)
    try { await fn() } catch (e) { setMsg({ text: errText(e), ok: false }) } finally { setBusy(false) }
  }
  const pick = (): Promise<void> => act(async () => {
    const p = await api.pick()
    if (p) { setDir(p); setCheck(await api.check({ dir: p })) }
  })
  const runCheck = (): Promise<void> => act(async () => { setCheck(await api.check({ dir })) })
  const apply = (target: string | null): Promise<void> => act(async () => {
    if (target !== null && copy && overwrite && !(await fragen({ titel: 'Dateien im Ziel ersetzen?', text: 'Vorher sichert Forge sie im Ziel in einen eigenen Ordner.', ja: 'Ersetzen', weg: true }))) return
    const r = await api.set({ dir: target, copy, overwrite: copy && overwrite })
    setMsg({ text: r.message, ok: r.ok })
    if (r.ok) setInfo(await api.info())
  })
  const takeLock = (): Promise<void> => act(async () => { setInfo(await api.takeLock()); toast('Sperre übernommen', 'success') })

  const rules = draft.pathMap
  const setRule = (i: number, patch: Partial<PathMapRule>): void => d({ pathMap: rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })
  const autoRule = info?.roots['win32'] && info.roots['linux'] ? { windows: info.roots['win32'], linux: info.roots['linux'] } : null
  // Automatische Zuordnungen vom Main-Prozess (Datenordner + Laufwerk der Windows-Partition), sonst aus roots abgeleitet
  const autoRules = info?.autoRules ?? (autoRule ? [autoRule] : [])
  const platform = info?.platform ?? 'win32'
  const probeOut = probe.trim() ? mapPath(probe.trim(), [...rules, ...autoRules], platform) : ''
  const shared = !!info && info.current !== info.defaultDir
  const lockBad = info && (info.lock.state === 'fremd' || info.lock.state === 'besetzt' || info.lock.state === 'fehler')

  return (
    <>
      <Opt name="Hier liegt alles" hilfe={info?.pendingRestart ? `Gewechselt zu ${info.pointer ?? 'dem üblichen Ordner'}. Gilt nach einem Neustart.` : info ? <span className="mono">{info.current}</span> : 'Der Ort wird gelesen.'} fehler={info?.error}
        mehr={`Hier liegen Chats, Gedächtnis und Einstellungen. Üblich ist ${platform === 'win32' ? '%APPDATA%\\Forge' : '~/.config/Forge'}. Mit Windows und Linux auf einem PC können beide denselben Ordner auf einer gemeinsamen Partition benutzen, aber nie gleichzeitig.`}>
        {info?.pendingRestart && <Button kind="primary" disabled={busy} onClick={() => void api.relaunch()}>Neu starten</Button>}
        {!info?.pendingRestart && shared && <Button disabled={busy || !info?.pointer} title="Der gemeinsame Ordner bleibt unverändert" onClick={() => void apply(null)}>Zurück zum üblichen Ordner</Button>}
      </Opt>
      {info && info.lock.state !== 'frei' && info.lock.state !== 'eigen' && (
        <Opt name="Belegung" hilfe={lockBad ? undefined : LOCK_TEXT[info.lock.state]} fehler={lockBad ? `${LOCK_TEXT[info.lock.state]} ${info.lock.message}` : null} mehr="Forge merkt sich im Datenordner, welcher PC ihn gerade benutzt. So arbeiten nie zwei gleichzeitig darin.">
          {info.lock.state === 'besetzt' && <Nachfrage disabled={busy} frage="Sicher, dass kein anderes Forge mit diesem Ordner läuft?" ja="Übernehmen" onJa={() => void takeLock()}>Übernehmen</Nachfrage>}
        </Opt>
      )}
      {info && <WinDataSection info={info} />}
      <Opt name="Anderen Ordner benutzen" hilfe="Zum Beispiel auf einer Partition, die Windows und Linux lesen können. Gilt nach einem Neustart." fehler={check && !check.ok ? check.message : msg && !msg.ok ? msg.text : null} unten={
        <>
          <div className="zeile-ein">
            <input type="text" aria-label="Neuer Datenordner" value={dir} onChange={(e) => { setDir(e.target.value); setCheck(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && dir.trim()) { e.preventDefault(); void runCheck() } }} placeholder={platform === 'win32' ? 'D:\\ForgeDaten' : '/mnt/daten/ForgeDaten'} spellCheck={false} />
            <Button disabled={busy} onClick={() => void pick()}>Wählen …</Button>
            <Button disabled={busy || !dir.trim()} onClick={() => void runCheck()}>Prüfen</Button>
          </div>
          {check?.ok && <div className="dim">{check.message}</div>}
          {msg?.ok && <div className="dim">{msg.text}</div>}
          {!!dir.trim() && <>
            <label className="wahlzeile"><input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} /><span>Bisherige Daten mitnehmen<small>Der alte Ordner bleibt, wie er ist. Beim zweiten System ausschalten: dort liegen die Daten schon.</small></span></label>
            <label className="wahlzeile"><input type="checkbox" checked={overwrite} disabled={!copy} onChange={(e) => setOverwrite(e.target.checked)} /><span>Vorhandene Dateien im Ziel ersetzen<small>Nur bei älteren Daten im Ziel. Forge sichert sie vorher dort.</small></span></label>
            <div className="acts"><Button kind="primary" small disabled={busy} onClick={() => void apply(dir.trim())}>{busy ? 'Bitte warten …' : 'Diesen Ordner benutzen'}</Button></div>
          </>}
        </>} />
      <Opt name="Pfade zwischen Windows und Linux" hilfe="Sagt Forge, wo derselbe Ort auf dem anderen System liegt." mehr={'Chats und Projekte merken sich ganze Pfade. Links steht der Ort unter Windows, rechts derselbe Ort unter Linux, zum Beispiel C:\\ und /mnt/windows. Gilt in beide Richtungen, ganz erst nach einem Neustart. Unter Linux zählt die Groß- und Kleinschreibung.'} unten={
        <>
          {rules.map((r, i) => {
            const err = r.windows.trim() || r.linux.trim() ? ruleError(r) : null // eine neue, noch leere Zeile ist kein Fehler
            return (
              <div key={i}>
                <div className="zeile-ein">
                  <Feld wert={r.windows} placeholder={'C:\\'} aria-label="Ort unter Windows" onSpeichern={(v) => setRule(i, { windows: v })} />
                  <Feld wert={r.linux} placeholder="/mnt/windows" aria-label="Ort unter Linux" onSpeichern={(v) => setRule(i, { linux: v })} />
                  <IconButton icon="trash" size={14} label="Zeile entfernen" onClick={() => d({ pathMap: rules.filter((_, j) => j !== i) })} />
                </div>
                {err && <small className="opt-fehler">{err}</small>}
              </div>
            )
          })}
          {autoRules.map((r) => <div key={r.windows + r.linux} className="dim">Von selbst erkannt: <span className="mono">{r.windows}</span> ist <span className="mono">{r.linux}</span></div>)}
          <div className="acts"><Button small icon="plus" onClick={() => d({ pathMap: [...rules, { windows: '', linux: '' }] })}>Zeile hinzufügen</Button></div>
          {(rules.length > 0 || autoRules.length > 0) && <label className="field"><span className="field-label">Ausprobieren</span>
            <input type="text" value={probe} onChange={(e) => setProbe(e.target.value)} placeholder={platform === 'win32' ? '/mnt/windows/Users/du/projekt' : 'C:\\Users\\du\\projekt'} spellCheck={false} />
            {probeOut && <span className="dim">{probeOut === probe.trim() ? 'Bleibt so, keine Zeile passt.' : <>Wird zu <span className="mono">{probeOut}</span></>}</span>}
          </label>}
        </>} />
    </>
  )
}
