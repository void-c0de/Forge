// Welle 96: Mikrofon des Fensters oeffnen und den Ton in Stuecken von 100 ms (16 kHz, ein Kanal) weiterreichen. Der Ton bleibt im
// Arbeitsspeicher: er wird weder aufgezeichnet (kein MediaRecorder) noch irgendwo abgelegt.
import { SPRACH_RATE, pegelVon } from '../../../core/sprache'

export interface Mikro { stop(): void }
/** samples: 16 kHz; pegel: 0..1 fuer die Anzeige */
export type TonHoerer = (samples: Float32Array, pegel: number) => void
/** beiEnde: das Mikrofon ist von selbst verstummt (abgezogen, vom System weggenommen) - nicht nach stop() */
export type MikroOeffner = (geraet: string, beiTon: TonHoerer, beiEnde?: () => void) => Promise<Mikro>

/** Ton auf die Rate des Erkenners bringen (nur noetig, wenn das System keine 16 kHz liefert): Mittelwert je Zielwert. */
export function aufRate(samples: Float32Array, von: number, nach: number = SPRACH_RATE): Float32Array {
  if (von === nach) return samples
  const aus = new Float32Array(Math.max(1, Math.round((samples.length * nach) / von)))
  const schritt = samples.length / aus.length
  for (let i = 0; i < aus.length; i++) {
    const a = Math.floor(i * schritt)
    const b = Math.max(a + 1, Math.min(samples.length, Math.floor((i + 1) * schritt)))
    let s = 0
    for (let k = a; k < b; k++) s += samples[k]!
    aus[i] = s / (b - a)
  }
  return aus
}

const SPEICHER = 'forge.mikrofon'
/** Gewaehltes Mikrofon ('' = Standard des Systems). Liegt im Fenster, nicht in settings.json: die Kennung gilt nur auf diesem System. */
export const gewaehltesMikro = (): string => { try { return localStorage.getItem(SPEICHER) ?? '' } catch { return '' } }
export const waehleMikro = (id: string): void => { try { if (id) localStorage.setItem(SPEICHER, id); else localStorage.removeItem(SPEICHER) } catch { /* nur Bequemlichkeit */ } }

export interface MikroGeraet { id: string; name: string }
/** Angeschlossene Mikrofone. Namen nennt das System erst, nachdem einmal aufgenommen wurde - bis dahin „Mikrofon 1“. */
export async function mikrofone(): Promise<MikroGeraet[]> {
  try {
    const alle = await navigator.mediaDevices.enumerateDevices()
    return alle.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d, i) => ({ id: d.deviceId, name: d.label || `Mikrofon ${i + 1}` }))
  } catch { return [] }
}

export const oeffneMikro: MikroOeffner = async (geraet, beiTon, beiEnde) => {
  const md = navigator.mediaDevices
  if (!md?.getUserMedia) throw Object.assign(new Error('kein Mikrofon-Zugang'), { name: 'NotFoundError' })
  // Pegel angleichen ja (leise Mikrofone), Rauschfilter und Echo-Unterdrueckung nein: sie verformen die Sprache, der Erkenner kommt mit Rauschen besser zurecht
  const wunsch = (id: string): MediaStreamConstraints => ({ video: false, audio: { ...(id ? { deviceId: { exact: id } } : {}), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } })
  let ctx: AudioContext | null = null
  let strom: MediaStream | null = null
  const zu = (): void => { strom?.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => undefined) }
  try {
    // Erst den Ton-Faden vorbereiten, dann das Mikrofon oeffnen: so geht vom ersten Wort nichts verloren
    try { ctx = new AudioContext({ sampleRate: SPRACH_RATE }) } catch { ctx = new AudioContext() }
    await ctx.audioWorklet.addModule(new URL('sprache-worklet.js', document.baseURI).href)
    const rate = ctx.sampleRate
    const knoten = new AudioWorkletNode(ctx, 'forge-mikro', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    knoten.port.onmessage = (e: MessageEvent<{ samples: Float32Array; effektiv: number }>) => beiTon(aufRate(e.data.samples, rate), pegelVon(e.data.effektiv))
    try { strom = await md.getUserMedia(wunsch(geraet)) } catch (e) {
      // das gemerkte Mikrofon ist nicht mehr da: das Standard-Mikrofon nehmen
      if (!geraet || (e as { name?: string }).name !== 'OverconstrainedError') throw e
      strom = await md.getUserMedia(wunsch(''))
    }
    ctx.createMediaStreamSource(strom).connect(knoten)
    if (ctx.state === 'suspended') await ctx.resume()
  } catch (e) { zu(); throw e }
  let aus = false
  strom.getAudioTracks()[0]?.addEventListener('ended', () => { if (!aus) beiEnde?.() })
  return { stop: () => { if (!aus) { aus = true; zu() } } }
}
