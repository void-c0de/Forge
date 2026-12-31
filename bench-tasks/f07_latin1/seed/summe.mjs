// Liest daten/orte.txt (Kodierung Latin-1, wie von einem alten Windows-Programm geschrieben).
import { readFileSync } from 'node:fs'

export function orte() {
  return readFileSync(new URL('./daten/orte.txt', import.meta.url), 'latin1').trim().split('\n').map((z) => { const [name, einwohner] = z.split(';'); return { name, einwohner: Number(einwohner) } })
}
export const summe = () => orte().reduce((s, o) => s + o.einwohner, 0)
