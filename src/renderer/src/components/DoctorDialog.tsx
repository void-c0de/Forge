// Welle 18 C Punkt 9: Forge-Doktor - Dialog mit Ampel (rot/gelb/gruen) und je Punkt "Was tun?". Geoeffnet ueber das Menue ⋯
// (bzw. die Befehls-Palette: openDoctor). Der Hauptprozess prueft (doctor.ts); hier nur Anzeige und die Knoepfe Beenden (verwaister
// Modell-Server, mit Rueckfrage), Server starten und Einstellungen oeffnen.
import React, { useCallback, useEffect, useState } from 'react'
import type { DoctorGroup, DoctorItem, DoctorLevel, DoctorReport } from '../../../core/types'
import { useStore, openDoctor, openSettings, startServer, killOrphanServer, errText, type SettingsTab } from '../state/store'
import { getApi } from '../state/api'
import { registerPaletteItems } from '../lib/palette'
import Dialog from './ui/Dialog'

// Befehls-Palette (Strg+K): Eintrag "Forge-Doktor"
registerPaletteItems(() => [{
  id: 'act:doctor', section: 'aktion', label: 'Forge-Doktor', detail: 'Prüft Werkzeuge, Modell-Server, Dienste und System – Ampel mit „Was tun?“',
  keywords: 'doktor diagnose pruefen prüfen fehler hilfe ampel verwaist server', run: () => openDoctor(true)
}])

export const DOCTOR_GROUPS: { id: DoctorGroup; title: string }[] = [
  { id: 'werkzeuge', title: 'Werkzeuge' },
  { id: 'server', title: 'Modell-Server (llama-swap)' },
  { id: 'dienste', title: 'Prozesse und Dienste' },
  { id: 'system', title: 'System' }
]

/** Kurzwort je Ampelstufe (auch fuer Bildschirmleser). */
export const LEVEL_TEXT: Record<DoctorLevel, string> = { ok: 'in Ordnung', warn: 'Hinweis', error: 'Problem', info: 'Info' }
const AMPEL_TEXT: Record<DoctorReport['level'], string> = { gruen: 'Grün', gelb: 'Gelb', rot: 'Rot' }

/** Punkte einer Gruppe (Reihenfolge wie geprueft). */
export function itemsOf(report: DoctorReport | null, group: DoctorGroup): DoctorItem[] {
  return (report?.items ?? []).filter((i) => i.group === group)
}

/** Was den Benutzer braucht, egal aus welcher Gruppe: zuerst die Probleme, dann die Hinweise, sonst in der Reihenfolge der Pruefung. */
export function offenePunkte(report: DoctorReport | null): DoctorItem[] {
  const items = report?.items ?? []
  return [...items.filter((i) => i.level === 'error'), ...items.filter((i) => i.level === 'warn')]
}

function ItemAction({ item, onDone }: { item: DoctorItem; onDone: () => void }): React.JSX.Element | null {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const a = item.action
  if (!a) return null
  if (a.kind === 'kill-orphan' && a.pid) {
    if (!confirm) return <button type="button" className="btn small-btn danger" title="Beendet genau diesen einen Prozess – Forge fragt vorher nach" onClick={() => setConfirm(true)}>{a.label}</button>
    return (
      <span className="doc-confirm" role="group" aria-label="Beenden bestätigen">
        <span className="small">PID {a.pid} wirklich beenden?</span>
        <button type="button" className="btn small-btn danger" disabled={busy} title="Prozess jetzt beenden (der Grafikspeicher wird frei)"
          onClick={() => { setBusy(true); void killOrphanServer(a.pid!).finally(() => { setBusy(false); setConfirm(false); onDone() }) }}>{busy ? 'Beendet …' : 'Ja, beenden'}</button>
        <button type="button" className="btn small-btn" disabled={busy} onClick={() => setConfirm(false)}>Abbrechen</button>
      </span>
    )
  }
  if (a.kind === 'start-server') {
    return <button type="button" className="btn small-btn" disabled={busy} title="llama-swap jetzt starten (Forge startet nie einen zweiten Modell-Server)"
      onClick={() => { setBusy(true); void startServer().finally(() => { setBusy(false); onDone() }) }}>{busy ? 'Startet …' : a.label}</button>
  }
  if (a.kind === 'open-settings') {
    return <button type="button" className="btn small-btn" title="Öffnet die passende Seite der Einstellungen" onClick={() => { openDoctor(false); openSettings(true, (a.tab ?? 'verbindung') as SettingsTab) }}>{a.label}</button>
  }
  return null
}

