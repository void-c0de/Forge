#!/usr/bin/env bash
# Forge unter Linux: KI-Modell einrichten (llama.cpp mit Vulkan + llama-swap) - ein Befehl, keine Vorkenntnisse noetig.
# Vulkan statt ROCm: laeuft auf AMD-, Intel- und NVIDIA-Karten ohne eigene Treiberinstallation (Mesa ist bei Ubuntu dabei).
# Ergebnis: ~/llama-swap/llama-swap + ~/llama-swap/config.yaml (genau die Pfade, die Forge unter Linux erwartet).
# Aufruf: bash setup-linux-llm.sh [Pfad/zur/modell.gguf] [Pfad/zur/vorlage.jinja]
#   ohne Pfad wird auf allen eingebundenen Laufwerken gesucht. Chat-Vorlage ohne Angabe: die aus der bisherigen config.yaml, sonst eine
#   chat_template*.jinja in der Naehe des Modells, sonst gilt die im Modell - das Skript sagt, welche es nimmt.
#   Andere Grafikkarte: GERAET=Vulkan1 bash setup-linux-llm.sh
set -euo pipefail

DIR="$HOME/llama-swap"
MODEL_NAME="Qwen3.8-27B-lokal"
say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mFehler: %s\033[0m\n' "$*"; exit 1; }

# $1 = Liste von llama-server ("Vulkan0: Name (16384 MiB, ...)"), $2 = Namen der eigenstaendigen Karten, je Zeile einer.
# Eigenstaendige Karte vor Prozessor-Grafik (die meldet oft den halben Arbeitsspeicher als ihren), darunter die mit dem meisten Speicher.
waehle_karte() {
  awk -v karten="$2" '
    BEGIN { n = split(karten, k, "\n") }
    match($0, /Vulkan[0-9]+/) && !/llvmpipe/ {
      dev = substr($0, RSTART, RLENGTH); mib = 0; echt = 0
      if (match($0, /[0-9]+ MiB/)) mib = substr($0, RSTART, RLENGTH) + 0
      for (i = 1; i <= n; i++) if (k[i] != "" && index($0, k[i])) echt = 1
      wert = echt * 1e9 + mib + 1
      if (wert > best) { best = wert; wahl = dev }
    }
    END { if (wahl != "") print wahl }' <<< "$1"
}

# Chat-Vorlage ohne Angabe finden. $1 = bisherige config.yaml, $2 = Modell-Datei. Mehrere in der Naehe: die mit "agent" im Namen (fuer
# Werkzeuge gemacht), sonst keine - raten waere hier falsch.
finde_vorlage() {
  local alt funde treffer
  alt=$(grep -oE -- '--chat-template-file +("[^"]+"|[^ ]+)' "$1" 2>/dev/null | head -n1 | sed -E 's/^--chat-template-file +//; s/^"(.*)"$/\1/' || true)
  if [ -n "$alt" ] && [ -f "$alt" ]; then echo "$alt"; return; fi
  funde=$(find "$(dirname "$2")" "$(dirname "$(dirname "$2")")" -maxdepth 3 -type f -iname 'chat_template*.jinja' 2>/dev/null | sort -u || true)
  treffer=$(grep -i 'agent[^/]*$' <<< "$funde" | head -n1 || true)
  if [ -n "$treffer" ]; then echo "$treffer"
  elif [ -n "$funde" ] && [ "$(wc -l <<< "$funde")" -eq 1 ]; then echo "$funde"
  elif [ -n "$funde" ]; then printf 'Mehrere Chat-Vorlagen gefunden, keine genommen. Eine als zweite Angabe nennen:\n%s\n' "$funde" >&2; fi
}

say "Benoetigte Pakete installieren (fragt nach deinem Passwort)"
sudo apt-get update -qq
sudo apt-get install -y curl unzip tar libvulkan1 mesa-vulkan-drivers vulkan-tools libgomp1 >/dev/null

mkdir -p "$DIR"
cd "$DIR"

latest_asset() { # $1 = repo, $2 = Muster im Dateinamen
  curl -fsSL "https://api.github.com/repos/$1/releases/latest" | grep -o '"browser_download_url": *"[^"]*"' | cut -d'"' -f4 | grep -E "$2" | head -n1
}

say "llama.cpp (Vulkan) herunterladen"
URL=$(latest_asset ggml-org/llama.cpp 'bin-ubuntu-vulkan-x64\.(zip|tar\.gz)$') || true
[ -n "${URL:-}" ] || die "llama.cpp-Download nicht gefunden (Internet?)"
rm -rf llama.cpp && mkdir llama.cpp
curl -fL --progress-bar "$URL" -o llama.cpp.pkg
case "$URL" in *.zip) unzip -q llama.cpp.pkg -d llama.cpp ;; *) tar -xzf llama.cpp.pkg -C llama.cpp ;; esac
rm -f llama.cpp.pkg
SERVER=$(find "$DIR/llama.cpp" -type f -name llama-server | head -n1)
[ -n "$SERVER" ] || die "llama-server nicht im Download gefunden"
chmod +x "$SERVER"
LIBDIR=$(dirname "$SERVER")

