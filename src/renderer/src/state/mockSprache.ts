// Nur Entwicklung und Tests: Schein-Erkenner fuer „Sprechen“. Laedt nichts und hoert nichts - er zaehlt den Ton, den das Fenster schickt, und
// gibt erfundene Saetze zurueck. In Forge selbst laeuft das ueber main/sprache-wire.ts.
import { sprachBytes, sprachText, SPRACH_RATE, type SprachEreignis, type SprachStand } from '../../../core/sprache'
import type { ForgeApi } from '../../../preload/api'

export const SCHEIN_SAETZE = ['Mach den Button in der Kopfzeile etwas größer.', 'Und die Sidebar soll sich merken, ob sie offen war.', 'Danach bitte die Tests laufen lassen.']

export interface ScheinSprache {
  /** Stand umstellen (Tests): z. B. { bereit: true } */
  setze(teil: Partial<SprachStand>): void
  /** Sekunden Ton, die zur laufenden Aufnahme kamen */
  sekunden(): number
  /** was beim naechsten „Laden“ geschieht: 'ok' laeuft in Schritten durch, ein Text wird zum Fehler */
  ladeErgebnis: 'ok' | string
}

export function mockSprache(): NonNullable<ForgeApi['sprache']> & { schein: ScheinSprache } {
  const hoerer = new Set<(e: SprachEreignis) => void>()
  const gesamt = sprachBytes('win32')
  let stand: SprachStand = { unterstuetzt: true, bereit: false, laedt: false, geladen: 0, gesamt, belegt: 0, fehler: null }
  const melde = (): void => hoerer.forEach((h) => h({ art: 'stand', stand }))
  let uhr: ReturnType<typeof setInterval> | null = null
  let nr = 0
  let aufnahme: { id: number; werte: number; teile: string[] } | null = null
  const halt = (): void => { if (uhr) clearInterval(uhr); uhr = null }
  const schein: ScheinSprache = {
    setze(teil) { stand = { ...stand, ...teil }; if (teil.bereit) stand = { ...stand, geladen: gesamt, belegt: gesamt }; melde() },
    sekunden: () => (aufnahme?.werte ?? 0) / SPRACH_RATE,
    ladeErgebnis: 'ok'
  }
  return {
    schein,
    async stand() { return stand },
    async laden() {
      halt()
      stand = { ...stand, laedt: true, fehler: null }
      melde()
      const fehler = schein.ladeErgebnis
      uhr = setInterval(() => {
        const geladen = Math.min(gesamt, stand.geladen + gesamt / 12)
        if (fehler !== 'ok' && geladen > gesamt / 3) { halt(); stand = { ...stand, laedt: false, geladen, belegt: geladen, fehler }; melde(); return }
        stand = { ...stand, geladen, belegt: geladen, bereit: geladen >= gesamt, laedt: geladen < gesamt }
        if (!stand.laedt) halt()
        melde()
      }, 150)
      return stand
    },
    async abbrechen() { halt(); stand = { ...stand, laedt: false }; melde(); return stand },
    async loeschen() { halt(); stand = { ...stand, bereit: false, laedt: false, geladen: 0, belegt: 0, fehler: null }; melde(); return stand },
    async start() {
      if (!stand.bereit) return { ok: false, grund: 'fehlt' }
      aufnahme = { id: ++nr, werte: 0, teile: [] }
      return { ok: true, id: aufnahme.id }
    },
    ton(id, samples) {
      const a = aufnahme
      if (!a || a.id !== id) return
      const vorher = Math.floor(a.werte / (SPRACH_RATE * 2))
      a.werte += samples.length
      // alle zwei Sekunden Ton ein „Abschnitt“
      if (Math.floor(a.werte / (SPRACH_RATE * 2)) > vorher && a.teile.length < SCHEIN_SAETZE.length) { const text = SCHEIN_SAETZE[a.teile.length]!; a.teile.push(text); hoerer.forEach((h) => h({ art: 'teil', id, text })) }
    },
    async ende({ id, verwerfen }) {
      const a = aufnahme
      if (!a || a.id !== id) return ''
      aufnahme = null
      if (verwerfen) return ''
      return sprachText(a.teile.length ? a.teile : a.werte > 0 ? [SCHEIN_SAETZE[0]!] : [])
    },
    async mikro() { return 'unbekannt' },
    async mikroOeffnen() { return false },
    onEreignis(cb) { hoerer.add(cb); return () => hoerer.delete(cb) }
  }
}
