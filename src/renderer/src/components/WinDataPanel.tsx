// Linux (Dual-Boot): Forge-Daten von Windows finden und gemeinsam nutzen.
// - WinDataOffer: Dialog beim ersten Start („Deine Forge-Daten von Windows gefunden … Gemeinsam nutzen?“)
// - WinDataSection: Abschnitt in Einstellungen -> Daten (suchen, Nur-Lesen-Hinweis, „Windows-Laufwerk immer einbinden“)
// Gemeinsamer Ort ist der Windows-Datenordner selbst (C:\Users\<du>\AppData\Roaming\Forge) - unter Windows ändert sich nichts.
import { Opt } from './einstellungen/Zeilen'
import { Button } from './ui/Button'
import React, { useEffect, useState } from 'react'
import type { DataDirInfo, FstabPlan, WinAdoptResult, WinDataCandidate, WinDataScan } from '../../../preload/api'
import { getApi } from '../state/api'
import { errText, toast } from '../state/store'
import Dialog from './ui/Dialog'

type DataApi = NonNullable<ReturnType<typeof getApi>['dataDir']>
const dataApi = (): Partial<DataApi> | undefined => (getApi() as Partial<ReturnType<typeof getApi>>).dataDir

const gb = (b: number): string => (b ? `${Math.round(b / 1024 ** 3)} GB` : '')

async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(`${what} kopiert`, 'success')
  } catch {
    toast('Kopieren nicht möglich – bitte markieren und mit Strg C kopieren.', 'error')
  }
}

/** Erklärung + Ein-Klick-Befehl, wenn die Windows-Partition nur lesbar ist (Schnellstart/Ruhezustand). */
export function ReadOnlyHelp(): React.JSX.Element {
  return (
    <div className="windata-ro">
      <p className="hint">
        <b>Warum nur lesbar?</b> Windows sperrt seine Partition, solange der <b>Schnellstart</b> an ist oder Windows im Ruhezustand ist –
        sonst könnten Daten kaputtgehen. Forge zeigt und benutzt deine Wissenspunkte trotzdem; Neues speichert es vorerst unter Linux und trägt es
        automatisch nach, sobald die Partition schreibbar ist.
      </p>
      <ol className="hint windata-steps">
        <li>Windows starten, auf Start rechtsklicken → „Terminal (Administrator)“ bzw. „PowerShell (Administrator)“.</li>
        <li>Diesen Befehl einfügen und Enter drücken (schaltet Schnellstart und Ruhezustand aus):</li>
      </ol>
      <div className="probe-row">
        <span className="mono">powercfg /h off</span>
        <button type="button" className="btn small-btn" onClick={() => void copy('powercfg /h off', 'Befehl')}>Befehl kopieren</button>
      </div>
      <p className="hint">3. Windows über Start → Ein/Aus → <b>Herunterfahren</b> beenden (nicht Ruhezustand), dann Linux starten.</p>
    </div>
  )
}

