# Forge Fernsteuerung (Android-App)

Mit dieser App siehst und steuerst du Forge am PC vom Handy aus – wie Claude Desktop Remote:
Chats, Live-Antworten, Schritte, Freigaben, Rückfragen, Etappen, Hintergrund, Gedächtnis und Einstellungen.
Aufbau, Maße und Bewegungen: `docs/design/DESIGN.md`, Abschnitt „Handy-App“ (Vorlage zum Anfassen: `docs/design/entwurf-handy.html`).
Die App ist ein eigenes Projekt (Vite + React + Capacitor) und gehört **nicht** zum Electron-Build von Forge.

## Voraussetzungen

- Node.js 22, npm
- Für die APK: Android Studio bzw. Android SDK + JDK 21 (Capacitor 7)

## Entwickeln und testen (ohne Handy)

```bash
cd mobile
npm install
npm run dev            # http://127.0.0.1:5173
```

- **Demo-Modus ohne PC:** `http://127.0.0.1:5173/?mock=1` – erfundene Chats, ein Beispiel-Lauf mit Freigabe,
  erfundene Einträge im Gedächtnis. Mit `&screen=chat|bg|mem|set|pair` startest du direkt auf einer Seite, mit `&chat=s4` in einem
  bestimmten Chat, `&funde=1` zeigt gefundene PCs, `&update=1` die Update-Karte.
- `npm test` – Tests für den WebSocket-Client (gegen einen kleinen Testserver) und den Zustands-Reducer
- `npm run build` – Typprüfung + Produktions-Build nach `dist/`

## Fertige APK herunterladen

GitHub Actions (`.github/workflows/android.yml`) baut bei jedem Push auf `master`, der die App betrifft, eine APK. Die aktuelle
liegt im Release **`forge-remote`** (*Releases → Forge Remote → `Forge-Remote.apk`*), ältere in den Releases `forge-remote-b<Nummer>`.

## APK selbst bauen

