// Hervorgehobenen Quelltext in Zeilen teilen, ohne dass mehrzeilige Stellen (Kommentare, Vorlagen-Texte) ihre Farbe verlieren.
export function zeilenHtml(html: string): string[] {
  const offen: string[] = []
  return html.split('\n').map((z) => {
    const vor = offen.join('')
    for (const m of z.matchAll(/<span[^>]*>|<\/span>/g)) { if (m[0] === '</span>') offen.pop(); else offen.push(m[0]) }
    return vor + z + '</span>'.repeat(offen.length)
  })
}
/** Sichtbarer Ausschnitt einer langen Liste gleich hoher Zeilen: [von, bis). */
export function ausschnitt(oben: number, hoehe: number, zeile: number, n: number, rand = 40): [number, number] {
  const von = Math.max(0, Math.floor(oben / zeile) - rand)
  return [von, Math.min(n, Math.ceil((oben + hoehe) / zeile) + rand)]
}
export function groesse(bytes: number): string {
  const f = (n: number): string => n.toLocaleString('de-DE', { maximumFractionDigits: 1 })
  return bytes < 1024 ? `${bytes} Byte` : bytes < 1024 * 1024 ? `${f(bytes / 1024)} KB` : `${f(bytes / 1024 / 1024)} MB`
}
