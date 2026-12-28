/** Kern des Satzes, den der Hauptprozess an einen einzeln abgebrochenen Schritt haengt (core/step-control.ts, STEP_ABORTED). Hier ohne
 *  Import, weil step-control Node-Bausteine benutzt; test/w74-schritte.test.tsx haelt beide gleich. */
export const STEP_ABORTED_TEXT = 'Schritt vom Benutzer abgebrochen'
/** Welle 77: dazu steht das, wenn dabei der ganze Auftrag angehalten wurde (STEP_STOPPED). */
export const STEP_STOPPED_TEXT = 'er hat den Auftrag gestoppt'
/** Anfang des Satzes, den ein Schritt nach „Nein“ in der Ordner-Frage bekommt (core/tools/ordner-frage.ts). Auch das steht unter Test. */
export const ORDNER_NEIN_TEXT = 'Der Benutzer möchte nicht, dass Forge in den Ordner „'
