// Welle 18 C Punkt 12: Einstellungen → Daten → Datensicherung. Export als .zip (Chats, Wissen, Einstellungen ohne Token, Vorlagen,
// Freigaben), Import mit Vorschau (Zusammenfuehren oder Ersetzen, danach Neustart) und automatische woechentliche Sicherung.
// Gelesen und geschrieben wird nur im Hauptprozess (data-backup.ts); hier gibt es nur Zaehlungen, keine Inhalte.
import { Button } from './ui/Button'
import { fragen } from './ui/Frage'
import { Opt } from './einstellungen/Zeilen'
import React, { useEffect, useState } from 'react'
import type { BackupFileInfo, BackupImportMode, BackupListing, BackupPreview } from '../../../core/types'
import { ausgabeText } from '../../../core/ausgabe'
import { toast, errText } from '../state/store'
import { getApi } from '../state/api'

const OS_NAME: Record<string, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }

export function fmtSize(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 ** 2) return `${Math.round(b / 1024)} KB`
  return `${(b / 1024 ** 2).toFixed(1).replace('.', ',')} MB`
}
const fmtDate = (ts: number): string => new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const KIND: Record<BackupFileInfo['kind'], string> = { auto: 'automatisch', 'vor-import': 'vor einem Import' }

/** Zeilen der Vorschau (nur Zaehlungen). Exportiert fuer Tests. */
export function previewLines(p: BackupPreview): string[] {
  const c = p.counts
  const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`
  return [
    `${n(c.sessions, 'Chat', 'Chats')}${p.sameSessions ? ` (${p.sameSessions} davon gibt es hier schon)` : ''}`,
    `${n(c.memory, 'Eintrag im Gedächtnis', 'Einträge im Gedächtnis')}, ${n(c.learnedFiles, 'gelernte Datei', 'gelernte Dateien')}${c.globalRules ? ', globale Regeln (FORGE.md)' : ''}`,
    `${n(c.skills, 'Skill', 'Skills')}, ${n(c.projects, 'Projekt', 'Projekte')} in der Liste`,
    `${n(c.templates, 'Vorlage', 'Vorlagen')}, ${n(c.commandRules + c.hookApprovals, 'Freigabe', 'Freigaben')}`,
    c.settings ? 'Einstellungen (ohne Token und Schlüssel)' : 'keine Einstellungen'
  ]
}

function ImportPreview({ p, onClose }: { p: BackupPreview; onClose: () => void }): React.JSX.Element {
  const [mode, setMode] = useState<BackupImportMode>('merge')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const m = p.manifest
  const run = async (): Promise<void> => {
    const api = getApi().backup
    if (!api) return
    if (mode === 'replace' && !(await fragen({ titel: 'Wirklich ersetzen?', text: `Chats, Gedächtnis, Vorlagen${p.counts.settings ? ', Freigaben und Einstellungen' : ' und Freigaben'} werden auf den Stand vom ${fmtDate(m.createdAt)} gesetzt. Was es nur hier gibt, verschwindet. Vorher sichert Forge den jetzigen Stand. Danach startet Forge neu.`, ja: 'Ersetzen', weg: true, vorsicht: true }))) return
    setBusy(true)
    setErr(null)
    try {
      const r = await api.import({ file: p.file, mode })
      toast(`${r.message}${r.safetyBackup ? ' Der bisherige Stand liegt in „datensicherung“.' : ''} Forge startet neu …`, 'success')
      setTimeout(() => { void getApi().dataDir.relaunch().catch(() => undefined) }, 1800)
    } catch (e) {
      setErr(errText(e))
      setBusy(false)
    }
  }
  return (
    <div className="backup-preview" role="group" aria-label="Vorschau der Sicherung">
      <div className="backup-preview-head"><b>{p.name}</b> <span className="muted small">({fmtSize(p.size)})</span></div>
      <div className="muted small">Erstellt am {fmtDate(m.createdAt)} auf „{m.host || '?'}“ ({OS_NAME[m.platform] ?? m.platform}) mit Forge {m.app?.version ?? '?'}{m.app?.build ? ` ${ausgabeText(m.app)}` : ''}{m.auto ? ' · automatisch' : ''}</div>
      <ul className="backup-counts">{previewLines(p).map((l) => <li key={l}>{l}</li>)}</ul>
      {p.warnings.map((w) => <div key={w} className="small backup-warn">{w}</div>)}
      <div className="field">
        <label className="check-row"><input type="radio" name="backup-mode" checked={mode === 'merge'} disabled={busy} onChange={() => setMode('merge')} /> <span>Zusammenführen (empfohlen)</span></label>
        <p className="hint">Fehlendes kommt dazu, bei Gemerktem gewinnt der neuere Stand. Vorhandene Chats und deine Einstellungen bleiben.</p>
        <label className="check-row"><input type="radio" name="backup-mode" checked={mode === 'replace'} disabled={busy} onChange={() => setMode('replace')} /> <span>Ersetzen</span></label>
        <p className="hint">Alles wird genau auf den Stand der Sicherung gesetzt, auch die Einstellungen. Was es nur hier gibt, verschwindet. Zugänge, Kopplung und Datenordner bleiben. Vorher sichert Forge den jetzigen Stand.</p>
      </div>
      {err && <div className="err small">{err}</div>}
      <div className="probe-row">
        <button type="button" className="btn primary" disabled={busy} title="Sicherung jetzt einspielen; danach startet Forge neu" onClick={() => void run()}>{busy ? 'Holt zurück …' : 'Zurückholen und neu starten'}</button>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Abbrechen</button>
      </div>
      <p className="hint">Danach startet Forge neu. Während ein Auftrag läuft, geht es nicht.</p>
    </div>
  )
}

export default function BackupPane(): React.JSX.Element {
  const api = getApi().backup
  const [listing, setListing] = useState<BackupListing | null>(null)
  const [preview, setPreview] = useState<BackupPreview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = (): void => { api?.list().then(setListing).catch(() => setListing(null)) }
  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (!api) return <Opt name="Sicherung" hilfe="Diese Version kennt die Sicherung noch nicht." />

  const act = async (id: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(id)
    try { await fn() } catch (e) { toast(errText(e), 'error') } finally { setBusy(null); load() }
  }
  const doExport = (): Promise<void> => act('export', async () => {
    const r = await api.export()
    if (r) toast(`${r.message} Datei: ${r.file} (${fmtSize(r.size)})`, 'success')
  })
  const doPick = (): Promise<void> => act('pick', async () => {
    const p = await api.pick()
    if (p) setPreview(p)
  })
  const restore = (f: BackupFileInfo): Promise<void> => act(f.file, async () => { setPreview(await api.preview({ file: f.file })) })
  const now = (): Promise<void> => act('now', async () => {
    const r = await api.now()
    toast(`${r.message} (${fmtSize(r.size)})`, 'success')
  })

  return (
    <>
      <Opt feld name="In eine Datei" hilfe="Chats, Gedächtnis, Vorlagen, Freigaben und Einstellungen, zum Beispiel für einen neuen PC." mehr="Nicht dabei sind Zugänge und Schlüssel, das Verzeichnis der Ordner zum Nachschlagen (wird neu eingelesen) und deine Projektordner selbst. Beim Zurückholen siehst du erst eine Vorschau, geändert wird erst danach. Nur Forge liest die Datei, nie das Modell.">
        <Button disabled={!!busy} onClick={() => void doPick()}>Zurückholen …</Button>
        <Button disabled={!!busy} onClick={() => void doExport()}>{busy === 'export' ? 'Sichert …' : 'Sichern …'}</Button>
      </Opt>
      {preview && <ImportPreview key={preview.file} p={preview} onClose={() => setPreview(null)} />}

      <Opt name="Vorhandene Stände" hilfe={listing?.auto && listing.nextAutoAt ? `Nächste Sicherung ${listing.nextAutoAt <= Date.now() ? 'in Kürze' : `ab ${fmtDate(listing.nextAutoAt)}`}.` : 'Auf diesem PC, auch die vor jedem Zurückholen.'} unten={
        <>
          {(listing?.files.length ?? 0) === 0 && <div className="dim">Noch keiner.</div>}
          {listing?.files.map((f) => (
            <div key={f.file} className="liste-zeile">
              <span className="nm" title={f.name}>{fmtDate(f.createdAt)}</span><span className="dim">{KIND[f.kind]}, {fmtSize(f.size)}</span>
              <Button small disabled={!!busy} title="Zeigt erst eine Vorschau" onClick={() => void restore(f)}>Zurückholen …</Button>
            </div>
          ))}
          <div className="acts">
            <Button small disabled={!!busy} onClick={() => void now()}>{busy === 'now' ? 'Sichert …' : 'Jetzt sichern'}</Button>
            <Button small disabled={!!busy} onClick={() => void act('folder', () => api.openFolder())}>Ordner öffnen</Button>
          </div>
        </>} />
    </>
  )
}
