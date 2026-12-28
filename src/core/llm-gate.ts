// Welle 74: Schleuse fuer Modellaufrufe (RunOptions.llmGate). Ein wahlfreier Aufruf (Lernen nach dem Laufende) darf ausfallen, wenn der
// Cache-Platz gerade jemand anderem gehoert - das ist kein Fehler, darum ein eigener Typ.
export class GateSkipped extends Error {
  constructor() { super('übersprungen') }
}
