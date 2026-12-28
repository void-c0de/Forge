import type { CapacitorConfig } from '@capacitor/cli'

// Forge Fernsteuerung. ws:// im Heimnetz/VPN muss aus der WebView erlaubt sein:
// androidScheme 'http' vermeidet "Mixed Content" (https-Seite -> ws://), cleartext erlaubt unverschluesselte Verbindungen.
const config: CapacitorConfig = {
  appId: 'de.forge.remote',
  appName: 'Forge',
  webDir: 'dist',
  backgroundColor: '#0d0d0c',
  server: {
    androidScheme: 'http',
    cleartext: true
  },
  android: {
    allowMixedContent: true,
    // Android 15 (targetSdk 35) erzwingt Edge-to-Edge: WebView sonst unter Status-/Navigationsleiste -> Inhalt abgeschnitten.
    // Wir schalten Edge-to-Edge im Theme ab (res/values-v35/styles.xml, windowOptOutEdgeToEdgeEnforcement), damit
    // adjustResize die Tastatur beruecksichtigt. 'auto' erkennt das Opt-out; nur falls es fehlt, setzt es Raender.
    adjustMarginsForEdgeToEdge: 'auto',
    backgroundColor: '#0d0d0c'
  },
  plugins: {
    LocalNotifications: { iconColor: '#c2461c' },
    StatusBar: { backgroundColor: '#0d0d0c', style: 'DARK', overlaysWebView: false }
  }
}

export default config
