// Welle 15: reine Anzeige-Helfer fuer das App-Update (Knopf oben rechts, Karte im Status-Bildschirm) - ohne React, testbar.
// Vorlage: src/renderer/src/components/UpdateButton.tsx / UpdateSettings.tsx am PC.
import type { AppUpdateStatus } from './updater'
import { ausgabeText } from '../../../src/core/ausgabe'
import { ZUGANG_NUR_WENN_PRIVAT } from '../../../src/core/update-pause'

/** So viele Tage vor Ablauf des Tokens erinnert die App daran. */
export const TOKEN_WARN_DAYS = 7

/** Groesse in MB/KB (deutsch). */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 KB'
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} MB`
  return `${Math.max(1, Math.round(n / 1024)).toLocaleString('de-DE')} KB`
}

export function progressPct(p: AppUpdateStatus['progress']): number {
  if (!p || p.total <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((p.received / p.total) * 100)))
}

/** Was zeigt die Kopfzeile oben rechts? Update-Knopf (mit Zustand), Token-Warnung oder nichts. */
export function updatePill(u: AppUpdateStatus | null): { kind: 'update' | 'token' | null; label: string; title: string } {
  if (!u) return { kind: null, label: '', title: '' }
  if (u.available) {
    const label = u.phase === 'downloading' ? `Lädt ${progressPct(u.progress)} %`
      : u.phase === 'verifying' ? 'Prüft …'
      : u.phase === 'ready' ? (u.needsPermission ? 'Erlauben' : 'Installieren')
      : u.phase === 'installing' ? 'Installiert …'
      : 'Update'
    return { kind: 'update', label, title: `App-Update: ${ausgabeText(u.available)} ist verfügbar – tippen zeigt die Änderungen` }
  }
  if (u.token.invalid) return { kind: 'token', label: 'Update-Token', title: 'Der Update-Token ist abgelaufen oder ungültig – tippen öffnet die Einstellungen' }
  return { kind: null, label: '', title: '' }
}

/** Tage bis zum Ablauf (aufgerundet), null = unbekannt. */
export function tokenDaysLeft(expiresAt: string | undefined, now = Date.now()): number | null {
  if (!expiresAt) return null
  const t = Date.parse(expiresAt)
  return Number.isFinite(t) ? Math.ceil((t - now) / 86_400_000) : null
}

/** Zeile zum Token (nie der Wert selbst). */
export function tokenLine(u: AppUpdateStatus | null, now = Date.now()): { text: string; bad: boolean } {
  if (!u) return { text: 'Lade …', bad: false }
  const t = u.token
  if (!t.set) return { text: `Kein Token eingetragen. ${ZUGANG_NUR_WENN_PRIVAT}`, bad: false }
  if (u.ohneZugang) return { text: 'GitHub nimmt den gespeicherten Token nicht mehr an. Das macht nichts: Updates kommen auch ohne ihn, du kannst ihn entfernen.', bad: false }
  if (t.invalid) return { text: 'Token abgelaufen oder ungültig – neuen eintragen.', bad: true }
  const days = tokenDaysLeft(t.expiresAt, now)
  const exp = days === null ? '' : days <= 0 ? ' · abgelaufen – neuen eintragen' : ` · läuft ab am ${new Date(Date.parse(t.expiresAt!)).toLocaleDateString('de-DE')} (in ${days} ${days === 1 ? 'Tag' : 'Tagen'})`
  return { text: `Token gespeichert (im privaten Speicher der App)${exp}`, bad: days !== null && days <= 0 }
}

function when(ts: number, now = Date.now()): string {
  if (!ts) return 'noch nie'
  const d = new Date(ts)
  return new Date(now).toDateString() === d.toDateString()
    ? `heute ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Zeile zum letzten Pruefergebnis. */
export function resultLine(u: AppUpdateStatus | null, now = Date.now()): { text: string; bad: boolean } {
  if (!u) return { text: '', bad: false }
  if (u.phase === 'checking') return { text: 'Prüfe …', bad: false }
  const base = u.lastCheckAt ? `Zuletzt geprüft: ${when(u.lastCheckAt, now)}` : 'Noch nicht geprüft'
  return { text: u.message ? `${base} – ${u.message}` : base, bad: u.lastResult === 'fehler' }
}

/** Eigene Version als Text (Nummer aus build/ausgabe.json, Commit). */
export function versionLine(u: Pick<AppUpdateStatus, 'current'>): string {
  const c = u.current
  const sha = c.sha ? c.sha.slice(0, 7) : 'unbekannt'
  return `${c.build > 0 ? ausgabeText(c) : 'eigener Build (ohne Nummer)'} · Commit ${sha}`
}

/** Hauptknopf der Update-Karte: Beschriftung + ob er gezeigt wird. */
export function primaryAction(u: AppUpdateStatus): { label: string; show: boolean } {
  if (!u.available || !u.native) return { label: '', show: false }
  if (u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'installing' || u.phase === 'checking') return { label: '', show: false }
  if (u.phase === 'ready') return { label: u.needsPermission ? 'Erneut prüfen' : 'Installieren', show: !u.needsPermission }
  return { label: u.phase === 'error' ? 'Erneut versuchen' : 'Jetzt aktualisieren', show: true }
}
