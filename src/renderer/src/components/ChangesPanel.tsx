// Welle 7 (Agent CORE-C): Panel "Änderungen" (Dateien eines Laufs + Rückgängig), Diff-Anzeige fuer die Berechtigungskarte.
//
// Der zentrale Store (state/store.ts) speichert weder die Diff-Vorschau aus 'permission_request' noch die
// 'file_changed'-Events. Darum hat dieses Modul ein eigenes kleines Abo auf window.forge.runs.onEvent und einen eigenen
// Mini-Zustand (useSyncExternalStore, gleiche Bauart wie store.ts). Das Abo startet beim ersten Gebrauch (ChatView ist
// ab App-Start sichtbar, also vor dem ersten Lauf).
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { visibleControls, encodeRaw } from '../lib/exact'
import { CopyRawButton } from './ExactText'
import type { EditPreview, RunChanges, RunEvent, RunFileDiff, RunFileCompare, DiffHunk } from '../../../preload/api'
import { computeHunks, diffLines, hunkLabel } from '../../../core/diff/hunks'
import { ABLAGE_MAX_BYTES, ABLAGE_MAX_DATEIEN, ABLAGE_MAX_DATEI_BYTES, ABLAGE_MAX_MS } from '../../../core/types'
import { getApi } from '../state/api'
import { openPanel, toast, errText } from '../state/store'
import { Chevron, Icon } from './ui/Icon'

/** Eine geaenderte Datei (RunChange aus core/types; die Preload-API exportiert nur RunChanges). */
export type RunChange = RunChanges['changes'][number]

// ---------------------------------------------------------------------------
// Reine Hilfsfunktionen (ohne DOM, in test/fork.test.ts geprueft)
// ---------------------------------------------------------------------------

// Welle 14 Teil 2: Diff und Aenderungsbloecke kommen aus dem Kern (gleiche Rechnung wie Agent und Hauptprozess - Block-Nummern
// stimmen ueberall ueberein). Re-Export fuer bestehende Aufrufer/Tests.
export type { DiffLine, DiffHunk } from '../../../core/diff/hunks'
export { diffLines } from '../../../core/diff/hunks'

/** Kurztext fuer eine Aenderungsliste: "1 Datei geändert", "3 Dateien (1 neu)". */
export function changeSummary(changes: RunChange[]): string {
  if (changes.length === 0) return 'Keine Dateien geändert'
  const created = changes.filter((c) => c.kind === 'created').length
  if (changes.length === 1) return created ? '1 Datei neu angelegt' : '1 Datei geändert'
  return created ? `${changes.length} Dateien geändert (${created} neu)` : `${changes.length} Dateien geändert`
}

// ---------------------------------------------------------------------------
// Eigener Mini-Zustand: Diff-Vorschauen und Aenderungen je Lauf
// ---------------------------------------------------------------------------

interface W7State {
  previews: Record<string, EditPreview> // `${runId}:${callId}` -> Vorschau aus permission_request
  live: Record<string, RunChange[]> // runId -> waehrend des Laufs gemeldete Aenderungen (file_changed)
  fetched: Record<string, RunChanges> // runId -> Stand aus changes.get (nach Laufende / beim Oeffnen)
  selectedRunId: string | null // im Panel gezeigter Lauf (null = letzter Lauf der Unterhaltung)
  undone: Record<string, RunChange[]> // runId -> in dieser Sitzung von Forge rueckgaengig gemachte Dateien
  restored: Record<string, RunChange[]> // QoL: runId -> einzeln zurueckgesetzte Dateien (Anzeige "zurückgesetzt")
  /** Welle 74: was der Reiter zeigen soll (Datei aufklappen, Rueckfrage "Alles zurücksetzen" gleich stellen); nr = jedes Mal neu. */
  wish: { path?: string; confirm?: boolean; nr: number }
}

let w7: W7State = { previews: {}, live: {}, fetched: {}, selectedRunId: null, undone: {}, restored: {}, wish: { nr: 0 } }
const w7Listeners = new Set<() => void>()
let subscribed = false

function setW7(patch: Partial<W7State> | ((s: W7State) => Partial<W7State>)): void {
  w7 = { ...w7, ...(typeof patch === 'function' ? patch(w7) : patch) }
  w7Listeners.forEach((l) => l())
}

function onRunEvent(e: RunEvent): void {
  if (e.type === 'permission_request' && e.preview) {
    const preview = e.preview
    setW7((s) => ({ previews: { ...s.previews, [`${e.runId}:${e.call.id}`]: preview } }))
  } else if (e.type === 'file_changed') {
    setW7((s) => {
      const cur = s.live[e.runId] ?? []
      const prev = cur.find((c) => c.path === e.path)
      // "created" bleibt "created", auch wenn die neue Datei danach noch einmal geaendert wird. backedUp ist erst nach
      // changes.get bekannt (Sicherungen koennen in den Einstellungen aus sein) - bis dahin vorsichtig false.
      const next = prev ? cur.map((c) => (c.path === e.path ? { ...c, kind: c.kind === 'created' ? 'created' as const : e.kind } : c)) : [...cur, { path: e.path, kind: e.kind, backedUp: false }]
      return { live: { ...s.live, [e.runId]: next } }
    })
  } else if (e.type === 'done' || (e.type === 'error' && e.fatal)) {
    void fetchChanges(e.runId)
  }
}

