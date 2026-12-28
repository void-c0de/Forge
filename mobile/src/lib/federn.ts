// Rechnung fuer die Bewegungen am Handy (rein, ohne Seite): die drei Federn der Pille und die Entscheidungen beim Wischen.
// Werte 1:1 aus der Vorlage (docs/design/quelle/handy/logik.js).

export interface Feder { p: number; v: number; z: number; k: number; d: number }
export const feder = (k: number, d: number, p = 0): Feder => ({ p, v: 0, z: p, k, d })
export function schritt(f: Feder, dt: number): void { f.v += ((f.z - f.p) * f.k - f.v * f.d) * dt; f.p += f.v * dt }

/** Ort (folgt dem Finger), Groesse (Abheben) und Dehnung (aus dem Tempo). */
export interface Pille { x: Feder; g: Feder; h: Feder }
export const pille = (): Pille => ({ x: feder(300, 28), g: feder(340, 13, 1), h: feder(260, 11) })
/** Ein Bild weiter; true = es bewegt sich noch. dtMs = Zeit seit dem letzten Bild. */
export function pilleWeiter(p: Pille, dtMs: number): boolean {
  const dt = Math.min(0.032, dtMs / 1000 || 0.016) / 4
  for (let i = 0; i < 4; i++) {
    schritt(p.x, dt)
    p.h.z = Math.max(-0.12, Math.min(0.38, Math.abs(p.x.v) / 2400))
    schritt(p.h, dt)
    schritt(p.g, dt)
  }
  const ruhig = Math.abs(p.x.v) + Math.abs(p.g.v) * 40 + Math.abs(p.h.v) * 40 < 1.2 && Math.abs(p.x.z - p.x.p) < 0.3 && Math.abs(p.g.z - p.g.p) < 0.003
  if (ruhig) p.x.p = p.x.z
  return !ruhig
}
export const mitte = (i: number, breite: number, n = 4): number => breite * (i + 0.5) / n
export const feldUnter = (x: number, breite: number, n = 4): number => Math.max(0, Math.min(n - 1, Math.floor((x / breite) * n)))

/** Erste Fingerbewegung: 'quer' = wischen, 'hoch' = scrollen (Finger loslassen), null = noch zu klein. */
export function richtung(dx: number, dy: number): 'quer' | 'hoch' | null {
  if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return 'hoch'
  if (Math.abs(dx) < 11 || Math.abs(dx) < Math.abs(dy) * 1.3) return null
  return 'quer'
}
/** Rastet die Seite ein? Nach Weg (38 %) oder Tempo (0,45 px je ms). */
export const rastet = (anteil: number, tempo: number): boolean => anteil > 0.38 || tempo > 0.45
/** Chatzeile nach rechts: 0 nichts, 1 anheften, 2 archivieren. */
export const zeilenStufe = (dx: number): 0 | 1 | 2 => (dx > 170 ? 2 : dx > 58 ? 1 : 0)
export const zeilenWeg = (dx: number): number => Math.max(0, dx > 230 ? 230 + (dx - 230) * 0.3 : dx)
/** Fenster von unten losgelassen: zu, gross ziehen oder zurueck. */
export function fensterZiel(dy: number, tempo: number): 'zu' | 'gross' | 'bleibt' {
  if (dy > 110 || (tempo > 0.6 && dy > 24)) return 'zu'
  return dy < -50 ? 'gross' : 'bleibt'
}
