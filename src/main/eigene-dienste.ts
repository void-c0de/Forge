// Dienste, die Forge selbst auf diesem PC benutzt: Modell-Server, Websuche, Fernzugriff. Eine Seite in der Vorschau darf den eigenen
// Entwicklungsserver ansprechen, diese aber nicht: ein <img src="http://127.0.0.1:8080/unload"> naehme Forge mitten im Auftrag das Modell weg,
// und die Websuche truege Text der Seite ins Internet. Offen bleibt /v1/ des Modell-Servers - so spricht eine selbst gebaute Seite mit dem Modell.
import { networkInterfaces } from 'node:os'
import { istDieserPc, vorschauAdresseOk, vorschauAnfrageOk } from '../core/vorschau-types'
import type { Settings } from '../core/types'
import { loadSettings } from './settings'

const adresse = (url: string): { host: string; port: string; pfad: string } | null => {
  try { const u = new URL(url); return { host: u.hostname, port: u.port || (/^(https|wss):$/.test(u.protocol) ? '443' : '80'), pfad: u.pathname } } catch { return null }
}
/** Meint dieser Name diesen PC? Auch 0.0.0.0 und seine Adressen im Heimnetz (so traegt mancher seinen Server ein). */
const hier = (host: string): boolean => istDieserPc(host) || host === '0.0.0.0' || Object.values(networkInterfaces()).some((l) => l?.some((n) => n.address === host.replace(/^\[|\]$/g, '')))

/** Welcher eigene Dienst steckt hinter dieser Adresse auf diesem PC? null = keiner. Verglichen wird der Anschluss: localhost, 127.0.0.1 und [::1] sind derselbe. */
export function eigenerDienst(url: string, s: Pick<Settings, 'model' | 'web' | 'remote'> = loadSettings()): 'modell' | 'suche' | 'fern' | null {
  const a = adresse(url)
  if (!a || !hier(a.host)) return null
  const ist = (basis: string | undefined): boolean => { const b = basis ? adresse(basis) : null; return !!b && b.port === a.port && hier(b.host) }
  return ist(s.model.baseUrl) ? 'modell' : ist(s.web?.searxngUrl) ? 'suche' : s.remote?.enabled && a.port === String(s.remote.port) ? 'fern' : null
}
/** Darf eine Seite des Projekts das ansprechen? */
export function dienstFuerSeite(url: string, s?: Pick<Settings, 'model' | 'web' | 'remote'>): boolean {
  const d = eigenerDienst(url, s)
  return !d || (d === 'modell' && /^\/v1\/(?!.*%(2f|5c|2e))/i.test(adresse(url)!.pfad))
}
/** Darf die Seite von sich aus dorthin wechseln (Verweis, Skript, Weiterleitung, neues Fenster)? haupt = die ganze Seite, sonst ein Rahmen darin. */
export const seiteDarf = (url: string, haupt: boolean, kennt: (token: string) => boolean): boolean =>
  (haupt ? vorschauAdresseOk(url, kennt) : vorschauAnfrageOk(url, kennt) || url === 'about:srcdoc') && dienstFuerSeite(url)
