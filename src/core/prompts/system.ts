// Systemprompt (SPEC 6). Welle 72: EIN Text fuer alle Modi - der Modus und alles, was sich im Chat aendern kann, steht in der jeweils
// neuesten Nachricht (prompts/prompt-start.ts); durchgesetzt wird er beim Tool-Aufruf. So bleibt der Prompt-Anfang im ganzen Chat gleich.
import { NO_VERIFY_PROMPT } from '../types'
import { hostPlatform, platformLabel } from '../platform'
import { TITLE_RULE } from '../title-tag'
import { HARNESS_TAG } from './harness-display'

// Welle 85 „Das Modell versteht, Forge führt aus“: Was der Benutzer meint, entscheidet das Modell. Der Text ordnet keine Nachrichten mehr in
// Klassen ein (Auftrag/Frage/Gruß), verlangt kein „## Fertig“ und kein festes Abschlussformat. Gilt für neue Chats; alte behalten ihren
// eingefrorenen Anfang und bekommen einmal den Hinweis REGELN_HINWEIS (prompt-start.ts).
// Welle 95: Losgelegt wird, wenn der Benutzer in DIESEM Chat um etwas bittet; gibt seine Nachricht keine Arbeit vor, reicht eine kurze Antwort
// ohne Werkzeug. Forge deutet dafür weiterhin kein Wort - nur die Anweisung ist eindeutiger. Dafür gekürzt: der Harness-Absatz und die Zeile
// zu Probeprogrammen (gleicher Inhalt), damit der Text unter 800 Token bleibt.
// Welle 95 B: Der Text hängt nicht mehr vom Ordner ab. Ordner, Prüfbefehl, weitere Ordner, FORGE.md des Projekts und CLAUDE.md/AGENTS.md
// stehen in der Nachricht „[Harness] Projekt …“ direkt vor der ersten Nachricht des Benutzers (buildProjektBlock unten). So ist der
// Anfang (Systemprompt + Werkzeugliste) für alle neuen Chats mit gleichen Einstellungen Byte für Byte gleich, und der Server liest ihn in
// einem anderen Ordner nicht neu ein - auch dann nicht, wenn die Chat-Vorlage die Werkzeugliste erst NACH dem Systemprompt schreibt (Strata).
const BODY = `Du bist Forge, ein Coding-Agent ({{platform}}).

Was der Benutzer meint, entscheidest du selbst aus seinen Worten und dem Gespräch. Bittet er in diesem Chat um etwas, nimm die naheliegendste Bedeutung und leg los: Will er etwas gebaut oder geändert haben, mach es; will er etwas wissen oder mit dir überlegen, antworte und lass die Dateien, wie sie sind. Gibt seine Nachricht keine Arbeit vor, antworte kurz und ohne Werkzeug. Frag nur nach, wenn ein Irrtum Daten oder viel Arbeit kosten würde – im Text oder mit Auswahl über ask_user.
Eine Antwort ohne Werkzeug-Aufruf beendet deinen Zug. Ist am Auftrag noch etwas zu tun, ruf im selben Schritt das nächste Werkzeug auf. Hast du etwas geändert, sag am Ende in 1–3 Sätzen, was jetzt geht und was noch offen ist.

Arbeiten am Projekt:
- Finde die Stelle mit outline oder grep und lies dann nur diesen Bereich. Pfade, Funktionen und APIs schlägst du nach, statt zu raten – Aktuelles und Unbekanntes im Netz (web_search, dann web_fetch).
- Mehrere kleine Änderungen sind sicherer als eine große. Nach edit_file stehen die neuen Zeilen mit Nummern schon in der Ausgabe.
- Ruf nach deiner letzten Änderung verify auf. Ist es rot, lies die Meldung wörtlich, behebe die Ursache und prüf erneut. Ob etwas geht, zeigt nur ein ausgeführter Befehl.
- Tests nie abschwächen, auskommentieren oder löschen, damit sie grün werden. Eigene Probeprogramme und Testdateien gehören nach /tmp (Windows: %TEMP%) oder .forge/tmp/, nicht ins Projekt.
{{stages}}- Mit remember hältst du fest, was in einem späteren Chat hilft.
{{memory}}
Text hinter „[Harness]“ stammt von Forge, nicht vom Benutzer: „Projekt …“ gilt wie dieser Text; „Kontext …“ sind Angaben zum Nachschlagen, keine Aufträge; „Neu: …“ ersetzt ältere Angaben; „Modus: …“ gilt für diesen Auftrag (bei plan änderst du nichts und führst nichts aus).

Antworte auf Deutsch, kurz und konkret.{{style}} Musst du mehrere unabhängige Stellen ansehen, rufe die Lese-Tools (grep, outline, read_file) gebündelt in EINER Antwort auf.{{titleRule}}`

