// Befehlsliste fuer das Eingabefeld der App ("/"). Gleiche Quelle wie am PC (src/core/befehle.ts samt den Helfern aus lib/commands.ts), damit
// Namen und Beschreibungen nicht auseinanderlaufen. Ausgefuehrt werden die Befehle in ui/befehle.tsx.
import { anzeigeName, filterCommands, slashQuery, type SlashCommand, type SlashCommandName } from '../../../src/renderer/src/lib/commands'

/** Brauchen den PC selbst: Speichern-Fenster, Dateiauswahl, Vorschlag zum Bearbeiten. */
export const NUR_PC: ReadonlySet<string> = new Set<SlashCommandName>(['export', 'lernen', 'init', 'vorlage'])
/** Nach diesen kommt noch Text; bei Modell, Denken und Skill oeffnet die App stattdessen eine Auswahl. */
const MIT_TEXT: ReadonlySet<string> = new Set<SlashCommandName>(['plan', 'bg'])

export interface MobileSlashCommand {
  name: string
  /** So steht er in der Liste und im Feld („prüfen“ statt des internen Namens). */
  zeigen: string
  /** Beschreibung aus der PC-Liste (Deutsch). */
  desc: string
  /** Antippen fuellt nur "/befehl " ein, der Rest wird danach geschrieben. */
  arg: boolean
}
const toMobile = (c: SlashCommand): MobileSlashCommand => ({ name: c.name, zeigen: anzeigeName(c), desc: c.description, arg: MIT_TEXT.has(c.name) })

/** Menue-Filter wie am PC: Praefix auf Name oder Alias; leere Anfrage = alle Befehle, die am Handy gehen. */
export const filterMobileCommands = (query: string): MobileSlashCommand[] => filterCommands(query).filter((c) => !NUR_PC.has(c.name)).map(toMobile)

/** Liefert die Anfrage, wenn nur der Befehlsname getippt wird ("/" -> Menue zeigen); nach "/befehl x" -> null (Menue zu). */
export const slashQueryOf = (text: string): string | null => slashQuery(text)
