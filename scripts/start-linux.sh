#!/usr/bin/env bash
# Forge unter Linux starten (Gegenstueck zu Forge.lnk unter Windows).
# Reihenfolge: gebautes Programm (dist/linux-unpacked/forge) -> AppImage (dist/Forge-*.AppImage) -> Entwicklungsstart (npm start).
# Startet KEINEN Modellserver - das macht Forge selbst (Einstellungen -> Server), und nur wenn keiner laeuft.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

EXTRA=()
# Chromium-Sandbox: als root nie moeglich; Ubuntu 24.04+ sperrt per AppArmor unprivilegierte Namespaces,
# die das AppImage braucht (es kann kein SUID-chrome-sandbox nutzen). Dann ohne Sandbox starten -
# Forge laedt nur eigene, lokale Seiten; Links oeffnen im normalen Browser.
needs_no_sandbox() {
  [ "$(id -u)" = "0" ] && return 0
  local f=/proc/sys/kernel/apparmor_restrict_unprivileged_userns
  [ -r "$f" ] && [ "$(cat "$f")" = "1" ] && [ "${1:-}" = "appimage" ] && return 0
  return 1
}

if [ -x "$ROOT/dist/linux-unpacked/forge" ]; then
  needs_no_sandbox unpacked && EXTRA+=(--no-sandbox)
  exec "$ROOT/dist/linux-unpacked/forge" "${EXTRA[@]}" "$@"
fi

APPIMAGE="$(ls -1t "$ROOT"/dist/Forge-*.AppImage 2>/dev/null | head -n1 || true)"
if [ -n "$APPIMAGE" ]; then
  chmod +x "$APPIMAGE"
  needs_no_sandbox appimage && EXTRA+=(--no-sandbox)
  exec "$APPIMAGE" "${EXTRA[@]}" "$@"
fi

if [ ! -d "$ROOT/node_modules" ]; then
  echo "node_modules fehlt - zuerst im Forge-Ordner: npm install" >&2
  exit 1
fi
echo "Kein gebautes Forge gefunden (npm run dist:linux) - starte aus dem Quelltext ..."
needs_no_sandbox dev && EXTRA+=(--no-sandbox)
npx electron-vite build
exec npx electron . "${EXTRA[@]}" "$@"
