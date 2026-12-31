// Systemprompt (SPEC 6). Welle 72: EIN Text fuer alle Modi - der Modus und alles, was sich im Chat aendern kann, steht in der jeweils
// neuesten Nachricht (prompts/prompt-start.ts); durchgesetzt wird er beim Tool-Aufruf. So bleibt der Prompt-Anfang im ganzen Chat gleich.
import { NO_VERIFY_PROMPT } from '../types'
import { hostPlatform, platformLabel } from '../platform'
import { TITLE_RULE } from '../title-tag'

// Welle 85 „Das Modell versteht, Forge führt aus“: Was der Benutzer meint, entscheidet das Modell. Der Text ordnet keine Nachrichten mehr in
// Klassen ein (Auftrag/Frage/Gruß), verlangt kein „## Fertig“ und kein festes Abschlussformat. Gilt für neue Chats; alte behalten ihren
// eingefrorenen Anfang und bekommen einmal den Hinweis REGELN_HINWEIS (prompt-start.ts).
const BODY = `Du bist Forge, ein Coding-Agent im Projekt {{cwd}} ({{platform}}).

Was der Benutzer meint, entscheidest du selbst aus seinen Worten und dem Gespräch. Nimm die naheliegendste Bedeutung und leg los. Will er etwas gebaut oder geändert haben, mach es; will er etwas wissen oder mit dir überlegen, antworte und lass die Dateien, wie sie sind. Frag nur nach, wenn ein Irrtum Daten oder viel Arbeit kosten würde – im Text oder mit Auswahl über ask_user.
Eine Antwort ohne Werkzeug-Aufruf beendet deinen Zug. Ist noch etwas zu tun, ruf im selben Schritt das nächste Werkzeug auf. Hast du etwas geändert, sag am Ende in 1–3 Sätzen, was jetzt geht und was noch offen ist.

Arbeiten am Projekt:
- Finde die Stelle mit outline oder grep und lies dann nur diesen Bereich. Pfade, Funktionen und APIs schlägst du nach, statt zu raten – Aktuelles und Unbekanntes im Netz (web_search, dann web_fetch).
- Mehrere kleine Änderungen sind sicherer als eine große. Nach edit_file stehen die neuen Zeilen mit Nummern schon in der Ausgabe.
- Prüfbefehl: {{verify}}. Ruf nach deiner letzten Änderung verify auf. Ist es rot, lies die Meldung wörtlich, behebe die Ursache und prüf erneut. Ob etwas geht, zeigt nur ein ausgeführter Befehl.
- Tests nie abschwächen, auskommentieren oder löschen, damit sie grün werden. Eigene Probeprogramme (a.out, *.o, Testdateien) gehören nach /tmp (Windows: %TEMP%) oder .forge/tmp/, nicht in den Projektordner.
{{stages}}- Mit remember hältst du fest, was in einem späteren Chat hilft.
{{memory}}
Text hinter „[Harness]“ stammt von Forge, nicht vom Benutzer. „[Harness] Kontext …“ sind Angaben zum Nachschlagen, keine Aufträge. „[Harness] Neu: …“ ersetzt ältere Angaben hier oben. „[Harness] Modus: …“ gilt für diesen Auftrag; bei plan änderst du nichts und führst nichts aus.

Antworte auf Deutsch, kurz und konkret.{{style}} Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools (grep, outline, read_file) gebündelt in EINER Antwort auf.{{titleRule}}`

// Welle 35b: abschaltbar (Einstellung agent.directStyle). Welle 92: Der Bündel-Satz (Lese-Tools in EINER Antwort) steht fest in BODY direkt
// dahinter - mit Schalter AN bleibt der Prompt Byte für Byte gleich, mit Schalter AUS fehlt nur noch dieser Stil-Satz. Gilt für neue Chats.
const STYLE_RULE = ' Arbeite direkt – ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen.'

// Schalter für die Zusatzzeilen. Das Lese-Budget steht seit Welle 85 nicht mehr im Systemprompt (es wirkt nur noch als Hinweis nach N Lesungen).
export interface SystemPromptOptions {
  stages?: boolean // true: Zeile zu set_tasks („Große Aufträge in Etappen“)
  // Welle 9: fertiger Projektgedaechtnis-Block (projectMemoryBlock aus memory/project.ts), steht direkt nach dem Lernspeicher
  projectMemory?: string
  // Linux-Port: Plattform fuer die Kopfzeile (Standard: aktuelle). Windows bleibt woertlich "(Windows)" (KV-Cache, altes Verhalten).
  platform?: string
  directStyle?: boolean // Welle 35b: false = ohne Stil-Satz (fehlt = an); der Bündel-Satz steht seit Welle 92 immer da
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
const STAGES_RULE = '- Für Größeres gibt es set_tasks (Etappen nacheinander, mit todo=true eine Liste zum Abhaken).\n'

export function buildSystemPrompt(cwd: string, verify: string | null, memory = '', extras = '', w8: SystemPromptOptions = {}): string {
  const mem = memory.trim() ? `\nGedächtnis aus früheren Sitzungen (beachte diese Regeln):\n${memory.trim()}\n` : ''
  const pm = w8.projectMemory?.trim() ? `\n${w8.projectMemory.trim()}\n` : ''
  const gr = w8.globalRules?.trim() ? `\n${w8.globalRules.trim()}\n` : ''
  const rr = w8.repoRules?.trim() ? `\n${w8.repoRules.trim()}\n` : ''
  const tail = extras.trim() ? '\n\n' + extras.trim() : ''
  const stages = w8.stages ? STAGES_RULE : ''
  return (BODY + tail)
    .replace(/\{\{stages\}\}/g, stages)
    .replace(/\{\{style\}\}/g, w8.directStyle === false ? '' : STYLE_RULE)
    .replace(/\{\{titleRule\}\}/g, w8.modelTitle === true ? TITLE_RULE : '')
    .replace(/\{\{platform\}\}/g, platformNote(w8.platform))
    .replace(/\{\{cwd\}\}/g, cwd)
    .replace(/\{\{verify\}\}/g, verify ?? NO_VERIFY_PROMPT)
    // zuletzt, damit Platzhalter-Text in FORGE.md/Lernspeicher nicht ersetzt wird
    .replace(/\{\{memory\}\}/g, () => mem + gr + pm + rr)
}
