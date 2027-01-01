#!/bin/sh
# Sprach-Erkennung fuer den Mikro-Knopf: Messung nachstellen (Welle 96, Vorarbeit).
# Alles laeuft in einem Arbeitsordner AUSSERHALB des Repositorys: sh ablauf.sh <arbeitsordner>
# Es werden nur oeffentliche Testsaetze (FLEURS, CC-BY-4.0) und kuenstliche Stimmen benutzt, keine echten Privatstimmen.
# Braucht: node, npm, curl, ffmpeg. Laedt rund 3,5 GB (alle vier Vergleichsmodelle).
set -e
S="$1"; HIER="$(cd "$(dirname "$0")" && pwd)"; HF=https://huggingface.co
[ -n "$S" ] || { echo "Aufruf: sh ablauf.sh <arbeitsordner>"; exit 1; }
hol() { mkdir -p "$(dirname "$2")"; [ -s "$2" ] || curl -sSL --retry 3 -o "$2" "$1"; }
mkdir -p "$S/npm" "$S/npm-tts" "$S/npm-wasm" "$S/mess" "$S/fleurs/roh"
# Bibliothek (fest genannte Fassungen): 2.0.4 zum Messen, 1.13.8 nur fuer die kuenstliche Stimme (2.x spricht Piper nicht mehr selbst)
(cd "$S/npm" && npm init -y >/dev/null && npm install --ignore-scripts sherpa-onnx-node@2.0.4)
(cd "$S/npm-tts" && npm init -y >/dev/null && npm install --ignore-scripts sherpa-onnx-node@1.13.8)
(cd "$S/npm-wasm" && npm init -y >/dev/null && npm install --ignore-scripts sherpa-onnx@2.0.4)
# Modelle (feste Revisionen)
P=$HF/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0
for f in encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt bpe.vocab; do hol $P/$f "$S/modelle/parakeet/$f"; done
Q=$HF/csukuangfj2/sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/resolve/68818b2313fe77bd06f6a7c5068ff3ef59d02b8a
for f in conv_frontend.onnx encoder.int8.onnx decoder.int8.onnx tokenizer/merges.txt tokenizer/tokenizer_config.json tokenizer/vocab.json; do hol $Q/$f "$S/modelle/qwen/$f"; done
T=$HF/csukuangfj/sherpa-onnx-whisper-turbo/resolve/2ca6ff69fc878651b770880507669577ac41c2ff
for f in turbo-encoder.int8.onnx turbo-decoder.int8.onnx turbo-tokens.txt; do hol $T/$f "$S/modelle/turbo/$f"; done
K=$HF/csukuangfj/sherpa-onnx-whisper-small/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309
for f in small-encoder.int8.onnx small-decoder.int8.onnx small-tokens.txt; do hol $K/$f "$S/modelle/small/$f"; done
hol $HF/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx "$S/modelle/vad/silero_vad.onnx"
# Testmaterial: FLEURS (nur der Anfang des Archivs, rund 65 Aufnahmen) und zwei Piper-Stimmen
F=$HF/datasets/google/fleurs/resolve/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/de_de
hol $F/dev.tsv "$S/fleurs/dev.tsv"
[ -d "$S/fleurs/roh/dev" ] || (curl -sSL $F/audio/dev.tar.gz | head -c 40000000 | tar xz -C "$S/fleurs/roh" 2>/dev/null || true)
V=$HF/csukuangfj/vits-piper-de_DE-thorsten-medium
curl -sS "$HF/api/models/csukuangfj/vits-piper-de_DE-thorsten-medium/tree/main?recursive=1" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const f of JSON.parse(s))if(f.type==='file'&&(f.path.startsWith('espeak-ng-data/')||/\.onnx$|tokens\.txt$/.test(f.path)))console.log(f.path)})" | while read -r f; do hol "$V/resolve/main/$f" "$S/tts/thorsten/$f"; done
W=$HF/csukuangfj/vits-piper-de_DE-kerstin-low/resolve/7bc6590b34162daac7af36a49817c5ac9799eced
for f in de_DE-kerstin-low.onnx tokens.txt; do hol $W/$f "$S/tts/kerstin/$f"; done
# Sprechen, Material bauen, messen (nacheinander), auswerten
node "$HIER/tts.cjs" "$S" 2>/dev/null
node "$HIER/material.cjs" "$S"
mkdir -p "$S/skripte" && cp "$HIER"/*.cjs "$HIER"/*.json "$HIER"/*.txt "$S/skripte/"
sh "$HIER/alle.sh" "$S"
node "$HIER/mess.cjs" "$S" parakeet 4 code,lang hotwords 2>/dev/null
node "$HIER/mess-wasm.cjs" "$S" 2>/dev/null
node "$HIER/auswertung.cjs" "$S" "$S"/mess/parakeet-k4.json "$S"/mess/turbo-k4.json "$S"/mess/qwen-k4.json "$S"/mess/small-k4.json
