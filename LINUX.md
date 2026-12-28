# Forge unter Linux

Forge läuft unter Linux mit derselben Oberfläche und denselben Regeln wie unter Windows:
nur das lokale Modell über llama-swap (127.0.0.1:8080), nie ein zweiter Modell-Server, keine Cloud-Dienste.
Die Anleitung ist distributionsneutral (Ubuntu/Debian, Fedora, Arch); wo sich Befehle unterscheiden, stehen alle drei da.

Wissenspunkte, Sitzungen, Projekte und Einstellungen zwischen Windows und Linux teilen:
siehe `START.txt`, Abschnitt **„WINDOWS + LINUX GEMEINSAM NUTZEN“** (Einstellungen → System).

---

## 1. Voraussetzungen

| Was | Ubuntu/Debian | Fedora | Arch |
|---|---|---|---|
| git, Compiler (für die Syntaxprüfung von C/C++) | `sudo apt install git build-essential` | `sudo dnf install git gcc-c++ make` | `sudo pacman -S git base-devel` |
| Python 3 + venv (SearXNG, pytest-Projekte) | `sudo apt install python3 python3-venv` | `sudo dnf install python3` | `sudo pacman -S python` |
| Node.js **22** | siehe unten | siehe unten | siehe unten |

Node.js 22 distributionsunabhängig über **nvm** (installiert nur im eigenen Home-Ordner):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# Terminal neu öffnen, dann:
nvm install 22
node -v   # v22.x
```

## 2. Forge holen, bauen, installieren

Forge **getrennt im Linux-Home-Ordner** klonen. Den Windows-Ordner (mit seinem `node_modules`) nicht mitbenutzen:
Electron ist unter Windows und Linux ein anderes Programm.

```bash
git clone https://github.com/void-c0de/Forge.git ~/Forge
cd ~/Forge
npm install
npm run dist:linux
```

Ergebnis in `dist/`:

| Datei | Wofür |
|---|---|
| `forge_<version>_amd64.deb` | Ubuntu/Debian/Mint: `sudo apt install ./dist/forge_*.deb` – mit Startmenü-Eintrag und Sandbox-Profil (Ubuntu 24.04+) |
| `Forge-<version>-x86_64.AppImage` | jede Distribution: `chmod +x` und starten |
| `forge-<version>.tar.gz` | entpacken, `./forge` starten (z. B. Fedora/Arch) |
| `linux-unpacked/forge` | Ordner, direkt startbar |

Beim ersten `dist:linux` lädt electron-builder einmalig zwei Hilfsprogramme (appimagetool, fpm) von GitHub.

**Starten:**
- deb installiert → Startmenü „Forge“ oder `forge` im Terminal.
- sonst → `scripts/start-linux.sh` (nimmt `dist/linux-unpacked/forge`, sonst das neueste AppImage, sonst Start aus dem Quelltext).
- Startmenü-Eintrag ohne deb: `npm run shortcut:linux` (legt `~/.local/share/applications/forge.desktop` an).

**Ubuntu 24.04 und das AppImage:** Ubuntu sperrt per AppArmor die Namensräume, die Chromiums Sandbox braucht.
Das deb bringt ein passendes Profil mit (empfohlen). Für das AppImage setzt `scripts/start-linux.sh` dann automatisch
`--no-sandbox` – Forge lädt nur eigene, lokale Seiten, Links öffnen im normalen Browser.

**Wayland/X11:** Forge läuft nativ unter beiden (rahmenloses Fenster mit eigener Titelleiste, wie unter Windows).
Sollte unter einer exotischen Wayland-Oberfläche etwas klemmen: `scripts/start-linux.sh --ozone-platform=x11`.

## 3. Modell-Server: llama.cpp mit ROCm (AMD-Grafikkarte)

ROCm nennt jede Karte bei einem Kürzel, zum Beispiel **gfx1100**. Den Wert deiner Karte zeigt `rocminfo` (gleich unten) – ihn überall
statt `gfx1100` einsetzen. Andere Hersteller oder keine Lust auf ROCm: Ausweichweg über Vulkan am Ende von 3.2.

### 3.1 ROCm installieren

- **Ubuntu 22.04/24.04:** AMD-Installer von repo.radeon.com, dann `sudo amdgpu-install --usecase=rocm --no-dkms`
- **Fedora 40+:** `sudo dnf install rocm-hip-devel rocblas-devel hipblas-devel rocminfo`
- **Arch:** `sudo pacman -S rocm-hip-sdk rocminfo`

Danach den eigenen Benutzer in die Gruppen `render` und `video` aufnehmen und neu anmelden:

```bash
sudo usermod -aG render,video "$USER"
rocminfo | grep gfx      # zeigt das Kürzel, z. B. gfx1100
```

### 3.2 llama.cpp bauen

```bash
git clone https://github.com/ggml-org/llama.cpp.git ~/llama.cpp
cd ~/llama.cpp
HIPCXX="$(hipconfig -l)/clang" HIP_PATH="$(hipconfig -R)" \
  cmake -S . -B build -DGGML_HIP=ON -DAMDGPU_TARGETS=gfx1100 -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release -j"$(nproc)"
