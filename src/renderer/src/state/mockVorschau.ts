// Nur Entwicklung (Vite im Browser): erfundene Wetterseite, Zeitleiste und Notizen fuer den Reiter „Vorschau“. In Forge selbst laeuft das
// ueber main/preview-wire.ts; hier spielt ein kleiner Ablauf den Auftrag nach, damit alle Zustaende zu sehen sind.
import { kurzAntwort, notizDatei, notizOp } from '../../../core/notizen'
import type { SeitenNotiz, VorschauApi, VorschauEreignis, VorschauPunkt, VorschauStand } from '../../../core/vorschau-types'
import type { RunEvent } from '../../../core/types'
import type { ForgeApi } from '../../../preload/api'

const STIL = `html,body{margin:0;height:100%}*{box-sizing:border-box}main{min-height:100%;background:#dcebf3;color:#12303f;font:16px/1.5 "Segoe UI",system-ui,sans-serif;padding:32px clamp(18px,5vw,52px);container-type:inline-size}nav{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center}nav b{font-size:18px;margin-right:auto}nav button{font:inherit;font-size:14px;border:0;background:none;color:#3d6377;padding:8px 0;cursor:pointer;border-bottom:2px solid transparent}nav button[aria-pressed=true]{color:#12303f;border-color:#12303f}h1{font-size:clamp(64px,17cqw,132px);line-height:1;font-weight:300;margin:36px 0 0;letter-spacing:-.04em}h2{font-size:clamp(20px,3.400cqw,28px);font-weight:600;margin:10px 0 2px}p{margin:0;color:#3d6377}.h{display:flex;align-items:flex-end;gap:5px;height:230px;margin-top:40px;overflow-x:auto;padding-bottom:6px}.h div{flex:1 0 24px;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:6px;height:100%;font-size:12px;color:#3d6377;white-space:nowrap}.h i{width:100%;background:var(--bar,#7fb2cc);border-radius:4px 4px 0 0}.h .x i{background:#e0823d}.h .x{color:#12303f;font-weight:600}`
const TEMP = [3, 3, 2, 2, 3, 3, 5, 6, 7, 8, 9, 11, 11, 12, 12, 12, 11, 11, 10, 8, 7, 6, 5]
const STUNDE = ['00', '01', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23']
function seite(alt: boolean, extra: string): string {
  const std = alt ? ['00', '01', '02', ...STUNDE.slice(2)] : STUNDE
  const balken = std.map((s, i) => { const t = alt && s === '02' ? null : TEMP[Math.max(0, i - (alt ? 2 : 0))]!; return `<div class="${!alt && s === '03' ? 'x' : ''}">${t === null ? '?' : `${t}°`}<i style="height:${(t ?? 0) * 11}px"></i>${s}</div>` }).join('')
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Wetter Neustadt</title><style>${STIL}</style><style>${extra}</style></head><body><main><nav><b>Wetter Neustadt</b><button type="button">28. März</button><button type="button" aria-pressed="true">29. März</button><button type="button">25. Oktober</button></nav><h1>${alt ? 9 : 12}°</h1><h2>Sonntag, 29. März: ${alt ? 24 : 23} Stunden</h2><p>${alt ? '2 Uhr ist leer, danach ist alles verschoben.' : 'Um 2 Uhr springt die Uhr auf 3 Uhr.'}</p><div class="h" aria-label="Stundenverlauf">${balken}</div></main></body></html>`
}

const SITZUNG = 'demo-zeitumstellung'
export function mockVorschau(api: () => ForgeApi): VorschauApi & { probe: (url: string) => string } {
  const hoerer = new Set<(e: VorschauEreignis) => void>()
  const melde = (e: VorschauEreignis): void => hoerer.forEach((h) => h(e))
  let nummer = 0
  let stil = ''
  const stand: VorschauStand = { ziel: { art: 'server', url: 'http://localhost:5173/', label: 'localhost:5173' }, zu: false, notizen: [], seiten: [],
    punkte: [{ id: 'vorher', t: 'Vorher', at: 1 }, { id: 'p1', t: 'zeit.test.ts angelegt', at: 2 }, { id: 'p2', t: 'zeit.ts geändert', at: 3 }, { id: 'p3', t: 'verlauf.ts geändert', at: 4 }] }
  const setze = (notizen: SeitenNotiz[]): SeitenNotiz[] => { stand.notizen = notizen; melde({ was: 'notizen', sessionId: SITZUNG, notizen }); return notizen }
  const punkt = (p: VorschauPunkt): void => { stand.punkte = [...stand.punkte, p]; melde({ was: 'verlauf', sessionId: SITZUNG, punkte: stand.punkte }) }
  let arbeitet = false
  const weiter = async (): Promise<void> => {
    const n = stand.notizen.find((x) => x.st === 'wartet')
    if (!n || arbeitet) return
    arbeitet = true
    const { runId } = await api().runs.start({ sessionId: SITZUNG, userInput: n.last ?? n.text, mode: 'auto', model: 'mock', attachments: [notizDatei(n)] })
    setze(stand.notizen.map((x) => (x.id === n.id ? { ...x, st: 'arbeitet', runId } : x)))
    const ab = api().runs.onEvent((e: RunEvent) => {
      if (e.type !== 'done' || e.runId !== runId) return
      ab()
      arbeitet = false
      if (n.sel) stil += `${n.sel}{font-size:1.9em;color:#1d5fbf}`
      punkt({ id: `n${n.id}-${n.re.length}`, t: `${n.n} geändert`, at: Date.now() })
      setze(stand.notizen.map((x) => (x.id === n.id ? { ...x, st: 'fertig', geaendert: true, re: [...x.re, { t: kurzAntwort(`${n.n} ist jetzt größer und blau.`) }] } : x)))
      melde({ was: 'laden', sessionId: SITZUNG, art: 'server' })
      void weiter()
    })
  }
  return {
    art: 'rahmen',
    probe: (url) => seite(url.includes('//alt.'), stil),
    async stand(id) { return id === SITZUNG ? structuredClone(stand) : { ziel: null, zu: false, notizen: [], punkte: [], seiten: [] } },
    async oeffne({ adresse }) { return /localhost|^\d+$/.test(adresse) ? { ziel: stand.ziel! } : { fehler: 'Hier erscheinen nur Seiten von diesem PC.', extern: `https://${adresse}` } },
    async zu() { /* nichts zu merken */ },
    async punkt({ id }) { return { url: `http://${['vorher', 'p1'].includes(id) ? 'alt.' : ''}localhost:5173/` } },
    async foto() { return null },
    async aufnahme() { return null },
    async zurueck() { return { name: '', dateien: ['src/zeit.ts'], konflikte: [], rueck: 'r1' } },
    async zurueckWeg() { return { dateien: ['src/zeit.ts'], konflikte: [] } },
    async notiz({ op }) { const r = notizOp(stand.notizen, nummer, op); nummer = r.nummer; setze(r.notizen); setTimeout(() => void weiter(), 50); return r.notizen },
    async antwort({ id }) { melde({ was: 'frageWeg', id }) },
    async ruhe() { /* im Browser haelt sich der Rahmen selbst an */ },
    async extern() { /* im Browser gibt es nichts zu oeffnen */ },
    onEreignis(cb) { hoerer.add(cb); return () => { hoerer.delete(cb) } }
  }
}