Voraussetzungen: Node 22, JDK 21, Android SDK (Plattform 35, Build-Tools 35), `ANDROID_HOME` gesetzt.
Das Android-Projekt (`android/`) ist eingecheckt, `npx cap add android` ist **nicht** mehr nötig.
Manifest (ws:// im Heimnetz, Kamera, Benachrichtigungen, Vibration), App-Symbol und dunkler Startbildschirm sind fertig eingerichtet.

```bash
cd mobile
npm ci
npm run build
npx cap sync android
cd android
./gradlew assembleRelease    # Ergebnis: android/app/build/outputs/apk/release/app-release.apk
```

### Signierschlüssel (wichtig für Updates)

Android installiert ein Update nur, wenn es mit **demselben** Schlüssel signiert ist. Der Schlüssel und sein Passwort
werden **nicht** eingecheckt. Lege `android/keystore.properties` an (steht in `.gitignore`, `*.keystore` ebenfalls):

```
storeFile=forge-release.keystore
storePassword=<dein Passwort>
keyAlias=forge
```

Neuen Schlüssel erzeugen (nur einmal, gut aufbewahren):
`keytool -genkeypair -keystore android/forge-release.keystore -alias forge -keyalg RSA -keysize 2048 -validity 36500`.
Alternativ Umgebungsvariablen `FORGE_KEYSTORE_FILE`, `FORGE_KEYSTORE_PASSWORD`, `FORGE_KEY_ALIAS`; in GitHub Actions die
Secrets `FORGE_KEYSTORE_B64` (Schlüsseldatei base64) und `FORGE_KEYSTORE_PASSWORD`. Ohne Schlüssel wird
auf dem eigenen PC mit dem Debug-Schlüssel signiert – dann muss die App vor einem Update deinstalliert werden. Auf GitHub bricht der Bau dann ab.

## Updates in der App (Welle 15)

Ab der Version mit Update-Funktion fragt die App das GitHub-Release `forge-remote` (manifest.json) nach neuen Builds: 15 s nach dem
Start, dann alle 6 Stunden, abschaltbar, ohne Angaben über den Benutzer. Ist das Projekt auf GitHub öffentlich, geht das ohne Zugang. Solange es
privat ist, braucht sie einen Lese-Token (Einstellungen → App-Update, oder am PC Einstellungen → System → „An Handy senden“); ohne ihn sagt sie das
ruhig und fragt nur einmal am Tag. Gibt es einen neueren Build,
steht ganz oben auf der Startseite die Karte „Update ist da“, auch ohne PC und ohne Kopplung: die App lädt die APK in ihren Cache, prüft Größe und sha256 und öffnet den Android-Dialog
„Installieren?“ (eigenes Plugin `ForgeUpdatePlugin.java`, FileProvider, Recht `REQUEST_INSTALL_PACKAGES`). Beim ersten Mal
muss Android der App „Unbekannte Apps installieren“ erlauben – die App springt in die Einstellung. Drüberinstallieren klappt
nur mit demselben Signierschlüssel (siehe oben).

## Installieren

1. `Forge-Remote.apk` aufs Handy laden (z. B. von GitHub im Handy-Browser öffnen oder per USB kopieren).
2. Antippen. Android fragt: „Unbekannte Apps installieren“ – für den Browser bzw. Dateimanager **erlauben**.
3. Installieren, öffnen, beim ersten Start Kamera (QR-Code) und Benachrichtigungen erlauben.
4. Per USB geht es auch: `adb install -r Forge-Remote.apk`.

## Koppeln

1. Am PC in Forge: **Einstellungen → Handy und Updates**, „Zugriff vom Handy“ einschalten.
2. In der App steht der PC unter „Im Heimnetz gefunden“. Antippen: Beide zeigen dieselbe Zahl, am PC „Erlauben“, am Handy „Stimmt“.
   Ersatz: **QR-Code scannen** oder den Link `forge://pair?…` einfügen.
3. Fertig: Die App merkt sich den PC und verbindet sich immer von selbst.

Mehrere PCs: in der App auf die PC-Zeile tippen, „Anderen PC verbinden“. Unter „Weitere PCs“ wechselst du oder trennst einzeln.

Handy und PC müssen im selben Netz sein. Unterwegs verbindest du dich über das **VPN deines Routers** (zum Beispiel WireGuard der FRITZ!Box) –
dann ist das Handy „im Heimnetz“ und die App erreicht den PC wie zu Hause. Der PC lässt standardmäßig nur
private Adressen zu.

**Trennen:** PC-Zeile antippen, „Von diesem PC trennen“ löscht den Schlüssel auf dem Handy. Am PC kannst du unter Fernzugriff ein neues
Token erzeugen – dann werden alle Geräte getrennt.

## Datenschutz

Die App spricht ausschließlich mit deinem PC (ws:// im Heimnetz/VPN). Keine Cloud, keine Telemetrie.
Gespeichert werden auf dem Handy nur die Kopplungen (Adressen, Token, PC-Name), die letzte Chat-Liste (Titel, Ordner, Zustand; nie Nachrichten),
angefangene Texte und die Einstellungen der App. Fotos gehen nur zum eigenen PC und erst beim Senden.

## Aufbau

| Datei | Inhalt |
|---|---|
| `src/lib/client.ts` | WebSocket-Client: Anmeldung, Aufrufe mit Zeitlimit, Ereignisse, automatischer Neuaufbau |
| `src/lib/mock.ts` | Demo-Modus mit erfundenen Daten |
| `src/state/reducer.ts` | reiner Reducer für Lauf-Ereignisse (Vorlage: Desktop-Store) |
| `src/state/store.ts` | Zustand + Aktionen (Sitzungen, Läufe, Freigaben, Status) |
| `src/state/verbindung.ts` | Kopplungen, Suche, Wechsel zwischen PCs |
| `src/state/laufend.ts` | der laufende Text, außerhalb von React (Schreiber und Takt des PCs) |
| `src/lib/stuecke.ts`, `src/state/verlauf.ts` | Verlauf als ruhige Zeilen: ein Satz je Block von Schritten |
| `src/ui/ebenen.ts`, `src/lib/federn.ts` | Wischen zwischen den Seiten und zum Chat, Pille der unteren Leiste |
| `src/ui/*` | Bausteine: Fenster von unten, kleines Fenster, Meldung, großes Bild, Leiste |
| `src/screens/*` | Startseite, Chat, Eingabe, Hintergrund, Gedächtnis, Einstellungen |
| `src/blatt/*` | Inhalte der Fenster: PC, Update, Schritte, Modell, Nutzung, Fotos, Karten |
| `src/styles/tokens.css` | alle Farben, Größen und Radien der App (hell und dunkel, drei Signalfarben) |
| `capacitor.config.ts` | App-ID `de.forge.remote`, Name „Forge“, Klartext-ws erlaubt |

## Fester Schlüssel über GitHub-Secrets (Pflicht für den Bau auf GitHub)

Android nimmt ein Update nur an, wenn es mit demselben Schlüssel signiert ist wie die installierte App. Fehlt eines der beiden Secrets, passt
das Passwort nicht oder ist es ein anderer Schlüssel als bisher, bricht die Aktion „Android-APK“ ab, bevor sie etwas baut oder ersetzt, und sagt, was fehlt.

**Hast du schon einen Schlüssel** (`forge-release.keystore`), **nimm diesen und lege keinen neuen an.** Mit einem neuen
müsstest du die App auf dem Handy löschen und neu verbinden. Setze dann nur die Secrets unten; in der letzten Zeile den Ort deiner Datei eintragen.

Nur wenn es keinen gibt oder er verloren ist, einmalig am PC (PowerShell). Danach trägst du die Kennung des neuen Schlüssels (die lange Zeile
hinter „SHA256“, die `keytool -list -v -keystore forge-release.keystore` zeigt) in `.github/workflows/android.yml` bei `SCHLUESSEL` ein, denn der
Bau nimmt nur diesen einen an:

```powershell
winget install EclipseAdoptium.Temurin.21.JDK
# neues PowerShell-Fenster öffnen
mkdir $HOME\forge-schluessel; cd $HOME\forge-schluessel
keytool -genkeypair -v -keystore forge-release.keystore -alias forge -keyalg RSA -keysize 2048 -validity 36500 -dname "CN=Forge Remote, O=Forge, C=DE"
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\forge-schluessel\forge-release.keystore")) | Set-Clipboard
```

Dann auf GitHub: Repository → Settings → Secrets and variables → Actions → New repository secret:

- `FORGE_KEYSTORE_B64` = Inhalt der Zwischenablage
- `FORGE_KEYSTORE_PASSWORD` = das bei keytool gewählte Passwort

Danach: Actions → „Android-APK“ → „Run workflow“. Die APK liegt anschließend unter Releases → „forge-remote“.
Die Datei `forge-release.keystore` und das Passwort gut aufheben (z. B. Passwortmanager). Ohne sie gehen keine Updates mehr.