ls build/bin/llama-server
```

**Nur falls nötig – `HSA_OVERRIDE_GFX_VERSION`:** Meldet llama-server „no ROCm-capable device“, „invalid device function“
oder fehlen in deiner ROCm-Version Kernel für deine Karte, mit dem Kürzel der nächsten unterstützten Karte derselben Reihe bauen und
`HSA_OVERRIDE_GFX_VERSION` passend setzen (gfx1100 = `11.0.0`, siehe `env:` im Beispiel unten). Läuft es ohne, weglassen.

Ausweichweg ohne ROCm: Vulkan-Build (`-DGGML_VULKAN=ON` statt `-DGGML_HIP=ON`, Paket `vulkan-devel`/`libvulkan-dev`
+ `glslc`), etwas langsamer, aber ohne ROCm-Installation.

### 3.3 llama-swap

Forge erwartet llama-swap standardmäßig unter `~/llama-swap/llama-swap` und die Modell-Liste unter
`~/llama-swap/config.yaml` (andere Orte: Einstellungen → Modell; liegt `llama-swap` im `PATH`, findet Forge es auch dort).

```bash
mkdir -p ~/llama-swap && cd ~/llama-swap
# Linux-Version (linux_amd64) von https://github.com/mostlygeek/llama-swap/releases herunterladen und entpacken
chmod +x llama-swap
```

Beispiel `~/llama-swap/config.yaml` – Standardmodell ist das **abliterierte Qwen3.8-27B** (`Qwen3.8-27B-lokal`),
unter Windows wie unter Linux mit denselben Angaben (nur die Pfade sind andere):

```yaml
models:
  "Qwen3.8-27B-lokal":
    cmd: >
      /home/DEINNAME/llama.cpp/build/bin/llama-server
      --host 127.0.0.1 --port ${PORT}
      -m /mnt/modelle/Qwen3.8-27B-abliterated-Q4_K_M.gguf
      -ngl 99 -c 98304 --parallel 1
      --cache-ram 8192
      -fa on --cache-type-k q8_0 --cache-type-v q4_0
      --jinja --chat-template-file /mnt/modelle/qwen3.8-template.jinja
    # nur falls nötig (siehe 3.2):
    # env:
    #   - "HSA_OVERRIDE_GFX_VERSION=11.0.0"
```

Tipp Dual-Boot: Die GGUF-Dateien nicht doppelt herunterladen – die Windows-Partition mit den Modellen einbinden
(siehe `START.txt`, Schritt 2 „Partition dauerhaft einbinden“) und `-m` dorthin zeigen lassen.

Forge startet llama-swap selbst, sobald du die erste Nachricht schickst (Einstellungen → Modell → „Server automatisch
starten“) – aber **nur**, wenn kein anderer `llama-server`/`llama-swap` läuft (Forge prüft das über `/proc`).
Beim Beenden stoppt Forge den eigenen llama-swap samt seiner llama-server-Prozesse. Logs: `<Datenordner>/logs/`.

Prüfen von Hand (ohne Forge, nur wenn Forge nicht läuft):

```bash
~/llama-swap/llama-swap -config ~/llama-swap/config.yaml -listen 127.0.0.1:8080
curl -s http://127.0.0.1:8080/v1/models
```

## 4. SearXNG (lokale Websuche, ohne Docker)

```bash
mkdir -p ~/searxng && cd ~/searxng
python3 -m venv venv
git clone https://github.com/searxng/searxng.git src
venv/bin/pip install -U pip setuptools wheel pyyaml msgspec
venv/bin/pip install --use-pep517 --no-build-isolation -e src
cp src/searx/settings.yml settings.yml
```

In `~/searxng/settings.yml` anpassen:

```yaml
server:
  port: 8888
  bind_address: "127.0.0.1"
  secret_key: "irgendein-langer-zufallstext"