/** Nur fuer Tests/Browser-Pruefung mit Mock-API: ein Lauf-Ereignis direkt einspeisen. */
export function handleRunEventForTests(e: RunEvent): void { onRunEvent(e) }

function ensureSubscribed(): void {
  if (subscribed) return
  try {
    getApi().runs.onEvent(onRunEvent)
    subscribed = true
  } catch {
    /* ohne API (Tests ohne Fenster): kein Abo */
  }
}

function useW7<T>(selector: (s: W7State) => T): T {
  return useSyncExternalStore(
    (l) => { ensureSubscribed(); w7Listeners.add(l); return () => { w7Listeners.delete(l) } },
    () => selector(w7),
    () => selector(w7)
  )
}

const inflight = new Set<string>()
const again = new Set<string>() // waehrend eines laufenden Abrufs erneut angefordert -> danach noch einmal holen
/**
 * Aenderungen eines Laufs vom Hauptprozess holen (Sicherungen unter <Daten>/backups/<runId>). Kommt waehrend eines laufenden
 * Abrufs ein weiterer (z. B. 'done' waehrend der 2-s-Abfrage), wird nach dem Ende noch einmal geladen, damit der Endstand
 * (canUndo) nie verloren geht.
 */
export async function fetchChanges(runId: string): Promise<RunChanges | null> {
  if (inflight.has(runId)) { again.add(runId); return null }
  inflight.add(runId)
  try {
    const r = await getApi().changes.get(runId)
    setW7((s) => ({ fetched: { ...s.fetched, [runId]: r } }))
    return r
  } catch {
    return null // Kanal fehlt oder Lauf unbekannt: Anzeige bleibt bei den Live-Daten
  } finally {
    inflight.delete(runId)
    if (again.delete(runId)) void fetchChanges(runId)
  }
}

/** Panel "Änderungen" fuer einen Lauf oeffnen (ohne runId: letzter Lauf der offenen Unterhaltung). */
export function openChanges(runId?: string, path?: string, confirm?: boolean): void {
  setW7((s) => ({ selectedRunId: runId ?? null, wish: { ...(path ? { path } : {}), ...(confirm ? { confirm } : {}), nr: s.wish.nr + 1 } }))
  if (runId) void fetchChanges(runId)
  openPanel('aenderungen')
}

/**
 * Welle 41 (Rechtsklick „Änderungen anzeigen“): letzter bekannter Lauf, der diese Datei geaendert hat (file_changed bzw. changes.get),
 * oder null. Vergleich ohne Zeilenangabe, "/" und "\\" gleich, ohne Gross/Klein (Windows).
 */