export function DoctorItemRow({ item, onDone }: { item: DoctorItem; onDone: () => void }): React.JSX.Element {
  return (
    <div className={`doc-item ${item.level}`}>
      <span className="doc-dot" aria-hidden />
      <div className="doc-main">
        <div className="doc-label">{item.label} {item.level === 'error' || item.level === 'warn' ? <span className="dim">{LEVEL_TEXT[item.level]}</span> : <span className="sr-only">({LEVEL_TEXT[item.level]})</span>}</div>
        <div className="doc-detail muted small">{item.detail}</div>
        {item.fix && (
          <details className="doc-fix" open={item.level === 'error'}>
            <summary>Was tun?</summary>
            <p>{item.fix}</p>
          </details>
        )}
      </div>
      <div className="doc-act"><ItemAction item={item} onDone={onDone} /></div>
    </div>
  )
}

/** Ampel: die Lampe der Gesamtstufe leuchtet. */
export function Ampel({ level }: { level: DoctorReport['level'] | null }): React.JSX.Element {
  return (
    <div className={`doc-ampel ${level ?? 'aus'}`} role="img" aria-label={level ? `Ampel: ${AMPEL_TEXT[level]}` : 'Ampel: wird geprüft'}>
      <span className="lamp rot" />
      <span className="lamp gelb" />
      <span className="lamp gruen" />
    </div>
  )
}

export function DoctorBody({ report, busy, error, onRerun }: { report: DoctorReport | null; busy: boolean; error: string | null; onRerun: () => void }): React.JSX.Element {
  const braucht = offenePunkte(report)
  return (
    <div className="doc-body">
      <div className="doc-top">
        <Ampel level={busy && !report ? null : report?.level ?? null} />
        <div className="doc-summary">
          <div className="doc-summary-text">{busy && !report ? 'Forge prüft …' : error ? 'Prüfung fehlgeschlagen' : report?.summary ?? ''}</div>
          <div className="muted small">
            {report ? `Geprüft ${new Date(report.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · ` : ''}
            Unter „Was tun?“ steht jeweils der nächste Schritt.
          </div>
        </div>
        <button type="button" className="btn" disabled={busy} title="Alle Punkte noch einmal prüfen (dauert einige Sekunden)" onClick={onRerun}>{busy ? <><span className="spinner" /> Prüft …</> : 'Erneut prüfen'}</button>
      </div>
      {error && <div className="err small">{error}</div>}
      {[{ id: 'offen', title: 'Das braucht dich', items: braucht }, ...DOCTOR_GROUPS.map((g) => ({ ...g, items: itemsOf(report, g.id).filter((i) => !braucht.includes(i)) }))].map((g) => (
        g.items.length > 0 && (
          <section key={g.id} className="doc-group">
            <h4>{g.title}</h4>
            {g.items.map((i) => <DoctorItemRow key={i.id} item={i} onDone={onRerun} />)}
          </section>
        )
      ))}
    </div>
  )
}

export default function DoctorDialog(): React.JSX.Element | null {
  const open = useStore((s) => s.doctorOpen)
  const [report, setReport] = useState<DoctorReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (): Promise<void> => {
    const api = getApi().doctor
    if (!api) { setError('Diese Forge-Version kennt den Forge-Doktor noch nicht.'); return }
    setBusy(true)
    setError(null)
    try { setReport(await api.run()) } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { if (open) void run() }, [open, run])
  if (!open) return null
  return (
    <Dialog className="doctor" title="Forge-Doktor" onClose={() => openDoctor(false)}
      note="Prüft Werkzeuge, Modell-Server, Dienste und System. Er ändert nichts von selbst – Knöpfe wie „Beenden“ fragen vorher.">
      <DoctorBody report={report} busy={busy} error={error} onRerun={() => void run()} />
    </Dialog>
  )
}
