// Verbindung zwischen Forge und dem Zeige-Skript in der Vorschau-Seite (lib/zeiger.ts). Die Seite ist fremd: jede Meldung wird hier
// geprueft und gekuerzt, unbekannte Felder fallen weg. Umgerechnet wird zwischen Seiten-Pixeln und Forge-Pixeln (Zoom von Forge).
import { quellePruefen, type Rechteck, type Stelle, type StelleInfo } from '../../../core/vorschau-types'
import type { Frage, Lage, Treffer } from './zeiger'

const zahl = (v: unknown, min = -1e6, max = 1e6): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 0)
const wort = (v: unknown, n: number): string | undefined => (typeof v === 'string' && v ? v.slice(0, n) : undefined)
const rechteck = (v: unknown): Rechteck => { const r = (v ?? {}) as Record<string, unknown>; return { x: zahl(r['x']), y: zahl(r['y']), w: zahl(r['w'], 0), h: zahl(r['h'], 0) } }
export function stellePruefen(v: unknown): Stelle | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return null
  const art = o['art'] === 'bereich' || o['art'] === 'text' ? o['art'] : 'element'
  const [sel, tag, t] = [wort(o['sel'], 1000), wort(o['tag'], 60), wort(o['t'], 120)]
  return { n: wort(o['n'], 200) ?? 'Stelle', art, doc: rechteck(o['doc']), ...(sel ? { sel } : {}), ...(o['rel'] ? { rel: rechteck(o['rel']) } : {}), ...(tag ? { tag } : {}), ...(t ? { t } : {}) }
}
export function infoPruefen(v: unknown): StelleInfo {
  const o = (v ?? {}) as Record<string, unknown>
  const st = o['stile'] && typeof o['stile'] === 'object' ? Object.fromEntries(Object.entries(o['stile'] as Record<string, unknown>).filter(([k, x]) => k.length < 60 && typeof x === 'string').slice(0, 40).map(([k, x]) => [k, (x as string).slice(0, 200)])) : undefined
  const quelle = quellePruefen(o['quelle'])
  const [text, html, klasse, id, rahmen] = [wort(o['text'], 1000), wort(o['html'], 4000), wort(o['klasse'], 200), wort(o['id'], 120), wort(o['rahmen'], 1000)]
  return { ...(text ? { text } : {}), ...(html ? { html } : {}), ...(klasse ? { klasse } : {}), ...(id ? { id } : {}), ...(st ? { stile: st } : {}), ...(rahmen ? { rahmen } : {}), ...(quelle ? { quelle } : {}) }
}

/** Stelle samt Lage in Forge-Pixeln, relativ zum Rahmen. */
export interface Fund { stelle: Stelle; r: Rechteck; tb?: number }

export class Bruecke {
  /** Forge-Pixel je Seiten-Pixel */
  f = 1
  bereit = false
  private nr = 0
  private offen = new Map<number, (v: Record<string, unknown>) => void>()
  onLage: (marken: Record<string, Lage>) => void = () => undefined
  onBereit: () => void = () => undefined
  onWeg: () => void = () => undefined
  constructor(private readonly schicke: (f: Frage) => void, private readonly breite: () => number) {}

  empfange(roh: unknown): void {
    const m = roh as Record<string, unknown> | null
    if (!m || typeof m !== 'object') return
    if (m['k'] === 'bereit' || m['k'] === 'lage') { const vw = zahl(m['vw'], 1); if (vw > 1) this.f = this.breite() / vw || 1 }
    if (m['k'] === 'bereit') { this.bereit = true; this.onBereit(); return }
    if (m['k'] === 'antwort') { const nr = zahl(m['nr']); const f = this.offen.get(nr); this.offen.delete(nr); f?.(m); return }
    if (m['k'] !== 'lage' || !m['marken'] || typeof m['marken'] !== 'object') return
    const out: Record<string, Lage> = {}
    for (const [id, v] of Object.entries(m['marken'] as Record<string, unknown>).slice(0, 300)) {
      const l = v as Record<string, unknown>
      const tb = zahl(l?.['tb'], 0) * this.f
      out[id] = { r: this.her(rechteck(l?.['r'])), da: l?.['da'] === true, ...(tb ? { tb } : {}) }
    }
    this.onLage(out)
  }
  /** Seite wird neu geladen: offene Fragen beantwortet niemand mehr. */
  weg(): void { if (this.bereit) this.onWeg(); this.bereit = false; for (const f of this.offen.values()) f({}); this.offen.clear() }
  private her = (r: Rechteck): Rechteck => ({ x: r.x * this.f, y: r.y * this.f, w: r.w * this.f, h: r.h * this.f })
  hin = (r: Rechteck): Rechteck => ({ x: r.x / this.f, y: r.y / this.f, w: r.w / this.f, h: r.h / this.f })

  private frage(mach: (nr: number) => Frage): Promise<Record<string, unknown>> {
    if (!this.bereit) return Promise.resolve({})
    const nr = ++this.nr
    return new Promise((ok) => {
      const uhr = setTimeout(() => { this.offen.delete(nr); ok({}) }, 1500)
      this.offen.set(nr, (v) => { clearTimeout(uhr); ok(v) })
      this.schicke(mach(nr))
    })
  }
  private fund(v: Record<string, unknown>): Fund | null {
    const t = v['treffer'] as (Treffer & Record<string, unknown>) | null | undefined
    const stelle = t ? stellePruefen(t) : null
    if (!t || !stelle) return null
    const tb = zahl(t.tb, 0) * this.f
    return { stelle, r: this.her(rechteck(t.r)), ...(tb ? { tb } : {}) }
  }
  treffer = async (x: number, y: number): Promise<Fund | null> => this.fund(await this.frage((nr) => ({ k: 'treffer', nr, x: x / this.f, y: y / this.f })))
  bereich = async (r: Rechteck): Promise<Fund | null> => this.fund(await this.frage((nr) => ({ k: 'bereich', nr, r: this.hin(r) })))
  auswahl = async (): Promise<Fund | null> => this.fund(await this.frage((nr) => ({ k: 'auswahl', nr })))
  info = async (stelle: Stelle): Promise<StelleInfo> => infoPruefen((await this.frage((nr) => ({ k: 'info', nr, stelle })))['info'])
  folge(liste: { id: string; stelle: Stelle }[]): void { if (this.bereit) this.schicke({ k: 'folge', liste }) }
  rolle(x: number, y: number, dx: number, dy: number): void { if (this.bereit) this.schicke({ k: 'rolle', x: x / this.f, y: y / this.f, dx: dx / this.f, dy: dy / this.f }) }
  zeige(stelle: Stelle): void { if (this.bereit) this.schicke({ k: 'zeige', stelle }) }
}