export function runChangingFile(path: string): string | null {
  const key = (p: string): string => p.replace(/:\d+(?:-\d+)?$/, '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  const want = key(path)
  let found: string | null = null
  const check = (runId: string, list: RunChange[] | undefined): void => { if (list?.some((c) => key(c.path) === want)) found = runId }
  for (const [runId, list] of Object.entries(w7.live)) check(runId, list)
  for (const [runId, r] of Object.entries(w7.fetched)) check(runId, r.changes)
  return found
}

/** Welle 74: gewaehlter Auftrag und Wunsch fuer den Reiter "Änderungen"; einzeln zurueckgesetzte Dateien eines Laufs. */
export function useChangesWish(): W7State['wish'] & { runId: string | null } {
  const wish = useW7((s) => s.wish)
  const runId = useW7((s) => s.selectedRunId)
  return { ...wish, runId }
}
export function useRestored(runId: string): RunChange[] { return useW7((s) => s.restored[runId]) ?? NO_CHANGES }

/** Diff-Vorschau zu einer offenen Berechtigungsfrage (oder undefined, wenn der Core keine geschickt hat). */
export function usePermissionPreview(runId: string, callId: string): EditPreview | undefined {
  return useW7((s) => s.previews[`${runId}:${callId}`])
}

const NO_CHANGES: RunChange[] = []

/** Wurde der Lauf rueckgaengig gemacht? Der Hauptprozess meldet das ausdruecklich (RunChanges.undone), keine Heuristik. */
export function isUndone(info: RunChanges | undefined): boolean {
  return info?.undone === true
}

/** Lauf rueckgaengig machen; danach zeigt die Liste die zurueckgesetzten Dateien. Wirft mit deutscher Meldung. */
export async function undoRun(runId: string, before: RunChange[]): Promise<RunChanges> {
  const r = await getApi().changes.undo(runId)
  setW7((s) => ({ fetched: { ...s.fetched, [runId]: r }, undone: { ...s.undone, [runId]: r.changes.length ? r.changes : before } }))
  return r
}

/**
 * QoL: nur diese Datei auf den Stand vor dem Lauf zuruecksetzen (neu angelegte: loeschen). force = auch bei Konflikt
 * (Datei nach dem Lauf noch einmal geaendert). Wirft mit deutscher Meldung.
 */
export async function restoreRunFile(runId: string, change: RunChange, force = false): Promise<RunChanges> {
  const f = getApi().changes.restoreFile
  if (!f) throw new Error('Diese Version von Forge kann einzelne Dateien noch nicht zurücksetzen.')
  const r = await f({ runId, path: change.path, force })
  setW7((s) => ({
    fetched: { ...s.fetched, [runId]: r },
    live: { ...s.live, [runId]: (s.live[runId] ?? []).filter((c) => c.path !== change.path) },
    restored: { ...s.restored, [runId]: [...(s.restored[runId] ?? []).filter((c) => c.path !== change.path), change] }
  }))
  return r
}

/** QoL: Rueckfrage vor dem Zuruecksetzen einer einzelnen Datei (neu angelegt = loeschen, Konflikt = Warnung). */
export function restoreConfirmText(c: Pick<RunChange, 'path' | 'kind' | 'conflict'>): string {
  const what = c.kind === 'created'
    ? `${c.path} wurde von diesem Auftrag neu angelegt und wird gelöscht.`
    : `${c.path} wird auf den Stand vor dem Auftrag zurückgesetzt.`
  const warn = c.conflict ? ' Achtung: Die Datei wurde nach dem Auftrag noch einmal geändert (anderer Auftrag oder von Hand) – diese spätere Arbeit geht dabei verloren.' : ''
  return `${what}${warn} Das lässt sich nicht umkehren.`
}

/** Welle 12d: Commit-Vorschlag annehmen (nur Dateien des Laufs, nur lokal - Forge pusht nie). Wirft mit deutscher Meldung. */
export async function gitCommitRun(runId: string, message: string): Promise<RunChanges> {
  const r = await getApi().changes.gitCommit({ runId, message })
  setW7((s) => ({ fetched: { ...s.fetched, [runId]: r } }))
  return r
}

/** Welle 12d: ueber git auf den Stand vor dem Lauf zuruecksetzen (Arbeitsbaum; Staging bleibt). Wirft mit deutscher Meldung. */
export async function gitUndoRun(runId: string): Promise<RunChanges> {
  const r = await getApi().changes.gitUndo(runId)
  setW7((s) => ({ fetched: { ...s.fetched, [runId]: r } }))
  return r
}

/** Welle 46c: Sandkasten uebernehmen bzw. verwerfen. Wirft mit deutscher Meldung. */
export async function sandboxActionRun(runId: string, action: 'apply' | 'discard'): Promise<RunChanges> {
  const c = getApi().changes
  const f = action === 'apply' ? c.sandboxApply : c.sandboxDiscard
  if (!f) throw new Error('Diese Version von Forge kennt das Arbeiten in einer Kopie noch nicht.')
  const r = await f(runId)
  setW7((s) => ({ fetched: { ...s.fetched, [runId]: r } }))
  return r
}

/** Aenderungen eines Laufs: bevorzugt der Stand aus dem Hauptprozess, sonst die Live-Meldungen. */
export function useRunChanges(runId: string | null | undefined): { changes: RunChange[]; info: RunChanges | undefined; undone: boolean } {
  const fetched = useW7((s) => (runId ? s.fetched[runId] : undefined))
  const live = useW7((s) => (runId ? s.live[runId] : undefined))
  const undone = useW7((s) => (runId ? s.undone[runId] : undefined))
  useEffect(() => {
    if (runId && !fetched) void fetchChanges(runId)
  }, [runId, fetched])
  if (undone && fetched && !fetched.canUndo) return { changes: undone, info: fetched, undone: true }
  const changes = fetched?.changes.length ? fetched.changes : live ?? fetched?.changes ?? NO_CHANGES
  return { changes, info: fetched, undone: false }
}

// ---------------------------------------------------------------------------
// Anzeige: Diff, Knopf in der Fertig-Karte, Zeile unter der letzten Nachricht
// ---------------------------------------------------------------------------

/** Diff alt/neu als rote/gruene Zeilen (Monospace, begrenzte Hoehe, aufklappbar). */
export function EditDiff({ preview }: { preview: EditPreview }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const lines = useMemo(() => diffLines(preview.oldText, preview.newText, Math.max(1, preview.startLine)), [preview])
  const added = lines.filter((l) => l.kind === '+').length
  const removed = lines.filter((l) => l.kind === '-').length
  const where = !preview.exists ? 'neue Datei' : preview.endLine >= preview.startLine ? `Zeilen ${preview.startLine}–${preview.endLine}` : `ab Zeile ${preview.startLine}`
  const long = lines.length > 14
  return (
    <div className="w7-diff" data-raw={encodeRaw(preview.newText)}>
      <div className="w7-diff-head">
        <span className="mono w7-diff-path" title={preview.path} data-file-path={preview.path}>{preview.path}</span>
        <span className="muted small">{where}</span>
        <span className="w7-diff-count"><span className="w7-add">+{added}</span> <span className="w7-del">−{removed}</span></span>
        <CopyRawButton title="Neuen Text genau so kopieren (ohne Zeilennummern und +/−)" />
        {long && (
          <button type="button" className="w7-link" onClick={() => setOpen((o) => !o)} title={open ? 'Diff wieder kleiner anzeigen' : 'Ganzen Diff ohne Höhenbegrenzung anzeigen'}>
            {open ? 'Einklappen' : 'Alles zeigen'}
          </button>
        )}
      </div>
      <div className={`w7-diff-body mono ${open ? 'open' : ''}`} role="table" aria-label={`Änderungen an ${preview.path}: rot = wird entfernt, grün = wird eingefügt`}>
        {lines.length === 0 && <div className="w7-diff-empty muted">(keine Zeilen – leere Datei)</div>}
        {lines.map((l, i) => (
          <div key={i} className={`w7-dl ${l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : ''}`} role="row">
            <span className="w7-dn">{l.kind === '-' ? l.oldNo : l.newNo}</span>
            <span className="w7-dk">{l.kind === ' ' ? '' : l.kind === '-' ? '−' : '+'}</span>
            <span className="w7-dt">{visibleControls(l.text) || ' '}</span>
          </div>
        ))}
      </div>
      {preview.truncated && <div className="muted small">Vorschau gekürzt – das Werkzeug bekommt den vollständigen Inhalt.</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Welle 14 Teil 2: Aenderungsbloecke einzeln annehmen/ablehnen (Berechtigungskarte und Aenderungspanel)
// ---------------------------------------------------------------------------

/** IDs der abgewaehlten Bloecke. */
export function rejectedHunks(hunks: DiffHunk[], selected: ReadonlySet<number>): number[] {
  return hunks.filter((h) => !selected.has(h.id)).map((h) => h.id)
}

/** Liste der Aenderungsbloecke mit Haken je Block (Haken = annehmen bzw. behalten). */
export function HunkList({ hunks, selected, onToggle, label, disabled }: { hunks: DiffHunk[]; selected: ReadonlySet<number>; onToggle: (id: number) => void; label: string; disabled?: boolean }): React.JSX.Element {
  return (
    <div className="w14-hunks" role="list" aria-label={label}>
      {hunks.map((h) => {
        const on = selected.has(h.id)
        return (
          <div key={h.id} className={`w14-hunk ${on ? '' : 'off'}`} role="listitem">
            <label className="w14-hunk-head" title={on ? 'Haken entfernen: diesen Block nicht übernehmen' : 'Haken setzen: diesen Block übernehmen'}>
              <input type="checkbox" checked={on} disabled={disabled} onChange={() => onToggle(h.id)} aria-label={`Block ${h.id + 1} übernehmen`} />
              <b>Block {h.id + 1}</b>
              <span className="muted small">{hunkLabel(h)}</span>
              {!on && <span className="w7-tag warn">wird verworfen</span>}
            </label>
            <div className="w7-diff-body mono" role="table" aria-label={`Block ${h.id + 1}: rot = alt, grün = neu`}>
              {h.lines.map((l, i) => (
                <div key={i} className={`w7-dl ${l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : ''}`} role="row">
                  <span className="w7-dn">{l.kind === '-' ? l.oldNo : l.newNo}</span>
                  <span className="w7-dk">{l.kind === ' ' ? '' : l.kind === '-' ? '−' : '+'}</span>
                  <span className="w7-dt">{visibleControls(l.text) || ' '}</span>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Auswahl-Zustand fuer eine Blockliste (anfangs alle angehakt; neue Bloecke = alle wieder an). */
export function useHunkSelection(hunks: DiffHunk[] | undefined): { selected: Set<number>; toggle: (id: number) => void; all: () => void; none: () => void } {
  const key = (hunks ?? []).map((h) => `${h.id}:${h.oldStart}:${h.newStart}:${h.added}:${h.removed}`).join('|')
  const [selected, setSelected] = useState<Set<number>>(() => new Set((hunks ?? []).map((h) => h.id)))
  useEffect(() => setSelected(new Set((hunks ?? []).map((h) => h.id))), [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return {
    selected,
    toggle: (id) => setSelected((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n }),
    all: () => setSelected(new Set((hunks ?? []).map((h) => h.id))),
    none: () => setSelected(new Set())
  }
}

/** Aenderungspanel: Bloecke einer Datei (Sicherung vor dem Lauf -> jetzt) einzeln behalten oder verwerfen. */
export function FileHunks({ runId, path }: { runId: string; path: string }): React.JSX.Element {
  const api = getApi().changes
  const [diff, setDiff] = useState<RunFileDiff | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sel = useHunkSelection(diff?.hunks)
  const load = async (): Promise<void> => {
    if (!api.fileDiff) { setError('Diese Version von Forge kennt die Blockansicht noch nicht.'); return }
    try {
      setDiff(await api.fileDiff({ runId, path }))
      setError('')
    } catch (e) {
      setError(errText(e))
    }
  }
  useEffect(() => { void load() }, [runId, path]) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = diff ? rejectedHunks(diff.hunks, sel.selected) : []
  const revert = async (): Promise<void> => {
    if (!diff || !drop.length || !api.revertHunks) return
    setBusy(true)
    try {
      const next = await api.revertHunks({ runId, path, hunks: drop, hash: diff.hash })
      setDiff(next)
      toast(`${drop.length === 1 ? '1 Block' : `${drop.length} Blöcke`} in ${path} verworfen (Stand vor dem Auftrag).`, 'success')
      void fetchChanges(runId)
    } catch (e) {
      toast(`Verwerfen fehlgeschlagen: ${errText(e)}`, 'error')
      void load()
    } finally {
      setBusy(false)
    }
  }
  if (error) return <div className="muted small w14-file-hunks">{error}</div>
  if (!diff) return <div className="muted small w14-file-hunks"><span className="spinner" /> Lade Blöcke …</div>
  if (diff.unavailable) return <div className="muted small w14-file-hunks">{diff.unavailable}</div>
  if (diff.hunks.length === 0) return <div className="muted small w14-file-hunks">Kein Unterschied mehr zum Stand vor dem Auftrag.</div>
  return (
    <div className="w14-file-hunks">
      <HunkList hunks={diff.hunks} selected={sel.selected} onToggle={sel.toggle} disabled={busy} label={`Änderungsblöcke in ${path}`} />
      <div className="w14-hunk-actions">
        <button type="button" className="btn danger small-btn" disabled={busy || drop.length === 0} onClick={() => void revert()}
          title={drop.length ? 'Die Blöcke ohne Haken auf den Stand vor dem Auftrag zurücksetzen – die anderen bleiben, wie sie sind' : 'Erst bei den Blöcken, die du nicht behalten willst, den Haken entfernen'}>
          {busy ? 'Verwirft …' : `Abgewählte verwerfen${drop.length ? ` (${drop.length})` : ''}`}
        </button>
        <span className="muted small">Haken = behalten. Ohne Haken = zurück auf den Stand vor dem Auftrag.</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// QoL: aufklappbare Liste der geaenderten Dateien unter der Fertig-Karte (Diff je Datei, einzeln zuruecksetzen)
// ---------------------------------------------------------------------------

/** Read-only-Diff einer Datei: Bloecke mit 3 Zeilen Umgebung (Sicherung vor dem Lauf -> jetzt). */
export function CompareView({ cmp }: { cmp: RunFileCompare }): React.JSX.Element {
  const hunks = useMemo(() => computeHunks(cmp.before, cmp.after), [cmp])
  const added = hunks.reduce((n, h) => n + h.added, 0)
  const removed = hunks.reduce((n, h) => n + h.removed, 0)
  return (
    <div className="w7-diff" data-raw={encodeRaw(cmp.after)}>
      <div className="w7-diff-head">
        <span className="mono w7-diff-path" title={cmp.path}>{cmp.path}</span>
        <span className="muted small">{cmp.kind === 'created' ? (cmp.exists ? 'neu angelegt' : 'neu angelegt, inzwischen gelöscht') : cmp.exists ? 'vor dem Auftrag → jetzt' : 'inzwischen gelöscht'}</span>
        <span className="w7-diff-count"><span className="w7-add">+{added}</span> <span className="w7-del">−{removed}</span></span>
        <CopyRawButton title="Jetzigen Inhalt der Datei genau so kopieren (ohne Zeilennummern und +/−)" />
      </div>
      {hunks.length === 0 && <div className="w7-diff-empty muted small">Kein Unterschied mehr zum Stand vor dem Auftrag.</div>}
      {hunks.map((h) => (
        <div key={h.id} className="w7-diff-body mono" role="table" aria-label={`Block ${h.id + 1} (${hunkLabel(h)}): rot = vor dem Auftrag, grün = jetzt`}>
          {h.lines.map((l, i) => (
            <div key={i} className={`w7-dl ${l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : ''}`} role="row">
              <span className="w7-dn">{l.kind === '-' ? l.oldNo : l.newNo}</span>
              <span className="w7-dk">{l.kind === ' ' ? '' : l.kind === '-' ? '−' : '+'}</span>
              <span className="w7-dt">{visibleControls(l.text) || ' '}</span>
            </div>
          ))}
        </div>
      ))}
      {cmp.truncated && <div className="muted small">Datei sehr groß – nur der Anfang wird verglichen.</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

type GitInfo = NonNullable<RunChanges['git']>

/** Welle 91: Satz im Fenster „Änderungen“, wenn es für einen Auftrag keinen Stand vor dem Auftrag gibt (Ordner ohne eigenes git). */
export function ohneStandText(grund: NonNullable<RunChanges['ohneStand']>, neuAb?: number): string {
  const mb = Math.round(ABLAGE_MAX_BYTES / (1024 * 1024))
  const warum = grund === 'git-fehlt' ? 'Auf diesem PC fehlt das Programm git (der Doktor zeigt, wie du es einrichtest).'
    : grund === 'ort' ? 'Dieser Ordner ist ein ganzes Laufwerk, dein Benutzerordner oder der Datenordner von Forge.'
    : grund === 'zu-viele' ? `In diesem Ordner liegen mehr als ${ABLAGE_MAX_DATEIEN.toLocaleString('de-DE')} Dateien.`
    : grund === 'zu-gross' ? `Die Dateien in diesem Ordner sind zusammen größer als ${mb} MB.`
    : grund === 'zu-langsam' ? `Den Stand dieses Ordners zu merken hat länger als ${Math.round(ABLAGE_MAX_MS / 1000)} Sekunden gedauert.`
    : 'Den Stand dieses Ordners konnte Forge nicht merken.'
  // Der Grund stammt von einem früheren Auftrag (Forge geht einen zu großen Ordner nicht vor jedem Auftrag neu durch)
  const frueher = neuAb ? ` Das hat Forge bei einem früheren Auftrag in diesem Ordner festgestellt und prüft es ab ${new Date(neuAb).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr neu.` : ''
  return `${warum}${frueher} Deshalb hat Forge sich vor diesem Auftrag keinen Stand des ganzen Ordners gemerkt: Was ein Befehl hier gelöscht oder überschrieben hat, kann Forge nicht zurückholen. Dateien, die Forge selbst geändert hat, lassen sich wie immer zurücksetzen.`
}

/** Welle 91: was ein Stand nicht enthält, als ein Satz (Ordner, zu große Dateien, Verknüpfungen, nicht lesbare Dateien). '' = nichts ausgelassen. */
export function ausgelassenText(git: Pick<GitInfo, 'ausgelassen' | 'ausgelassenMehr'>): string {
  const a = git.ausgelassen ?? []
  if (!a.length) return ''
  const von = (art: string): string[] => a.filter((x) => x.art === art).map((x) => x.pfad)
  const teil = (titel: string, pfade: string[]): string => (pfade.length ? `${titel}: ${pfade.join(', ')}` : '')
  const teile = [
    teil('Ordner', von('ordner')),
    teil(`Dateien über ${Math.round(ABLAGE_MAX_DATEI_BYTES / (1024 * 1024))} MB`, von('gross')),
    teil('Verknüpfungen', von('link')),
    teil('nicht lesbar', von('gesperrt'))
  ].filter(Boolean)
  return `Nicht im gemerkten Stand, Forge kann sie nicht zurückholen: ${teile.join(' · ')}${git.ausgelassenMehr ? ` · und ${git.ausgelassenMehr} weitere` : ''}.`
}
const shortId = (id: string | null | undefined): string => (id ? id.slice(0, 7) : '')

/** Welle 12d: Abschnitt "git-Checkpoint" im Panel: Commit-Vorschlag annehmen oder ueber git zuruecksetzen. */
export function GitSection({ runId, git, active }: { runId: string; git: GitInfo; active: boolean }): React.JSX.Element {
  const [msg, setMsg] = useState(git.suggestion ?? '')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => setMsg(git.suggestion ?? ''), [runId, git.suggestion])
  const conflicts = git.files.filter((f) => f.conflict)
  const undoable = git.files.filter((f) => !f.conflict)
  const where = git.branch || 'ohne Zweig'
  const eigen = !!git.ablage // Welle 91: Ordner ohne eigenes git - Forge hält den Stand in seinem Datenordner, es gibt nichts zu committen
  const commit = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await gitCommitRun(runId, msg)
      toast(`Commit erstellt: ${shortId(r.git?.committed)}, nur auf diesem PC.`, 'success')
    } catch (e) {
      toast(`Commit fehlgeschlagen: ${errText(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }
  const undo = async (): Promise<void> => {
    setBusy(true)
    try {
      const r = await gitUndoRun(runId)
      const skipped = r.git?.files.filter((f) => f.conflict).length ?? 0
      toast(`${eigen ? 'Zurückgesetzt' : 'Über git zurückgesetzt'}${skipped ? `, ${skipped} Datei(en) mit Konflikt unverändert gelassen` : ''}.`, 'success')
    } catch (e) {
      toast(`${eigen ? 'Zurücksetzen' : 'git-Zurücksetzen'} fehlgeschlagen: ${errText(e)}`, 'error')
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  return (
    <div className="w12-git" aria-label={eigen ? 'Stand des Ordners vor diesem Auftrag' : 'Änderungen dieses Auftrags festhalten'}>
      <div className="w12-git-head">
        {eigen ? <b>Stand vor dem Auftrag</b> : <b>Änderungen festhalten (Commit)</b>}
        {!eigen && <span className="muted small"> · Stand vor dem Auftrag: {where}{git.head ? ` (${shortId(git.head)})` : ' (noch kein Commit)'}</span>}
      </div>
      {!git.after && (active
        ? <div className="muted small">Der Auftrag läuft noch. Danach siehst du hier, was sich geändert hat.</div>
        : <div className="muted small">{eigen ? 'Der Stand nach dem Auftrag fehlt (das Merken war zu langsam oder ist fehlgeschlagen). Was Forge selbst geändert hat, nimmt „Alles zurücksetzen“ zurück.' : 'Der Stand nach dem Auftrag fehlt (git war zu langsam oder nicht erreichbar). Nimm oben „Alles zurücksetzen“.'}</div>)}
      {git.after && (
        <div className="small">
          {eigen
            ? (git.files.length === 0 ? 'Im Ordner hat sich nichts geändert.' : `${git.files.length === 1 ? '1 Datei' : `${git.files.length} Dateien`} im Ordner geändert`)
            : (git.files.length === 0 ? 'Laut git hat sich im Projekt nichts geändert.' : `Laut git ${git.files.length === 1 ? '1 Datei' : `${git.files.length} Dateien`} geändert`)}
          {git.files.length > 0 && <span className="muted"> (auch Änderungen durch Befehle oder von Hand während des Auftrags)</span>}
        </div>
      )}
      {git.after && git.files.length > 0 && (
        <ul className="w12-git-files mono small">
          {git.files.slice(0, 30).map((f) => (
            <li key={f.path}><Icon name={f.kind === 'created' ? 'plus' : f.kind === 'deleted' ? 'minus' : 'pen'} size={14} /> {f.path}{f.conflict ? ' · Konflikt' : ''}</li>
          ))}
          {git.files.length > 30 && <li className="muted">… und {git.files.length - 30} weitere</li>}
        </ul>
      )}
      {git.committed && <div className="small">Festgehalten als Commit <span className="mono">{shortId(git.committed)}</span>, nur auf diesem PC. Hochgeladen wird nie.</div>}
      {eigen && ausgelassenText(git) && <div className="muted small">{ausgelassenText(git)}</div>}
      {git.nurVorher && <div className="muted small">Der Auftrag hat mehr Dateien angelegt, als Forge sich merkt. Die neu angelegten stehen deshalb nicht in dieser Liste und bleiben beim Zurücksetzen liegen; Gelöschtes und Überschriebenes holt Forge zurück.</div>}
      {git.undone && <div className="small">{eigen ? 'Auf' : 'Über git auf'} den Stand vor dem Auftrag zurückgesetzt{conflicts.length ? '; Dateien mit Konflikt blieben unverändert' : ''}.</div>}
      {git.after && !git.committed && !git.undone && git.files.length > 0 && (
        <>
          {git.suggestion !== undefined && (
            <div className="w12-git-commit">
              <label className="small muted" htmlFor={`git-msg-${runId}`}>Vorschlag für die Beschreibung</label>
              <textarea id={`git-msg-${runId}`} className="mono" rows={5} value={msg} onChange={(e) => setMsg(e.target.value)} spellCheck={false}
                title="Die erste Zeile ist der Betreff. Festgehalten werden nur die Dateien dieses Auftrags, andere vorgemerkte Dateien bleiben, wie sie sind." />
              <button type="button" className="btn primary" disabled={busy || active || !msg.trim()} onClick={() => void commit()}
                title="Hält diesen Stand mit der Beschreibung in git fest, nur die Dateien dieses Auftrags. Bleibt auf diesem PC.">
                {busy ? 'Committet …' : 'Commit erstellen'}
              </button>
            </div>
          )}
          {!confirm ? (
            <button type="button" className="btn" disabled={busy || active || undoable.length === 0} onClick={() => setConfirm(true)}
              title={undoable.length ? (eigen ? 'Dateien auf den Stand vor dem Auftrag zurücksetzen (auch was Befehle gelöscht oder überschrieben haben)' : 'Dateien über git auf den Stand vor dem Auftrag zurücksetzen (auch Änderungen durch Befehle)') : 'Alle Dateien wurden seit dem Auftrag noch einmal geändert – nichts zum Zurücksetzen'}>
              {eigen ? 'Auf den Stand vor dem Auftrag zurücksetzen …' : 'Über git zurücksetzen …'}
            </button>
          ) : (
            <div className="w7-confirm" role="alertdialog" aria-label={eigen ? 'Zurücksetzen bestätigen' : 'Zurücksetzen über git bestätigen'}>
              <div>
                {undoable.length === 1 ? 'Die Datei' : `Alle ${undoable.length} Dateien`} {eigen ? '' : 'über git '}auf den Stand vor dem Auftrag zurücksetzen?
                {undoable.some((f) => f.kind === 'created') && ' Neu angelegte Dateien werden gelöscht.'}
                {conflicts.length > 0 && ` ${conflicts.length} Datei(en) mit Konflikt bleiben unverändert.`}
              </div>
              <div className="w7-confirm-actions">
                <button type="button" className="btn danger" disabled={busy} onClick={() => void undo()} title={eigen ? 'Jetzt zurücksetzen' : 'Jetzt zurücksetzen (deine Commits und Vormerkungen bleiben unberührt)'}>{busy ? 'Setzt zurück …' : 'Ja, zurücksetzen'}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(false)} title="Nichts ändern">Abbrechen</button>
              </div>
            </div>
          )}
        </>
      )}
      <div className="muted small w7-help">
        {eigen
          ? 'Dieser Ordner hat kein eigenes git. Forge merkt sich deshalb vor jedem Auftrag den Stand in seinem eigenen Datenordner – in deinem Ordner wird dafür nichts angelegt. Was du nach dem Auftrag selbst geändert hast, bleibt beim Zurücksetzen unberührt.'
          : 'In einem git-Projekt merkt sich Forge vor jedem Auftrag den Stand. Deine eigenen Commits und Vormerkungen bleiben unberührt. Festgehalten wird erst auf Knopfdruck, hochgeladen nie.'}
      </div>
    </div>
  )
}

type SandboxView = NonNullable<RunChanges['sandbox']>

/** Welle 46c: eine Datei des Sandkastens - Klick klappt den Diff (Ausgangsstand -> Sandkasten) auf. */
function SandboxFileRow({ runId, path, kind, conflict }: { runId: string; path: string; kind: 'created' | 'modified' | 'deleted'; conflict: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [cmp, setCmp] = useState<RunFileCompare | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open || cmp) return
    const f = getApi().changes.sandboxFile
    if (!f) { setError('Diese Version von Forge kennt die Vergleichsansicht noch nicht.'); return }
    f({ runId, path }).then((r) => { setCmp(r); setError('') }, (e) => setError(errText(e)))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <li className="qol-runfile">
      <button type="button" className="file-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        title={open ? 'Diff wieder zuklappen' : 'Diff dieser Datei aufklappen: dein Stand vorher → Kopie'}>
        <Chevron open={open} />
        <Icon name={kind === 'created' ? 'plus' : kind === 'deleted' ? 'minus' : 'pen'} className="file-kind" />
        <span className="mono file-path">{path}</span>
        <span className={`w7-tag ${kind === 'deleted' ? 'modified' : kind}`}>{kind === 'created' ? 'neu' : kind === 'deleted' ? 'gelöscht' : 'geändert'}</span>
        {conflict && <span className="w7-tag warn" title="Beim Übernehmen überschnitt sich diese Datei mit deinen eigenen Änderungen. Sie enthält jetzt Konfliktmarker (<<<<<<< dein Stand / >>>>>>> Kopie) oder blieb unverändert (Binärdatei, gelöscht gegen geändert).">Konflikt</span>}
      </button>
      {open && (
        <div className="qol-runfile-body">
          {error && <div className="muted small">{error}</div>}
          {!error && !cmp && <div className="muted small"><span className="spinner" /> Lade Vergleich …</div>}
          {cmp && <CompareView cmp={cmp} />}
        </div>
      )}
    </li>
  )
}

/** Welle 86: Alter einer offenen Kopie in Worten - Forge raeumt Kopien mit Aenderungen nie von selbst weg, darum steht es da. */
export function kopieAlter(createdAt: number, now = Date.now()): string {
  const tage = Math.floor(Math.max(0, now - createdAt) / 86_400_000)
  return tage === 0 ? 'heute angelegt' : tage === 1 ? 'gestern angelegt' : `vor ${tage} Tagen angelegt`
}

/** Welle 46c: Abschnitt "Sandkasten" im Panel: Gesamt-Diff des isolierten Laufs mit "Übernehmen" und "Verwerfen". */
export function SandboxSection({ runId, box, active }: { runId: string; box: SandboxView; active: boolean }): React.JSX.Element {
  const [busy, setBusy] = useState<'' | 'apply' | 'discard'>('')
  const [confirm, setConfirm] = useState(false)
  const conflicts = new Set(box.conflicts ?? [])
  const act = async (action: 'apply' | 'discard'): Promise<void> => {
    setBusy(action)
    try {
      const r = await sandboxActionRun(runId, action)
      const n = r.sandbox?.conflicts?.length ?? 0
      if (action === 'discard') toast('Kopie verworfen. Dein Projekt ist unverändert.', 'success')
      else if (n) toast(`Übernommen, aber ${n === 1 ? '1 Datei hat' : `${n} Dateien haben`} Konflikte – bitte im Panel „Änderungen“ ansehen.`, 'error')
      else toast('Übernommen. Die Änderungen stehen jetzt in deinem Projekt.', 'success')
    } catch (e) {
      toast(`${action === 'apply' ? 'Übernehmen' : 'Verwerfen'} fehlgeschlagen: ${errText(e)}`, 'error')
    } finally {
      setBusy('')
      setConfirm(false)
    }
  }
  const open = box.state === 'open'
  return (
    <div className="w12-git w46-sandbox" aria-label="Kopie dieses Auftrags">
      <div className="w12-git-head">
        <b>Kopie</b>
        {open && !active && <span className="muted small"> · Forge hat in einer Kopie gearbeitet. Dein Projekt ist noch unverändert.</span>}
      </div>
      {(box.state === 'running' || active) && <div className="muted small"><span className="spinner" /> Forge arbeitet in einer Kopie. Dein Projekt bleibt unberührt.</div>}
      {box.state !== 'running' && !active && (
        <div className="small">
          {box.files.length === 0 ? 'In der Kopie hat sich nichts geändert.' : `In der Kopie ${box.files.length === 1 ? '1 Datei' : `${box.files.length} Dateien`} geändert`}
          {open && ` · ${kopieAlter(box.createdAt)}`}
          {box.state === 'applied' && <b> · übernommen</b>}
          {box.state === 'discarded' && <b> · verworfen</b>}
        </div>
      )}
      {box.files.length > 0 && (
        <ul className="qol-runfiles-list" aria-label="Dateien in der Kopie">
          {box.files.slice(0, 200).map((f) => <SandboxFileRow key={f.path} runId={runId} path={f.path} kind={f.kind} conflict={conflicts.has(f.path)} />)}
          {box.files.length > 200 && <li className="muted small">… und {box.files.length - 200} weitere</li>}
        </ul>
      )}
      {box.state === 'applied' && conflicts.size > 0 && (
        <div className="small">{conflicts.size === 1 ? '1 Datei' : `${conflicts.size} Dateien`} mit Konflikt: Sie enthalten Konfliktmarker (&lt;&lt;&lt;&lt;&lt;&lt;&lt; dein Stand … &gt;&gt;&gt;&gt;&gt;&gt;&gt; Kopie) oder blieben unverändert. Bitte von Hand auflösen.</div>
      )}
      {open && !active && (
        <div className="w7-confirm-actions">
          <button type="button" className="btn primary" disabled={!!busy || box.files.length === 0} onClick={() => void act('apply')}
            title="Alle Änderungen in dein Projekt übernehmen. Was du in git vorgemerkt hast, bleibt so. Hast du dieselben Stellen inzwischen selbst geändert, setzt Forge Konfliktmarker und nennt die Dateien. Danach wird die Kopie entfernt.">
            {busy === 'apply' ? 'Übernimmt …' : 'Übernehmen'}
          </button>
          {!confirm ? (
            <button type="button" className="btn danger" disabled={!!busy} onClick={() => setConfirm(true)}
              title="Die Kopie löschen, ohne etwas zu übernehmen. Dein Projekt bleibt, wie es ist. Fragt vorher nach.">
              Verwerfen …
            </button>
          ) : (
            <span role="alertdialog" aria-label="Verwerfen bestätigen">
              <span className="small">Alle Änderungen in der Kopie löschen? </span>
              <button type="button" className="btn danger" disabled={!!busy} onClick={() => void act('discard')} title="Kopie jetzt löschen (nicht umkehrbar)">{busy === 'discard' ? 'Verwirft …' : 'Ja, verwerfen'}</button>
              <button type="button" className="btn" disabled={!!busy} onClick={() => setConfirm(false)} title="Nichts tun, die Kopie bleibt">Abbrechen</button>
            </span>
          )}
        </div>
      )}
      <div className="muted small w7-help">
        Offene Kopien bleiben, bis du entscheidest. Nach 14 Tagen räumt Forge sie weg.
      </div>
    </div>
  )
}
