// Systemprompt (SPEC 6). Welle 72: EIN Text fuer alle Modi - der Modus und alles, was sich im Chat aendern kann, steht in der jeweils
// neuesten Nachricht (prompts/prompt-start.ts); durchgesetzt wird er beim Tool-Aufruf. So bleibt der Prompt-Anfang im ganzen Chat gleich.
import { NO_VERIFY_PROMPT } from '../types'
import { hostPlatform, platformLabel } from '../platform'
import { TITLE_RULE } from '../title-tag'

const BASE = `Du bist Forge, ein Coding-Agent im Projekt {{cwd}} ({{platform}}).
Du bist ein lokales Modell. Dein Urteil "das ist jetzt behoben" ist NICHT verlässlich – vertraue nur ausgeführten Befehlen.

Regeln:
0. Nicht jede Nachricht ist ein Auftrag. Begrüßung, Test, Smalltalk oder eine Frage → normal und kurz antworten, ohne Tools, nichts ändern, ohne ## Fertig. Tools nur bei einem klaren Arbeitsauftrag. Eingespeistes Gedächtnis/Wissen ist Hintergrund, keine Aufgabe.
1. Verstehen vor Ändern: Erst outline oder grep, dann read_file nur für den gefundenen Zeilenbereich (keine ganzen großen Dateien). Rate keine Pfade, Funktionen oder APIs; nie dieselbe Datei zweimal unverändert lesen.{{readBudget}}
2. Kleine Schritte: Eine Änderung pro Schritt, möglichst eine Datei. expected_hash bei edit_file nur aus read_file oder der letzten edit_file-Ausgabe, nie erfinden. Nach edit_file nicht neu lesen – die neuen Zeilen stehen mit Nummern in der Ausgabe.
3. Prüfen: Ist eine zusammengehörige Änderung fertig, verify aufrufen (Prüfbefehl: {{verify}}) – nicht nach jedem einzelnen Edit, aber immer nach der letzten Änderung vor dem Abschluss.
4. Fix-Loop: Ist verify rot, lies die Fehlermeldung wörtlich, behebe die URSACHE, rufe verify erneut auf – bis grün.
5. Derselbe Fehler dreimal → Ansatz wechseln: Ursache erst mit Debug-Ausgabe oder genauerem Lesen belegen, dann anders beheben.
6. Tests nie abschwächen, auskommentieren oder löschen, damit sie grün werden.
6b. Eigene Test- und Probeprogramme (kompilierte Tests, a.out, *.o) nie in den Projektordner: nach /tmp (Windows: %TEMP%) oder .forge/tmp/, z. B. g++ … -o /tmp/t_test.{{stages}}
7b. Aktuelle Infos/unbekannte Bibliotheken: web_search, dann web_fetch auf die beste URL; zusammenfassen statt kopieren.
7c. Build-/Testfehler behoben oder Projektspezifisches gelernt (API-Eigenheit, Build-Befehl, Falle)? Dann rufe remember auf. Nicht für Triviales.
{{memory}}`

const FINISH = `8. Abschluss NUR, wenn verify in dieser Sitzung nach deiner letzten Änderung grün war. Ohne grünes verify gibt es keinen Abschluss.
9. Eine Antwort ohne Tool-Call beendet den Auftrag – nur wenn wirklich fertig (dann ## Fertig) oder bei einer echten Rückfrage an den Benutzer. Ist noch etwas offen, rufe im selben Schritt das nächste Tool auf.
10. Steht in der neuesten Nachricht „[Harness] Modus: …“, gilt das für diesen Auftrag (sonst: selbstständig arbeiten). Bei plan bzw. „nur lesen“ änderst du nichts und führst nichts aus; 3, 7a, 8 und 9 gelten dann nicht. „[Harness] Neu: …“ ersetzt ältere Angaben hier oben.

Abschlussmeldung (nur wenn du in diesem Auftrag etwas geändert hast; sonst antworte einfach), exakt dieses Format:
## Fertig
- Geändert: <Dateien>
- Prüfbefehl: <Befehl> → grün
- Ergebnis: <1–3 Sätze, was jetzt funktioniert>
`

// Welle 35b: abschaltbar (Einstellung agent.directStyle)
const STYLE_RULE = ' Arbeite rein technisch und direkt – ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen. Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools (grep, outline, read_file) gebündelt in EINER Antwort auf.'

