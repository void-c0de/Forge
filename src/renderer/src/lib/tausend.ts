/** 36.700 → „36,7 Tsd." (die Einheit steht danach nur einmal: „36,7 Tsd. von 131 Tsd."). Ueberall dieselbe Schreibweise. */
export function tausend(n: number): string {
  if (n < 1000) return Math.round(n).toLocaleString('de-DE')
  if (n < 1_000_000) return `${(n / 1000).toLocaleString('de-DE', { maximumFractionDigits: n < 100_000 ? 1 : 0 })} Tsd.`
  return `${(n / 1_000_000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Mio.`
}
