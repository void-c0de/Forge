// Welle 77: Der Pruefbefehl endete mit 0, obwohl seine Ausgabe rote Tests nennt - weil er den Fehler verschluckt ("npm test | tail -20",
// "pytest || true"). Das ist rot. Nennt ein Befehl rote Tests und gibt selbst bewusst 0 zurueck (z. B. ein Skript, das bekannt rote Tests
// kennt), gilt weiter sein Ergebnis. Rein, ohne Node.
import { parseTestCount } from './testguard'

/** Verdeckt der Befehl den Fehlercode seiner Tests? Text in Anfuehrungszeichen zaehlt nicht. */
export function verschlucktFehler(command: string): boolean {
  const c = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""')
  if (/(?:^|[^|>])\|(?![|])/.test(c)) return true // Leitung: es zaehlt nur der letzte Befehl
  return /(?:\|\||;|(?<!&)&)\s*(?:true\b|:(?:\s|$)|exit\s+(?:\/b\s+)?0\b|echo\b|Write-(?:Host|Output)\b)/i.test(c)
}

/** Zahl der roten Tests, die ein mit 0 beendeter Befehl verschwiegen hat; 0 = alles in Ordnung bzw. nicht zu sagen. */
export function verschwiegeneRote(command: string, output: string): number {
  return verschlucktFehler(command) ? parseTestCount(output)?.failed ?? 0 : 0
}

/** Kopfzusatz und Hinweis fuer das Modell. */
export const ROT_TROTZ_NULL = (n: number): string => `${n} ${n === 1 ? 'Test' : 'Tests'} rot, der Befehl endete trotzdem mit 0`
export const VERSCHLUCKT_HINWEIS = 'Der Befehl verschluckt den Fehlercode seiner Tests (z. B. durch „| tail“ oder „|| true“). Die roten Tests zählen.'
