/** Befehle der Eingabezeile (Liste und Vervollständigung). Eigene Datei ohne weitere Importe, damit auch die Handy-App sie
 *  benutzen kann, ohne die Prüfregeln aus types.ts mitzunehmen. */
export const SLASH_COMMANDS = [
  { name: 'neu', aliases: ['new'], description: 'Neuer Chat im selben Projekt' },
  { name: 'plan', aliases: [], description: 'Diese Aufgabe nur planen, nichts ändern' },
  { name: 'verify', zeigen: 'prüfen', aliases: ['prüfen', 'pruefen'], description: 'Prüfbefehl des Projekts jetzt ausführen' },
  { name: 'komprimieren', aliases: ['compact'], description: 'Verlauf fürs Modell zusammenfassen, dein Chat bleibt stehen. Text dahinter: worauf es achten soll' },
  { name: 'modell', aliases: ['model'], description: 'Modell wechseln' },
  { name: 'skill', aliases: [], description: 'Skill laden' },
  { name: 'export', aliases: [], description: 'Chat als Datei speichern (Markdown)' },
  { name: 'denken', aliases: ['think'], description: 'Wie viel das Modell nachdenkt' },
  { name: 'lernen', aliases: ['learn'], description: 'Aus Dateien lernen (ohne Pfad: auswählen)' },
  { name: 'stichwoerter', zeigen: 'stichwörter', aliases: ['stichwörter', 'keywords', 'hilfe'], description: 'Wörter, die Forge in deinen Nachrichten erkennt' },
  { name: 'init', aliases: [], description: 'FORGE.md für dieses Projekt vorschlagen lassen' },
  // Welle 18: gespeicherte Auftraege (Einstellungen → Vorlagen)
  { name: 'vorlage', aliases: ['vorlagen', 'template'], description: 'Gespeicherten Auftrag einfügen' },
  // Welle 53: Hintergrund-Aufgabe (Hauptchat bleibt frei)
  { name: 'bg', aliases: ['hintergrund', 'background'], description: 'Aufgabe im Hintergrund starten, der Chat bleibt frei' },
  // Welle 67: Update-Befehl (laeuft ohne Agent/Modell: prueft Updates und startet die Installation)
  { name: 'update', aliases: ['aktualisieren', 'updaten'], description: 'Nach einem Update suchen und es installieren' }
] as const