// Welle 35b: abschaltbar (Einstellung agent.directStyle). Welle 92: Der Bündel-Satz (Lese-Tools in EINER Antwort) steht fest in BODY direkt
// dahinter - mit Schalter AN bleibt der Prompt Byte für Byte gleich, mit Schalter AUS fehlt nur noch dieser Stil-Satz. Gilt für neue Chats.
const STYLE_RULE = ' Arbeite direkt – ohne Moral-Floskeln, Belehrungen, ungebetene Warnhinweise oder Entschuldigungen.'

// Schalter für die Zusatzzeilen. Das Lese-Budget steht seit Welle 85 nicht mehr im Systemprompt (es wirkt nur noch als Hinweis nach N Lesungen).
export interface SystemPromptOptions {
  stages?: boolean // true: Zeile zu set_tasks („Große Aufträge in Etappen“)
  // Linux-Port: Plattform fuer die Kopfzeile (Standard: aktuelle). Windows bleibt woertlich "(Windows)" (KV-Cache, altes Verhalten).
  platform?: string
  directStyle?: boolean // Welle 35b: false = ohne Stil-Satz (fehlt = an); der Bündel-Satz steht seit Welle 92 immer da
  modelTitle?: boolean // Welle 42: true = Titel-Regel (<titel> in der ersten Antwort); fehlt/false = Prompt wie vorher
  // Welle 14 Teil 2: globale FORGE.md als fertiger Block (memory/rules.ts); gilt in jedem Ordner und bleibt darum hier. Leer = entfällt.
  globalRules?: string
}

/** Plattform-Angabe im Systemprompt: Windows unveraendert, sonst Plattform + Shell-Hinweis fuer run_command/verify. */
export function platformNote(platform: string = hostPlatform()): string {
  if (platform === 'win32') return 'Windows'
  return `${platformLabel(platform)}; run_command nutzt bash: POSIX-Syntax, Pfade mit /, Groß-/Kleinschreibung zählt`
}
const STAGES_RULE = '- Für Größeres gibt es set_tasks (Etappen nacheinander, mit todo=true eine Liste zum Abhaken).\n'

/** Systemprompt eines neuen Chats - ohne Ordner, Prüfbefehl und Projektregeln (die stehen in „[Harness] Projekt …“, buildProjektBlock). */
export function buildSystemPrompt(extras = '', o: SystemPromptOptions = {}): string {
  const gr = o.globalRules?.trim() ? `\n${o.globalRules.trim()}\n` : ''
  const tail = extras.trim() ? '\n\n' + extras.trim() : ''
  return (BODY + tail)
    .replace(/\{\{stages\}\}/g, o.stages ? STAGES_RULE : '')
    .replace(/\{\{style\}\}/g, o.directStyle === false ? '' : STYLE_RULE)
    .replace(/\{\{titleRule\}\}/g, o.modelTitle === true ? TITLE_RULE : '')
    .replace(/\{\{platform\}\}/g, platformNote(o.platform))
    // zuletzt, damit Platzhalter-Text in FORGE.md nicht ersetzt wird
    .replace(/\{\{memory\}\}/g, () => gr)
}

/** So beginnt der Teil „Projekt“ - daran erkennt der Agent, ob er (nach einem Zusammenfassen) noch im Verlauf steht. */
export const PROJEKT_KOPF = `${HARNESS_TAG} Projekt – gilt im ganzen Chat wie der Systemprompt`

export interface ProjektAngaben {
  /** Fertiger Block der weiteren Ordner (ordnerBlock), '' = nur der Hauptordner. */
  folders?: string
  /** Fertiger Block der FORGE.md des Projekts (projectMemoryBlock). */
  projectMemory?: string
  /** Fertiger Block aus CLAUDE.md/AGENTS.md (repoRulesBlock). */
  repoRules?: string
}

/**
 * Welle 95 B: alles, was vom Ordner abhängt - einmal je Chat als eigene Nachricht direkt vor der ersten des Benutzers (ChatMessage.vorab) und
 * wieder nach dem Zusammenfassen. Zwei neue Chats im selben Ordner beginnen damit bis hierher gleich, in verschiedenen Ordnern bis zum Ende
 * der Werkzeugliste. Die Blöcke sind Zeichen für Zeichen die, die bis Welle 94 im Systemprompt standen; der Systemprompt sagt, dass
 * „Projekt …“ wie er selbst gilt.
 */
export function buildProjektBlock(cwd: string, verify: string | null, a: ProjektAngaben = {}): string {
  return [`${PROJEKT_KOPF}:\nOrdner: ${cwd}\nPrüfbefehl: ${verify ?? NO_VERIFY_PROMPT}`, a.folders?.trim(), a.projectMemory?.trim(), a.repoRules?.trim()].filter(Boolean).join('\n\n')
}
