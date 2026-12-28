// Welle 28: Neuigkeiten in der App - dieselbe Logik und dieselben eingebauten Daten wie am PC (src/core/neuigkeiten.ts, ohne
// weitere Importe; NEUIGKEITEN.json wird zur Build-Zeit eingebaut, kein Netz). Gemerkt wird die zuletzt geoeffnete Neuigkeit im
// privaten App-Speicher (Capacitor Preferences, siehe lib/news-store.ts).
export * from '../../../src/core/neuigkeiten'
