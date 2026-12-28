#!/usr/bin/env bash
# Welle 15 (Pruefung): JVM-Test des nativen Update-Plugins (ForgeUpdatePlugin.java) mit Attrappen der Android-/Capacitor-Klassen.
# Braucht nur ein JDK (javac, java, keytool) - kein Android-SDK, kein Geraet, kein Internet. Aufruf: bash mobile/test-native/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
java_dir="$here/../android/app/src/main/java/de/forge/remote"
plugin="$java_dir/ForgeUpdatePlugin.java"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
# Selbstsigniertes Zertifikat nur fuer den Testserver auf 127.0.0.1 (erfundenes Passwort, wird danach geloescht)
keytool -genkeypair -alias test -keyalg RSA -keysize 2048 -storetype PKCS12 -keystore "$work/ks.p12" \
  -storepass erfunden -keypass erfunden -dname "CN=localhost" -validity 2 -ext SAN=ip:127.0.0.1 >/dev/null 2>&1
mkdir -p "$work/classes"
javac -nowarn -d "$work/classes" $(find "$here/stubs" -name '*.java') "$plugin" "$here/ForgeUpdatePluginTest.java" \
  "$java_dir/ForgeZitatPlugin.java" "$java_dir/ForgeWebView.java" "$here/ForgeZitatTest.java" 2>&1 | grep -v '^Note:\|JAVA_TOOL_OPTIONS' || true
test -f "$work/classes/ForgeUpdatePluginTest.class"
# Welle 74: „Zitieren“ in der Auswahl-Leiste (ForgeWebView.java, ForgeZitatPlugin.java)
java -cp "$work/classes" de.forge.remote.ForgeZitatTest
java -cp "$work/classes" ForgeUpdatePluginTest "$work"