/** Ein gefundener Windows-Datenordner mit Laufwerks-Zuordnung und Knopf „Gemeinsam nutzen“. */
function CandidateCard({ c, onDone }: { c: WinDataCandidate; onDone?: (r: WinAdoptResult) => void }): React.JSX.Element {
  const api = dataApi()
  const [drives, setDrives] = useState<Record<string, string>>(() => Object.fromEntries(c.drives.map((d) => [d.letter, d.mount ?? ''])))
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<WinAdoptResult | null>(null)
  const adopt = async (): Promise<void> => {
    if (!api?.winAdopt) return
    setBusy(true)
    try {
      const r = await api.winAdopt({ dir: c.dir, drives: c.drives.map((d) => ({ letter: d.letter, mount: drives[d.letter] || null })) })
      setRes(r)
      onDone?.(r)
    } catch (e) {
      setRes({ ok: false, dir: null, readOnly: false, restartNeeded: false, message: errText(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="windata-card">
      <div className="windata-count">
        <b>{c.memoryCount}</b> Wissenspunkte · <b>{c.sessionCount}</b> Chats{c.hasSettings ? ' · Einstellungen' : ''}
        {c.active && <span className="badge accent">wird benutzt</span>}
        {!c.writable && <span className="badge">nur lesbar</span>}
      </div>
      <div className="hint">
        Windows: <span className="mono">{c.winDir}</span><br />
        Linux: <span className="mono">{c.dir}</span>{c.label ? ` (Partition „${c.label}“)` : ''}
      </div>
      {!c.writable && <ReadOnlyHelp />}
      {c.drives.map((d) => (
        <label key={d.letter} className="field">
          <span className="field-label">Laufwerk {d.letter}</span>
          <select value={drives[d.letter] ?? ''} onChange={(e) => setDrives({ ...drives, [d.letter]: e.target.value })}>
            <option value="">nicht zuordnen</option>
            {d.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
          <p className="hint">
            Deine Forge-Daten erwähnen Pfade auf {d.letter} (z. B. <span className="mono">{d.samples[0] ?? d.letter + '\\…'}</span>). Wähle, wo diese
            Partition unter Linux eingebunden ist – dann findet Forge Projekte und Wissensquellen dort auch unter Linux.
            {d.mount ? ' Automatisch erkannt.' : d.options.length ? ' Nicht eindeutig – bitte wählen.' : ' Keine passende Partition eingebunden – kann später unter „Pfad-Zuordnung“ ergänzt werden.'}
          </p>
        </label>
      ))}
      {!c.active && !res?.ok && (
        <button type="button" className="btn primary windata-adopt" disabled={busy} onClick={() => void adopt()}>
          {busy ? 'Bitte warten …' : 'Ja, gemeinsam nutzen'}
        </button>
      )}
      {res && (
        <div className={`windata-result ${res.ok ? 'hint' : 'err small'}`}>
          {res.message}
          {res.ok && res.restartNeeded && (
            <div className="probe-row">
              <button type="button" className="btn primary small-btn" onClick={() => void api?.relaunch?.()}>Forge jetzt neu starten</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ScanResult({ scan }: { scan: WinDataScan }): React.JSX.Element {
  return (
    <>
      {scan.candidates.map((c) => <CandidateCard key={c.dir} c={c} />)}
      {scan.messages.map((m, i) => <p key={i} className="hint">{m}</p>)}
    </>
  )
}

/** Dialog beim Start (nur Linux, nur wenn noch kein gemeinsamer Ordner eingestellt ist). */
export function WinDataOffer(): React.JSX.Element | null {
  const [scan, setScan] = useState<WinDataScan | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const api = dataApi()
    if (!api?.winOffer) return
    let alive = true
    api.winOffer().then((s) => { if (alive && s) { setScan(s); setOpen(true) } }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  if (!open || !scan) return null
  const api = dataApi()
  const unmounted = scan.partitions.filter((p) => !p.mountpoint && !p.bitlocker)
  const mountAndScan = async (): Promise<void> => {
    if (!api?.winScan) return
    setBusy(true)
    try { setScan(await api.winScan({ mount: true, interactive: true })) } catch (e) { toast(errText(e), 'error') } finally { setBusy(false) }
  }
  const total = scan.candidates.reduce((n, c) => n + c.memoryCount, 0)
  const chats = scan.candidates.reduce((n, c) => n + c.sessionCount, 0)
  return (
    <Dialog size="small" className="windata-offer" label="Forge-Daten von Windows" keepOnBackdrop closeTitle="Später" onClose={() => setOpen(false)}
      title={scan.candidates.length ? 'Deine Forge-Daten von Windows gefunden' : 'Windows-Partition gefunden'}
      actions={(
        <>
          <button type="button" className="btn" title="Nicht mehr automatisch fragen (Einstellungen → System → Datenordner unter „Windows-Daten suchen“ geht immer)" onClick={() => { void api?.winDismiss?.(); setOpen(false) }}>Nicht mehr fragen</button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>Später</button>
        </>
      )}>
        <div className="dialog-body">
          {scan.candidates.length ? (
            <>
              <p>
                Auf deiner Windows-Partition liegen deine Forge-Daten (<b>{total} Einträge im Gedächtnis, {chats} Chats</b>). <b>Gemeinsam nutzen?</b>
              </p>
              <p className="hint">
                Dann benutzen Windows und Linux <b>dieselben Dateien</b> – was du unter Linux lernst, ist auch unter Windows da und umgekehrt.
                Deine bisherigen Linux-Daten werden vorher gesichert und zusammengeführt, es wird nichts gelöscht. Unter Windows ändert sich nichts.
              </p>
              <ScanResult scan={scan} />
            </>
          ) : (
            <>
              <p>Linux hat deine Windows-Partition noch nicht eingebunden{unmounted[0] ? ` („${unmounted[0].label || unmounted[0].device}“, ${gb(unmounted[0].size)})` : ''}.</p>
              <p className="hint">„Einbinden und suchen“ macht sie lesbar und sucht dort deine Forge-Daten. Linux fragt dabei eventuell nach deinem Passwort.</p>
              {scan.messages.map((m, i) => <p key={i} className="hint">{m}</p>)}
              <button type="button" className="btn primary" disabled={busy} onClick={() => void mountAndScan()}>{busy ? 'Bitte warten …' : 'Einbinden und suchen'}</button>
            </>
          )}
        </div>
    </Dialog>
  )
}

/** Abschnitt in Einstellungen -> Daten (nur Linux). */
export function WinDataSection({ info }: { info: DataDirInfo }): React.JSX.Element | null {
  const api = dataApi()
  const [scan, setScan] = useState<WinDataScan | null>(null)
  const [plan, setPlan] = useState<FstabPlan | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null)
  if (info.platform !== 'linux' || !api?.winScan) return null
  const act = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true); setMsg(null)
    try { await fn() } catch (e) { setMsg({ text: errText(e), ok: false }) } finally { setBusy(false) }
  }
  return (
    <>
      <Opt name="Daten von Windows benutzen" hilfe={info.anchor ? <>Gemeinsam mit Windows: Laufwerk {info.anchor.letter} ist hier <span className="mono">{info.anchor.mount}</span>.</> : info.note || 'Windows und Linux benutzen dann dieselben Chats und dasselbe Gedächtnis.'} fehler={info.readOnlyDir ? `Gerade nur lesbar: ${info.readOnlyDir}` : null}
        mehr={<>Auf der Windows-Partition liegt der Ordner <code>AppData\Roaming\Forge</code> deines Benutzers. „Suchen“ bindet die Partition ein, wenn nötig (Linux fragt vielleicht nach deinem Passwort). „Immer einbinden“ sorgt dafür, dass sie bei jedem Start schon da ist.</>} unten={
        <>
          {info.readOnlyDir && <ReadOnlyHelp />}
          {info.pendingSince !== undefined && <div className="dim">{info.pendingSince > 0 ? `Änderungen seit ${new Date(info.pendingSince).toLocaleString('de-DE')}` : 'Deine Linux-Daten'} kommen von selbst in den gemeinsamen Ordner, sobald die Windows-Partition beschreibbar ist.</div>}
          <div className="acts">
            <Button small disabled={busy} onClick={() => void act(async () => setScan(await api.winScan!({ mount: true, interactive: true })))}>{busy ? 'Bitte warten …' : 'Windows-Daten suchen'}</Button>
            <Button small disabled={busy} onClick={() => void act(async () => setPlan(await api.fstabPreview!({})))}>Immer einbinden …</Button>
          </div>
        </>} />
      {scan && <ScanResult scan={scan} />}
      {plan && (
        <div className="field windata-fstab">
          <span className="field-label">Vorschau: Zeile für /etc/fstab</span>
          {plan.line && <pre className="mono windata-line">{plan.line}</pre>}
          <p className="hint">{plan.message}</p>
          {plan.line && (
            <p className="hint">
              Bedeutung: Partition (UUID) → Ordner <span className="mono">{plan.mountPoint}</span>, Treiber ntfs3, gehört dir (uid/gid),
              Windows-taugliche Dateinamen, <i>nofail</i> = Linux startet auch ohne sie, <i>x-gvfs-show</i> = erscheint im Dateimanager.
              /etc/fstab wird vorher gesichert (/etc/fstab.forge-sicherung-…).
            </p>
          )}
          <div className="probe-row">
            {plan.ok && plan.canPkexec && (
              <button type="button" className="btn primary small-btn" disabled={busy} onClick={() => void act(async () => {
                const r = await api.fstabApply!({ device: plan.device })
                setMsg({ text: r.message, ok: r.ok })
              })}>Eintragen (fragt nach Passwort)</button>
            )}
            {plan.ok && plan.command && <button type="button" className="btn small-btn" onClick={() => void copy(plan.command, 'Befehl')}>Befehl fürs Terminal kopieren</button>}
          </div>
          {plan.ok && !plan.canPkexec && <p className="hint">pkexec fehlt – den kopierten Befehl im Terminal einfügen (fragt nach deinem Passwort).</p>}
        </div>
      )}
      {msg && <div className={msg.ok ? 'hint' : 'err small'}>{msg.text}</div>}
    </>
  )
}
