// Welle 15: Update-Knopf oben rechts in der Titelleiste (nur sichtbar, wenn es ein Update gibt) mit Karte "Update Build N":
// Aenderungsliste, "Jetzt aktualisieren" (Download mit Fortschritt, sha256-Pruefung, Austausch, Neustart). Laeuft ein Auftrag,
// fragt die Karte "Nach dem Auftrag aktualisieren?". Lehnt GitHub den Update-Token ab (401) und geht
// es auch ohne ihn nicht, erscheint stattdessen ein Warnknopf, der die Einstellungen → Updates oeffnet.
import React, { useRef, useState } from 'react'
import type { UpdateStatus } from '../../../preload/api'
import { useStore, openUpdateCard, installUpdate, installFest, installFestSpaeter, cancelUpdate, openSettings } from '../state/store'
import { fmtNewsDate } from '../../../core/neuigkeiten'
import { ausgabeText, type Ausgabe } from '../../../core/ausgabe'
import { Icon } from './ui/Icon'
import Popover from './ui/Popover'

/** Groesse in MB/KB (deutsch). */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 KB'
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`
  return `${Math.max(1, Math.round(n / 1024)).toLocaleString('de-DE')} KB`
}

export function progressPct(p: UpdateStatus['progress']): number {
  if (!p || p.total <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((p.received / p.total) * 100)))
}

/** Was zeigt die Titelleiste? Update-Knopf (mit Zustand), Token-Warnung oder nichts. */
export function updatePill(u: UpdateStatus | null): { kind: 'update' | 'token' | 'umzug' | null; label: string; title: string } {
  if (!u) return { kind: null, label: '', title: '' }
  if (u.available) {
    const b = ausgabeText(u.available)
    const label = u.phase === 'downloading' ? `Lädt ${progressPct(u.progress)} %`
      : u.phase === 'verifying' ? 'Prüft …'
      : u.phase === 'waiting' ? 'Nach dem Auftrag'
      : u.phase === 'installing' ? 'Startet neu …'
      : 'Update'
    return { kind: 'update', label, title: `Forge-Update: ${b} ist verfügbar – Klick zeigt die Änderungen` }
  }
  if (u.token.invalid) return { kind: 'token', label: 'Zugang für Updates', title: 'Der Zugang für Updates ist abgelaufen oder ungültig – Klick öffnet Einstellungen → System' }
  if (u.umzug?.anbieten || u.umzug?.laeuft) {
    const label = !u.umzug.laeuft ? 'Schneller starten' : u.phase === 'downloading' ? `Lädt ${progressPct(u.progress)} %` : u.phase === 'waiting' ? 'Nach dem Auftrag' : u.phase === 'installing' ? 'Startet neu …' : 'Prüft …'
    return { kind: 'umzug', label, title: 'Forge fest installieren, dann entpackt es sich nicht mehr bei jedem Start' }
  }
  return { kind: null, label: '', title: '' }
}

function fmtDate(iso: string): string {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
}

/** Laden, Pruefen, Warten, Austauschen - oder was schiefging. */
export function UpdateFortschritt({ u, total }: { u: UpdateStatus; total: number }): React.JSX.Element {
  const pct = progressPct(u.progress)
  return (
    <>
      {u.phase === 'downloading' && (
        <div className="upd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="upd-bar"><div className="upd-bar-fill" style={{ width: `${pct}%` }} /></div>
          <div className="muted small">Lädt … {fmtBytes(u.progress?.received ?? 0)} von {fmtBytes(u.progress?.total ?? total)} ({pct} %){u.afterRun ? ' – wird nach dem Auftrag installiert' : ''}</div>
        </div>
      )}
      {u.phase === 'verifying' && <div className="upd-state"><span className="spinner" /> Prüft, ob der Download vollständig und echt ist …</div>}
      {u.phase === 'waiting' && <div className="upd-state">Geladen und geprüft – wird nach dem laufenden Auftrag installiert. Forge startet dann neu.</div>}
      {u.phase === 'installing' && <div className="upd-state"><span className="spinner" /> Forge wird aktualisiert und neu gestartet …</div>}
      {u.phase === 'error' && u.message && <div className="err small upd-err">{u.message}</div>}
    </>
  )
}

/** Welle 81: Es gibt einen kleinen Patch, aber Forge laeuft als einzelne Forge.exe. */
export const hotfixNurFest = (p: Ausgabe): string => `Es gibt „${ausgabeText(p)}“. Solche kleinen Patches gehen nur, wenn Forge fest installiert ist. Danach bietet Forge ihn dir an.`

/** Welle 74: Karte „Fest installieren“ (einzelne Forge.exe unter Windows). */
export function UmzugKarte({ u, ask, onInstall, onAfterRun, onAskCancel, onCancel, onLater }: {
  u: UpdateStatus; ask: boolean
  onInstall: () => void; onAfterRun: () => void; onAskCancel: () => void; onCancel: () => void; onLater: () => void
}): React.JSX.Element {
  const laeuft = !!u.umzug?.laeuft
  return (
    <div className="upd-card-body">
      <div className="upd-head"><span className="upd-title">Forge fest installieren</span></div>
      <div>Diese Forge.exe entpackt sich bei jedem Start neu (rund 330 MB). Installiert startet Forge ohne diese Wartezeit und steht im Startmenü.</div>
      {u.umzug?.patch && <div>{hotfixNurFest(u.umzug.patch)}</div>}
      <div className="muted">Chats, Einstellungen und Gedächtnis bleiben, wo sie sind. Administratorrechte sind nicht nötig. Klappt es nicht, läuft diese Forge.exe einfach weiter.</div>
      {laeuft || u.phase === 'error' ? <UpdateFortschritt u={u} total={u.progress?.total ?? 0} /> : null}
      {ask && !laeuft ? (
        <div className="upd-ask">
          <div>Ein Auftrag läuft gerade. Danach installieren?</div>
          <div className="upd-actions">
            <button type="button" className="btn" onClick={onAskCancel}>Abbrechen</button>
            <button type="button" className="btn primary" onClick={onAfterRun}>Nach dem Auftrag installieren</button>
          </div>
        </div>
      ) : (
        <div className="upd-actions">
          {laeuft
            ? (u.phase === 'downloading' || u.phase === 'waiting') && <button type="button" className="btn" onClick={onCancel}>Abbrechen</button>
            : <><button type="button" className="btn" onClick={onLater} title="Steht weiter unter Einstellungen, System">Später</button><button type="button" className="btn primary" onClick={onInstall}>{u.phase === 'error' ? 'Erneut versuchen' : 'Jetzt installieren'}</button></>}
        </div>
      )}
    </div>
  )
}

/** Inhalt der Karte (ohne Store - testbar mit renderToStaticMarkup). ask = Frage "Nach dem Auftrag aktualisieren?" zeigen. */
export function UpdateCardBody({ u, ask, onInstall, onAfterRun, onAskCancel, onCancel, onClose }: {
  u: UpdateStatus; ask: boolean
  onInstall: () => void; onAfterRun: () => void; onAskCancel: () => void; onCancel: () => void; onClose: () => void
}): React.JSX.Element | null {
  const a = u.available
  if (!a) return null
  const cur = u.current
  const busyPhase = u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'waiting' || u.phase === 'installing'
  return (
    <div className="upd-card-body">
      <div className="upd-head">
        <span className="upd-title">Update {ausgabeText(a)}</span>
        {a.date && <span className="muted small">{fmtDate(a.date)}</span>}
      </div>
      <div className="muted small" title={`Installiert ${cur.commit || cur.sha.slice(0, 7) || '?'}, neu ${a.sha.slice(0, 7)}`}>
        Jetzt {cur.build > 0 ? ausgabeText(cur) : 'ein eigener Build'}, Download {fmtBytes(a.size).replace(' ', '\u00a0')}
      </div>
      {a.news && a.news.length > 0 ? (
        // Welle 28: Stichpunkte aus den Neuigkeiten (neueste oben, je Update gruppiert) statt der Commit-Betreffs
        <div className="upd-changes upd-news">
          <div className="upd-sub">Neu in diesem Update</div>
          {a.news.map((n) => (
            <div key={n.id} className="upd-news-group" data-news={n.id}>
              {a.news!.length > 1 && <div className="upd-news-title">{n.titel} <span className="muted small">{fmtNewsDate(n.datum)}</span></div>}
              {a.news!.length === 1 && <div className="upd-news-title">{n.titel}</div>}
              <ul>{n.punkte.map((p, i) => <li key={i} title={p}>{p}</li>)}</ul>
            </div>
          ))}
          {a.newsOlderOmitted && <div className="muted small">… und ältere Neuerungen (nicht aufgeführt).</div>}
        </div>
      ) : (
        <div className="upd-changes">
          <div className="upd-sub">Änderungen</div>
          {a.changes.length === 0 ? <div className="muted small">Keine Änderungsliste im Release.</div> : (
            <ul>{a.changes.map((c, i) => <li key={i} title={c}>{c}</li>)}</ul>
          )}
          {a.olderOmitted && a.changes.length > 0 && <div className="muted small">… und ältere Änderungen (nicht aufgeführt).</div>}
        </div>
      )}
      <UpdateFortschritt u={u} total={a.size} />
      {!u.canInstall && (
        <div className="hint upd-hint">
          {u.installHint}
          {a.releaseUrl && <> <a href={a.releaseUrl} target="_blank" rel="noreferrer">Release-Seite öffnen</a></>}
        </div>
      )}
      {ask && !busyPhase && (
        <div className="upd-ask">
          <div>Ein Auftrag läuft gerade. Nach dem Auftrag aktualisieren?</div>
          <p className="hint">Forge lädt das Update jetzt, wartet bis der Auftrag fertig ist, tauscht dann die Datei aus und startet neu.</p>
          <div className="upd-actions">
            <button type="button" className="btn" onClick={onAskCancel}>Abbrechen</button>
            <button type="button" className="btn primary" onClick={onAfterRun}>Nach dem Auftrag aktualisieren</button>
          </div>
        </div>
      )}
      {!ask && (
        <div className="upd-actions">
          {(u.phase === 'downloading' || u.phase === 'waiting') && <button type="button" className="btn" onClick={onCancel} title="Download bzw. Warten abbrechen – nichts wird ersetzt">Abbrechen</button>}
          {!busyPhase && <button type="button" className="btn" onClick={onClose}>Später</button>}
          {!busyPhase && u.canInstall && (
            <button type="button" className="btn primary" onClick={onInstall} title="Lädt das Update, prüft, ob es vollständig und echt ist, tauscht die Datei aus und startet Forge neu">
              {u.phase === 'error' ? 'Erneut versuchen' : 'Jetzt aktualisieren'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export default function UpdateButton(): React.JSX.Element | null {
  const u = useStore((s) => s.update)
  const open = useStore((s) => s.updateCardOpen)
  const [ask, setAsk] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const pill = updatePill(u)
  const close = (): void => { openUpdateCard(false); setAsk(false) }

  if (!u || !pill.kind) return null
  if (pill.kind === 'token') {
    return (
      <button type="button" className="tb-update warn" title={pill.title} onClick={() => openSettings(true, 'updates')}><Icon name="warn" /> {pill.label}</button>
    )
  }
  const install = async (whenIdle: boolean): Promise<void> => {
    const r = await (pill.kind === 'umzug' ? installFest(whenIdle) : installUpdate(whenIdle))
    setAsk(r === 'busy')
  }
  return (
    <div className="tb-menu">
      <button ref={btn} type="button" className={`tb-update${u.phase !== 'idle' && u.phase !== 'error' ? ' working' : ''}`} title={pill.title} aria-expanded={open} onClick={() => openUpdateCard(!open)}>
        <Icon name="save" /> {pill.label}
      </button>
      {open && (
        <Popover anchor={btn} placement="top-start" className="upd-card" role="dialog" label={pill.kind === 'umzug' ? 'Forge fest installieren' : 'Forge-Update'} onClose={close} watch={u.phase}>
          {pill.kind === 'umzug' ? <UmzugKarte u={u} ask={ask} onInstall={() => void install(false)} onAfterRun={() => void install(true)} onAskCancel={() => setAsk(false)} onCancel={() => void cancelUpdate()} onLater={() => { close(); void installFestSpaeter() }} /> : <UpdateCardBody
            u={u}
            ask={ask}
            onInstall={() => void install(false)}
            onAfterRun={() => void install(true)}
            onAskCancel={() => setAsk(false)}
            onCancel={() => void cancelUpdate()}
            onClose={close}
          />}
        </Popover>
      )}
    </div>
  )
}
