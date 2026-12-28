// Koppeln per Antippen, App-Seite (Ablauf: src/core/remote-sicher.ts, PC: src/main/kopplung.ts): Schluessel aushandeln, die
// sechsstellige Zahl zeigen, auf "Erlauben" am PC warten, den Token entschluesseln. Uebernommen wird er erst, wenn der Benutzer am
// Handy bestaetigt, dass am PC dieselbe Zahl steht: ein nachgemachter PC "erlaubt" sofort, am echten PC steht dann aber nichts.
import { istPcId, istZufallswert, KOPPEL_FRIST_MS, type KoppelNein, type KoppelTeile, type PcWege } from '../../../src/core/remote-sicher'
import type { PairInfo, WsCtor } from './client'
import type { GefundenerPc } from './finden'
import { koppelAuspacken, koppelCode, koppelSchluessel } from './sicher'
import { gespraech, lerne } from './verbinden'

const NEIN: Record<KoppelNein, string> = {
  nein: 'Am PC wurde abgelehnt.', zeit: 'Zeit abgelaufen – am PC hat niemand geantwortet. Bitte noch einmal antippen.',
  besetzt: 'Am PC läuft gerade eine andere Kopplung oder eben lief eine. Bitte in ein paar Sekunden noch einmal antippen.',
  zuviel: 'Zu viele Versuche. Bitte eine Minute warten oder den QR-Code scannen, der geht immer.',
  aus: 'Der Fernzugriff ist am PC nicht bereit. Dort unter Einstellungen → System „Zugriff vom Handy“ einschalten.', fehler: 'Koppeln hat nicht geklappt. Bitte noch einmal antippen.'
}
export const UNGLEICH = 'Nicht gekoppelt, weil am PC nicht dieselbe Zahl stand. Dann wollte sich ein anderes Gerät als dein PC ausgeben. Sicher geht es mit dem QR-Code.'
/** Gefunden, aber keine Verbindung: fast immer die Firewall. */
export const FIREWALL = 'PC gefunden, aber er nimmt keine Verbindung an. Läuft Forge dort gerade, blockiert meist die Firewall. Am PC steht unter Einstellungen → System, Handy verbinden, Firewall, was zu tun ist.'
export class KoppelFehler extends Error {}

export interface KoppelOptionen { Ws: WsCtor; device: string; deviceId?: string; /** Zahl zeigen; Ergebnis = der Benutzer sagt "Stimmt" (true) oder "Stimmt nicht" (false). Nie von selbst true. */ onCode: (code: string) => Promise<boolean>; /** Am PC wurde erlaubt, es fehlt nur noch "Stimmt" am Handy. */ onErlaubt?: () => void; signal?: AbortSignal; fristMs?: number }

export async function koppeln(pc: GefundenerPc, o: KoppelOptionen): Promise<PairInfo> {
  const g = gespraech(pc, { Ws: o.Ws, fristMs: o.fristMs ?? KOPPEL_FRIST_MS + 5000 }, o.signal)
  let uhr: ReturnType<typeof setTimeout> | undefined // Verbinden hat eine kurze Frist, das Warten auf den Menschen am PC eine lange
  const lies = async (): Promise<Record<string, unknown>> => {
    const m = await g.lies()
    if (m.t === 'nein') throw new KoppelFehler(NEIN[m.grund as KoppelNein] ?? NEIN.fehler)
    return m
  }
  let offen = false
  try {
    const s = await koppelSchluessel()
    await g.vorEnde(Promise.race([g.offen, new Promise<never>((_r, n) => { uhr = setTimeout(() => n(new Error('zu langsam')), 8000) })]))
    clearTimeout(uhr)
    offen = true
    const device = o.device.slice(0, 60)
    const deviceId = o.deviceId ?? ''
    g.l.send(JSON.stringify({ t: 'koppeln', v: 1, c: s.c, device, deviceId }))
    const m = await lies()
    // Alter PC: antwortet mit "denied". Andere Kennung als in der Ansage: nicht der PC, der angetippt wurde.
    if (m.t !== 'koppeln' || !istPcId(m.pcId) || m.pcId !== pc.pcId || typeof m.k !== 'string' || !istZufallswert(m.n)) throw new KoppelFehler(NEIN.fehler)
    const teile: KoppelTeile = { pcId: m.pcId, kApp: s.k, nApp: s.n, kPc: m.k, nPc: m.n, device, deviceId }
    g.l.send(JSON.stringify({ t: 'koppeln2', k: s.k, n: s.n }))
    const stimmt = o.onCode(await koppelCode(teile))
    const nein = stimmt.then((ja) => { if (!ja) throw new KoppelFehler(UNGLEICH); return new Promise<never>(() => undefined) })
    nein.catch(() => undefined)
    const e = await Promise.race([lies(), nein])
    if (e.t !== 'gekoppelt' || typeof e.iv !== 'string' || typeof e.daten !== 'string') throw new KoppelFehler(NEIN.fehler)
    const d = await koppelAuspacken(s, teile, e.iv, e.daten)
    const token = d['token']
    if (typeof token !== 'string' || !token || d['pcId'] !== m.pcId) throw new KoppelFehler(NEIN.fehler)
    g.nimm() // der PC ist fertig und legt auf; gewartet wird nur noch auf den Menschen
    o.onErlaubt?.()
    const ende = new Promise<never>((_r, n) => {
      uhr = setTimeout(() => n(new KoppelFehler('Zeit abgelaufen. Bitte noch einmal antippen.')), o.fristMs ?? KOPPEL_FRIST_MS)
      if (o.signal?.aborted) n(new Error('abgebrochen'))
      o.signal?.addEventListener('abort', () => n(new Error('abgebrochen')), { once: true })
    })
    if (!(await Promise.race([stimmt, ende]))) throw new KoppelFehler(UNGLEICH)
    const p = lerne({ host: pc.host, port: pc.port, token, name: pc.name }, { host: pc.host, port: pc.port }, d as unknown as PcWege, { geprueft: m.pcId })
    return { ...p, zuletzt: undefined }
  } catch (e) {
    if (e instanceof KoppelFehler) throw e
    throw new KoppelFehler(o.signal?.aborted ? 'Abgebrochen.' : offen ? 'Die Verbindung zum PC ist abgerissen. Bitte noch einmal antippen.' : FIREWALL)
  } finally { clearTimeout(uhr); g.zu() }
}
