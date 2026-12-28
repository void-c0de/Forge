// Welle 14 Teil 3: Suchbegriffe der Volltextsuche ueber Chats - rein, ohne Node-Importe (Main sucht, die Oberflaeche hebt hervor).

/** Vergleichsform: klein, Unicode-normalisiert. */
export function fold(s: string): string {
  return s.normalize('NFC').toLocaleLowerCase('de-DE')
}

/** Suchbegriffe: Woerter bzw. "Phrase in Anfuehrungszeichen" (auch „…“) (hoechstens 8, ohne Dubletten). Alle muessen in derselben Nachricht vorkommen. */
export function parseQuery(query: string): string[] {
  const out: string[] = []
  // "Phrase", „Phrase“ oder “Phrase” (deutsche/typografische Anfuehrungszeichen) bzw. einzelne Woerter
  const re = /"([^"]+)"|[„“]([^“”"]+)[“”"]|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(query)) && out.length < 8) {
    // Einzelwort: Anfuehrungszeichen am Rand weg (Phrase noch nicht geschlossen, z. B. beim Tippen von "rote Ba)
    const raw = m[1] ?? m[2] ?? (m[3] ?? '').replace(/^["„“”]+|["„“”]+$/g, '')
    const t = fold(raw.replace(/\s+/g, ' ').trim())
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

/** Text in Teile zerlegen: hit = Fundstelle eines Suchbegriffs (Gross/Klein egal, laengster Begriff zuerst). */
export function highlightParts(text: string, terms: string[]): { text: string; hit: boolean }[] {
  const low = fold(text)
  const list = [...terms].filter(Boolean).sort((a, b) => b.length - a.length)
  if (!list.length || low.length !== text.length) return [{ text, hit: false }]
  const out: { text: string; hit: boolean }[] = []
  let i = 0
  let plain = ''
  while (i < text.length) {
    const t = list.find((x) => low.startsWith(x, i))
    if (t) {
      if (plain) { out.push({ text: plain, hit: false }); plain = '' }
      out.push({ text: text.slice(i, i + t.length), hit: true })
      i += t.length
    } else {
      plain += text[i]
      i++
    }
  }
  if (plain) out.push({ text: plain, hit: false })
  return out
}