search:
  formats:
    - html
    - json        # Forge fragt im JSON-Format
```

Forge startet SearXNG dann automatisch mit (`venv/bin/python -m searx.webapp` mit `SEARXNG_SETTINGS_PATH=~/searxng/settings.yml`;
liegt dort ein eigenes `run_searxng.py`, wird stattdessen das gestartet). Anderer Ordner oder Abschalten:
Einstellungen → Wissen & Werkzeuge → „SearXNG-Ordner“ / „SearXNG automatisch starten“. Fehlt SearXNG, meldet Forge das nur einmal im Log.

## 4b. Ruckeln unter Linux (Modell und Oberfläche auf derselben Grafikkarte)

Belegt das Modell fast den ganzen Speicher der großen Karte, verdrängt jedes Bild, das Forge zeichnet,
Teile des Modells – der Desktop ruckelt, der Kernel meldet `pin failed`. Forge tut dagegen:

- **Oberfläche auf der iGPU:** Hat der Rechner zwei Grafikchips (eine große Karte und die Prozessor-Grafik,
  z. B. `renderD128` und `renderD129`), startet Forge Chromium mit `render-node-override` auf dem Knoten mit dem kleinsten VRAM. Einstellungen →
  Aussehen → „Oberfläche auf iGPU rendern (Linux)“ (Standard an, wirkt nach Neustart). Das Protokoll zeigt
  `[gpu] Oberflaeche rendert auf /dev/dri/renderD129 …`.
- **Effekte pausieren**, solange das Modell rechnet (Glut im Willkommensbildschirm, Wissensgalaxie); die Galaxie gibt beim
  Schließen ihren WebGL-Kontext ganz frei.
- **Bildrate begrenzt:** höchstens 30 fps (Galaxie beim Drehen/Zoomen 60) statt der Monitorfrequenz („Effekte auf 30 fps begrenzen“).

Prüfen (während das Modell antwortet):

```bash
journalctl -k --since "10 min ago" | grep "pin failed"   # sollte leer bleiben
nvtop        # oder: radeontop -b <Bus-ID>  - VRAM der dGPU stabil, Forge auf der iGPU
```

`chrome://gpu` ist dafür nicht nötig.

## 5. Was unter Linux anders ist

- `run_command` und `verify` laufen in **bash** (Login-Shell, damit `PATH`-Ergänzungen aus `~/.profile` gelten), nicht in `cmd.exe`.
  Abbruch und Zeitlimit beenden den ganzen Befehl samt Unterprozessen.
- Pfade mit `/`, **Groß-/Kleinschreibung zählt** (`Main.cpp` ≠ `main.cpp`).
- Automatischer Prüfbefehl für Python-Projekte: `python3 -m pytest -q` bzw. das venv des Projekts (`.venv/bin/python`).
- Syntaxprüfung C/C++: g++, ersatzweise clang++.
- Fernzugriff (Android-App): wie unter Windows; ist eine Firewall aktiv, den Port nur fürs Heimnetz freigeben
  (`ufw` bzw. `firewall-cmd`, Befehle stehen in Einstellungen → System).
- Daten liegen standardmäßig unter `~/.config/Forge` (Windows: `%APPDATA%\Forge`); gemeinsamer Ordner: Einstellungen → System.

## 6. Entwickeln unter Linux

```bash
npm run typecheck
xvfb-run -a npx vitest run     # ohne Bildschirm (z. B. im Container); mit Desktop reicht npx vitest run
npm run build
npm run dist:linux
```

Der Ende-zu-Ende-Test lässt sich auch gegen das fertige Paket fahren:
`FORGE_E2E_BIN=$PWD/dist/linux-unpacked/forge npx vitest run test/e2e-electron.test.ts`
(AppImage zusätzlich mit `APPIMAGE_EXTRACT_AND_RUN=1`).
