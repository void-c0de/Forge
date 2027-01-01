// Welle 96: laeuft im Ton-Faden des Fensters (AudioWorklet). Sammelt den Ton des Mikrofons zu Stuecken von einer Zehntelsekunde und reicht
// sie samt Lautstaerke (Effektivwert) weiter. Nichts wird gespeichert.
class ForgeMikro extends AudioWorkletProcessor {
  constructor() {
    super()
    this.laenge = Math.round(sampleRate / 10)
    this.puffer = new Float32Array(this.laenge)
    this.n = 0
  }
  process(eingang) {
    const kanal = eingang[0] && eingang[0][0]
    if (!kanal) return true
    let i = 0
    while (i < kanal.length) {
      const platz = Math.min(this.laenge - this.n, kanal.length - i)
      this.puffer.set(kanal.subarray(i, i + platz), this.n)
      this.n += platz
      i += platz
      if (this.n === this.laenge) {
        let q = 0
        for (let k = 0; k < this.laenge; k++) q += this.puffer[k] * this.puffer[k]
        const aus = this.puffer
        this.puffer = new Float32Array(this.laenge)
        this.n = 0
        this.port.postMessage({ samples: aus, effektiv: Math.sqrt(q / this.laenge) }, [aus.buffer])
      }
    }
    return true
  }
}
registerProcessor('forge-mikro', ForgeMikro)
