// Fotos des Handys (android ForgeFotosPlugin.java): seitenweise Liste, kleine Vorschaubilder, das Original erst beim Senden. Ohne Android
// (Browser) gibt es nur die gewoehnliche Dateiauswahl; mit ?mock=1 gezeichnete Beispielbilder.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { isNative } from './native'

export interface Foto { id: string; url?: string }
export type Recht = 'alle' | 'einzelne' | 'nein'
interface FotosApi {
  recht(): Promise<{ recht: Recht }>
  fragen(): Promise<{ recht: Recht }>
  liste(o: { ab: number; anzahl: number }): Promise<{ fotos: { id: string }[]; mehr: boolean }>
  vorschau(o: { id: string; px: number }): Promise<{ daten: string }>
  original(o: { id: string }): Promise<{ uri: string; name: string; typ: string }>
}
let api: FotosApi | null = null
const F = (): FotosApi => (api ??= registerPlugin<FotosApi>('ForgeFotos'))
const mock = (): boolean => !isNative() && typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === '1'
export const kannFotos = (): boolean => isNative() || mock()

export async function fotoRecht(fragen: boolean): Promise<Recht> {
  if (mock()) return 'alle'
  try { const r = await F().recht(); return r.recht === 'nein' && fragen ? (await F().fragen()).recht : r.recht } catch { return 'nein' }
}
export const fotoMehr = async (): Promise<Recht> => (mock() ? 'alle' : (await F().fragen()).recht)
export async function fotoListe(ab: number, anzahl = 60): Promise<{ fotos: Foto[]; mehr: boolean }> {
  if (mock()) return ab ? { fotos: [], mehr: false } : { fotos: BEISPIEL.map((url, i) => ({ id: `beispiel-${i}`, url })), mehr: false }
  return F().liste({ ab, anzahl })
}
// Vorschaubilder: hoechstens 4 zugleich, die letzten 240 bleiben im Speicher
const klein = new Map<string, string>()
let offen = 0
const warten: (() => void)[] = []
export async function fotoVorschau(f: Foto): Promise<string> {
  if (f.url) return f.url
  const da = klein.get(f.id)
  if (da) return da
  if (offen >= 4) await new Promise<void>((r) => warten.push(r))
  offen++
  try {
    const { daten } = await F().vorschau({ id: f.id, px: 360 })
    const url = `data:image/jpeg;base64,${daten}`
    klein.set(f.id, url)
    if (klein.size > 240) klein.delete(klein.keys().next().value!)
    return url
  } finally { offen--; warten.shift()?.() }
}
export async function fotoDatei(f: Foto): Promise<File> {
  if (f.url) { const b = await (await fetch(f.url)).blob(); return new File([b], `${f.id}.png`, { type: b.type }) }
  const o = await F().original({ id: f.id })
  const b = await (await fetch(Capacitor.convertFileSrc(o.uri))).blob()
  return new File([b], o.name || 'foto.jpg', { type: o.typ || b.type || 'image/jpeg' })
}

// Gezeichnet, damit nichts Fremdes drin ist (nur fuer ?mock=1)
const T = ['8a6b4f,b7643c', '1f2430,7fa8e6', 'a9cbe0,6d8798', 'f2b880,5d3a5c', 'cfd6cf,3e6b48', 'e9e4da,4b2e20', '6f5a49,fbfaf6', 'dfe7ea,2f5fae', '20201e,76b98f', '7fa3b5,33667a', 'f4f0e6,c2461c', '2e2140,e5827a']
const BEISPIEL = T.map((t, i) => { const [a, b] = t.split(','); return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360" viewBox="0 0 120 120"><rect width="120" height="120" fill="#${a}"/><circle cx="${30 + (i * 17) % 60}" cy="${40 + (i * 11) % 40}" r="${16 + (i * 5) % 20}" fill="#${b}"/><rect y="${84 + (i % 3) * 8}" width="120" height="40" fill="#${b}" opacity=".55"/></svg>`)}` })
