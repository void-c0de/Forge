// Tarife (erfundenes Beispiel). Drei Funktionen mit gleichem Aufbau.

export function standard(netto) {
  const satz = 0.19
  const steuer = netto * satz
  return Math.round((netto + steuer) * 100) / 100
}

export function ermaessigt(netto) {
  const satz = 0.07
  const steuer = netto * satz
  return Math.round((netto + steuer) * 100) / 100
}

export function voll(netto) {
  const satz = 0.19
  const steuer = netto * satz
  return Math.round((netto + steuer) * 100) / 100
}
