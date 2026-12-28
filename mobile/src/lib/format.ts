export function basename(p: string): string {
  const s = p.replace(/[\\/]+$/, '')
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  return i >= 0 ? s.slice(i + 1) : s
}
/** Welle 18c: gleicher Projektordner? Windows-Pfade ohne Gross/Klein, Linux exakt, Schluss-Trenner egal (wie die Seitenleiste am PC). */
export function samePath(a: string, b: string): boolean {
  const k = (p: string): string => { const s = p.replace(/[\\/]+$/, ''); return /^[A-Za-z]:|\\/.test(s) ? s.toLowerCase() : s }
  return k(a) === k(b)
}
export function ago(t: number, now = Date.now()): string {
  const d = Math.max(0, now - t)
  if (d < 60_000) return 'gerade eben'
  if (d < 3600_000) return `vor ${Math.floor(d / 60_000)} Min.`
  if (d < 86400_000) return `vor ${Math.floor(d / 3600_000)} Std.`
  const days = Math.floor(d / 86400_000)
  return days === 1 ? 'gestern' : `vor ${days} Tagen`
}
/** Wie ago, ausgeschrieben („vor 12 Minuten“). */
export function agoLang(t: number, now = Date.now()): string {
  const m = Math.floor(Math.max(0, now - t) / 60_000)
  return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} ${m === 1 ? 'Minute' : 'Minuten'}` : m < 1440 ? `vor ${Math.floor(m / 60)} ${m < 120 ? 'Stunde' : 'Stunden'}` : ago(t, now)
}
export function fmtK(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} Mio.`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace('.', ',')}k`
  return String(n)
}
/** Arbeitsmodi von Forge. label = volle Bezeichnung, short = Kurzform fuer schmale Umschalter. */
export const MODES = [
  { id: 'auto', label: 'Automatisch', short: 'Auto', desc: 'Forge arbeitet selbstständig und fragt nur bei riskanten Schritten nach.', icon: 'bolt' },
  { id: 'manual', label: 'Manuell', short: 'Manuell', desc: 'Jeder ändernde Schritt braucht deine Erlaubnis.', icon: 'hand' },
  { id: 'accept_edits', label: 'Änderungen annehmen', short: 'Annehmen', desc: 'Dateiänderungen ohne Rückfrage, Befehle nur mit Erlaubnis.', icon: 'edit' },
  { id: 'plan', label: 'Nur planen', short: 'Planen', desc: 'Nur lesen und einen Plan vorschlagen – nichts wird geändert.', icon: 'map' }
] as const
