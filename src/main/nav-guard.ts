// Welle 14 Teil 3: Navigation des Hauptfensters begrenzen. Zieht man eine Datei ausserhalb des Eingabefelds ins Fenster, wuerde
// Chromium sie als Seite oeffnen (file://...) und Forge verlassen. Erlaubt ist nur die App-Seite selbst (gleiche Adresse ohne #/?).
// Rein, ohne Electron-Import (Test: test/welle14c-main.test.ts).

/** Adresse ohne Anker und Abfrage. */
function base(url: string): string {
  return url.replace(/[#?].*$/, '')
}

/** Darf das Fenster von current nach url navigieren? Nur innerhalb derselben App-Seite (z. B. Neuladen in der Entwicklung). */
export function allowAppNavigation(url: string, current: string): boolean {
  if (!url || !current) return false
  return base(url) === base(current)
}
