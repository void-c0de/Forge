// Welle 61: Anti-Rausch-Filter fuer rote verify-Ausgaben (speziell fuer 3B-aktive MoE-Modelle wie Qwen 4 35B-A3B).
// Zieht bei langen Ausgaben (> NOISE_FILTER_MIN_LINES) gezielt nur die echten Fehlerbloecke mit Kontext heraus
// und entfernt gruene Pass-Zeilen, npm-Boilerplate und Vite-Chunk-Listen. Die volle Ausgabe bleibt ueber `full` erhalten.

export const NOISE_FILTER_MIN_LINES = 45
export const NOISE_FILTER_MAX_LINES = 65
export const NOISE_CONTEXT_BEFORE = 2
export const NOISE_CONTEXT_AFTER = 4

const ERROR_LINE_RE =
  /(?:^\s*FAIL\b|^\s*×\s|^\s*FAILED\b|AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|error TS\d+|error\[E\d+\]|:\d+:\d+:\s*(?:fatal\s+)?error:|^\s*Error:|^\s*Expected\b|^\s*Received\b|Traceback \(most recent|^\s*E\s{3,}|Command failed|exit code [1-9]|⎯{4,}|^\s*Test Files\s+.*failed|^\s*Tests\s+.*failed)/i

const NOISE_LINE_RE =
  /(?:^\s*✓\s|^\s*PASS\b|^\s*↓\s|^\s*npm notice\b|^\s*vite v\d|^\s*transforming\.\.\.|^\s*rendering chunks\.\.\.|^\s*✓\s+\d+ modules transformed|^\s*out\/|^\s*\.\.\/\.\.\/out\/|^\s*\[plugin vite:reporter\])/i

export interface NoiseFilterResult {
  text: string
  filtered: boolean
  droppedLines: number
}

/**
 * Filtert Rauschen aus langen roten verify-Ausgaben. Kurze Ausgaben (<= NOISE_FILTER_MIN_LINES) oder Ausgaben ohne
 * erkennbare Fehlerzeilen bleiben unveraendert, damit nie wichtige Informationen verloren gehen.
 */
export function filterVerifyNoise(raw: string, maxLines = NOISE_FILTER_MAX_LINES): NoiseFilterResult {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length <= NOISE_FILTER_MIN_LINES) {
    return { text: raw, filtered: false, droppedLines: 0 }
  }

  const keep = new Set<number>()
  let errorHits = 0
  for (let i = 0; i < lines.length; i++) {
    if (ERROR_LINE_RE.test(lines[i]!)) {
      errorHits++
      const from = Math.max(0, i - NOISE_CONTEXT_BEFORE)
      const to = Math.min(lines.length - 1, i + NOISE_CONTEXT_AFTER)
      for (let k = from; k <= to; k++) {
        if (!NOISE_LINE_RE.test(lines[k]!)) keep.add(k)
      }
    }
  }

  // Keine bekannten Fehler-Muster erkannt -> nichts wegwerfen (Sicherheit!)
  if (errorHits === 0) {
    return { text: raw, filtered: false, droppedLines: 0 }
  }

  // Erste 2 Zeilen (Befehl/Exit) und letzte 3 nicht-rauschende Zeilen (Summary) behalten
  for (let i = 0; i < Math.min(2, lines.length); i++) {
    if (!NOISE_LINE_RE.test(lines[i]!)) keep.add(i)
  }
  for (let i = Math.max(0, lines.length - 4); i < lines.length; i++) {
    if (!NOISE_LINE_RE.test(lines[i]!)) keep.add(i)
  }

  const sorted = [...keep].sort((a, b) => a - b)
  const limited = sorted.length > maxLines ? sorted.slice(0, maxLines) : sorted
  const out: string[] = []
  let prev = -1
  for (const idx of limited) {
    if (prev >= 0 && idx > prev + 1) out.push('…')
    out.push(lines[idx]!)
    prev = idx
  }

  const droppedLines = lines.length - limited.length
  if (droppedLines < 8) {
    return { text: raw, filtered: false, droppedLines: 0 }
  }
  out.push(`(Anti-Rausch-Filter: ${droppedLines} irrelevante/grüne Zeilen ausgeblendet – Details ggf. im Log)`)
  return { text: out.join('\n'), filtered: true, droppedLines }
}
