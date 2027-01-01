#!/bin/sh
# Alle Modelle nacheinander messen (nie gleichzeitig, sonst stimmen die Zeiten nicht).
S="$1"
for m in parakeet turbo qwen small; do
  echo "== $m $(date +%T) Last: $(cut -d' ' -f1-3 /proc/loadavg)"
  node "$S/skripte/mess.cjs" "$S" "$m" 4 > "$S/mess/$m.log" 2>&1
  tail -1 "$S/mess/$m.log" | cut -c1-300
done
echo FERTIG
