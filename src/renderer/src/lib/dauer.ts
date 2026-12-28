// Dauer in Worten, ueberall gleich: „1,1 Sek.", „52 Sek.", „1 Min. 22 Sek.", „2 Std. 5 Min.".
export function dauer(ms: number): string {
  if (ms < 9950) return `${(Math.max(0, ms) / 1000).toFixed(1).replace('.', ',').replace(',0', '')} Sek.`
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} Sek.`
  if (s < 3600) return `${Math.floor(s / 60)} Min.${s % 60 ? ` ${s % 60} Sek.` : ''}`
  const min = Math.round(s / 60)
  return `${Math.floor(min / 60)} Std.${min % 60 ? ` ${min % 60} Min.` : ''}`
}
/** Laufende Uhr: nur ganze Sekunden. */
export const seit = (ms: number): string => dauer(Math.max(0, Math.floor(ms / 1000)) * 1000)
