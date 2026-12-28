#!/usr/bin/env bash
# Startmenue-Eintrag fuer Forge anlegen (Gegenstueck zu "npm run shortcut" unter Windows).
# Legt ~/.local/share/applications/forge.desktop und das Icon unter ~/.local/share/icons an.
# Der Eintrag ruft scripts/start-linux.sh auf (nimmt automatisch das neueste gebaute Forge).
# Nicht noetig, wenn Forge per .deb installiert wurde - das bringt seinen eigenen Eintrag mit.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/256x256/apps"
mkdir -p "$APPS" "$ICONS"
cp "$ROOT/build/icon.png" "$ICONS/forge.png"
chmod +x "$ROOT/scripts/start-linux.sh"
cat > "$APPS/forge.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Forge
GenericName=Coding-Agent
Comment=Lokaler Coding-Agent (llama-swap, kein Cloud-Dienst)
Exec="$ROOT/scripts/start-linux.sh" %U
Path=$ROOT
Icon=forge
Terminal=false
Categories=Development;
StartupWMClass=forge
StartupNotify=true
DESK
chmod +x "$APPS/forge.desktop"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "Startmenue-Eintrag angelegt: $APPS/forge.desktop -> $ROOT/scripts/start-linux.sh"