say "llama-swap herunterladen"
URL=$(latest_asset mostlygeek/llama-swap 'linux_amd64\.tar\.gz$') || true
[ -n "${URL:-}" ] || die "llama-swap-Download nicht gefunden"
curl -fL --progress-bar "$URL" | tar -xz -C "$DIR" llama-swap
chmod +x "$DIR/llama-swap"

say "Grafikkarte waehlen (die eigenstaendige Karte, nicht die Prozessor-Grafik)"
DEVICES=$(LD_LIBRARY_PATH="$LIBDIR" "$SERVER" --list-devices 2>&1 || true)
echo "$DEVICES"
KARTEN=$(vulkaninfo --summary 2>/dev/null | awk '/deviceType/ { t = $0 } /deviceName/ { sub(/.*= */, ""); if (t ~ /DISCRETE/) print }' || true)
DEV="${GERAET:-$(waehle_karte "$DEVICES" "$KARTEN")}"
[ -n "$DEV" ] || die "Keine Vulkan-Grafikkarte gefunden (Liste oben)."
echo "Benutze: $DEV (anders? GERAET=Vulkan1 davor setzen)"

say "Modell-Datei suchen"
GGUF="${1:-}"
if [ -z "$GGUF" ]; then
  GGUF=$(find /media /mnt "$HOME" -xdev -iname '*.gguf' -size +5G 2>/dev/null | grep -iE 'qwen.*3\.?8.*27' | grep -viE 'mmproj|draft|mtp' | head -n1 || true)
  [ -n "$GGUF" ] || GGUF=$(find /media /mnt -iname '*.gguf' -size +5G 2>/dev/null | grep -iE 'qwen.*3\.?8.*27' | grep -viE 'mmproj|draft|mtp' | head -n1 || true)
fi
[ -n "$GGUF" ] && [ -f "$GGUF" ] || die "Modell nicht gefunden. Pfad angeben: bash setup-linux-llm.sh /pfad/zur/modell.gguf (liegt es auf einem anderen Laufwerk, dieses erst im Dateimanager oeffnen)."
echo "Modell: $GGUF"
TEMPLATE="${2:-$(finde_vorlage config.yaml "$GGUF")}"
TPL_ARG=""
[ -z "$TEMPLATE" ] || [ -f "$TEMPLATE" ] || die "Chat-Vorlage nicht gefunden: $TEMPLATE"
if [ -n "$TEMPLATE" ]; then TPL_ARG="--chat-template-file \"$TEMPLATE\""; echo "Chat-Vorlage: $TEMPLATE"
else echo "Keine eigene Chat-Vorlage, es gilt die im Modell."; fi

say "config.yaml schreiben"
[ -f config.yaml ] && cp config.yaml "config.yaml.bak-$(date +%Y%m%d-%H%M%S)"
cat > config.yaml <<EOF
# Von scripts/setup-linux-llm.sh erzeugt. Ein Modell, Vulkan auf $DEV.
healthCheckTimeout: 600
models:
  "$MODEL_NAME":
    env:
      - "LD_LIBRARY_PATH=$LIBDIR"
    cmd: |
      "$SERVER" --port \${PORT} --host 127.0.0.1
      -m "$GGUF" --device $DEV -ngl 99 --jinja $TPL_ARG
      -c 98304 -ctk q8_0 -ctv q4_0 -fa on
      --parallel 1 --slot-prompt-similarity 0.5 --cache-ram 16384 --cache-reuse 256 -ub 1024
EOF
cat config.yaml

say "Kurztest: llama-swap starten"
"$DIR/llama-swap" --config "$DIR/config.yaml" --listen 127.0.0.1:8080 >/tmp/llama-swap-test.log 2>&1 &
PID=$!
sleep 3
if curl -fsS http://127.0.0.1:8080/v1/models >/dev/null; then
  echo "llama-swap laeuft und kennt das Modell $MODEL_NAME."
else
  echo "llama-swap antwortet nicht. Log: /tmp/llama-swap-test.log"
fi
kill $PID 2>/dev/null || true

say "Fertig! Starte jetzt Forge - es startet llama-swap selbst (Einstellungen > Server: Pfade sind schon richtig)."