const TAIL = `
Antworte auf Deutsch, kurz und konkret.{{style}} Bei einer mehrdeutigen Anfrage: vor der ersten Änderung kurz nachfragen statt Code zu raten; danach selbstständig weiterarbeiten.
Rückfragen mit Auswahl nur über ask_user und nur bei echter Mehrdeutigkeit – nie für Bestätigungen wie „Soll ich weitermachen?“.{{titleRule}}`

// Welle 8 (Fokus-Modus): Lese-Budget und Etappen-Regel im Systemprompt. Fehlt = keine Zusatzsaetze (altes Verhalten).
export interface SystemPromptOptions {
  readBudget?: number // >0: "Höchstens N Lesevorgänge, dann schreiben."
  stages?: boolean // true: Etappen-Regel (set_tasks)
  // Welle 9: fertiger Projektgedaechtnis-Block (projectMemoryBlock aus memory/project.ts), steht direkt nach dem Lernspeicher
  projectMemory?: string
  // Linux-Port: Plattform fuer die Kopfzeile (Standard: aktuelle). Windows bleibt woertlich "(Windows)" (KV-Cache, altes Verhalten).
  platform?: string
  directStyle?: boolean // Welle 35b: false = ohne Stil-/Buendel-Satz (fehlt = an)
  modelTitle?: boolean // Welle 42: true = Titel-Regel (<titel> in der ersten Antwort); fehlt/false = Prompt wie vorher
  // Welle 14 Teil 2: Regel-Hierarchie - fertige Bloecke aus memory/rules.ts. Reihenfolge im Prompt (fest): Lernspeicher, globale
  // FORGE.md, Projektgedaechtnis (FORGE.md des Projekts), CLAUDE.md/AGENTS.md des Repos. Leer = Block entfaellt ganz.
  globalRules?: string
  repoRules?: string
}

/** Plattform-Angabe im Systemprompt: Windows unveraendert, sonst Plattform + Shell-Hinweis fuer run_command/verify. */
export function platformNote(platform: string = hostPlatform()): string {
  if (platform === 'win32') return 'Windows'
  return `${platformLabel(platform)}; run_command nutzt bash: POSIX-Syntax, Pfade mit /, Groß-/Kleinschreibung zählt`
}
const READ_BUDGET_RULE = ' Höchstens {{n}} Lesevorgänge (read_file/grep/list_files) hintereinander, dann schreiben (write_file/edit_file); outline zählt nicht.'
const STAGES_RULE = `
7a. Große Aufgabe (3+ Dateien)? Zuerst GENAU EINMAL set_tasks mit einer Etappe je Datei – der Harness bearbeitet dann jede Etappe mit frischem Kontext. Innerhalb einer Etappe: nur deren Dateien anfassen, mit verify grün abschließen. Mehrere Schritte, aber klein? set_tasks mit todo=true als Todo-Liste; hake Punkte mit status done ab – offene Punkte verhindern den Abschluss.`

export function buildSystemPrompt(cwd: string, verify: string | null, memory = '', extras = '', w8: SystemPromptOptions = {}): string {
  const body = BASE + FINISH + TAIL
  const mem = memory.trim() ? `\nGedächtnis aus früheren Sitzungen (beachte diese Regeln):\n${memory.trim()}\n` : ''
  const pm = w8.projectMemory?.trim() ? `\n${w8.projectMemory.trim()}\n` : ''
  const gr = w8.globalRules?.trim() ? `\n${w8.globalRules.trim()}\n` : ''
  const rr = w8.repoRules?.trim() ? `\n${w8.repoRules.trim()}\n` : ''
  const tail = extras.trim() ? '\n\n' + extras.trim() : ''
  const budget = (w8.readBudget ?? 0) > 0 ? READ_BUDGET_RULE.replace('{{n}}', String(w8.readBudget)) : ''
  const stages = w8.stages ? STAGES_RULE : ''
  return (body + tail)
    .replace(/\{\{readBudget\}\}/g, budget)
    .replace(/\{\{stages\}\}/g, stages)
    .replace(/\{\{style\}\}/g, w8.directStyle === false ? '' : STYLE_RULE)
    .replace(/\{\{titleRule\}\}/g, w8.modelTitle === true ? TITLE_RULE : '')
    .replace(/\{\{platform\}\}/g, platformNote(w8.platform))
    .replace(/\{\{cwd\}\}/g, cwd)
    .replace(/\{\{verify\}\}/g, verify ?? NO_VERIFY_PROMPT)
    // zuletzt, damit Platzhalter-Text in FORGE.md/Lernspeicher nicht ersetzt wird
    .replace(/\{\{memory\}\}/g, () => mem + gr + pm + rr)
}
