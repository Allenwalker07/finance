#!/usr/bin/env bash
# Deliverable 9 performance check against the 10,000-row timing database (perf.db, never the real one).
# Usage: ./scripts/perf.sh sim|device [UDID]
#   sim:    the booted iPhone Simulator (or UDID); the Release build must already be installed.
#   device: the connected iPhone (unlocked); the Release build from build-ios.sh must be installed.
#
# Run 1 creates perf.db (10,000 rows) and warms up. Run 2 is the measured cold start: the Mac notes the
# launch time and the app notes when Home could first take a tap. Results: build/perf-<target>.json.
# Afterwards the app is relaunched normally, back on the real data.
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET="${1:?usage: perf.sh sim|device [UDID]}"
APP=com.allenc.finance
OUT="build/perf-$TARGET.json"
mkdir -p build
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [ "$TARGET" = sim ]; then
  DEVICE="${2:-booted}"
  launch() { xcrun simctl launch --terminate-running-process "$DEVICE" "$APP" "$@" >/dev/null; }
  fetch() { cp "$(xcrun simctl get_app_container "$DEVICE" "$APP" data)/Documents/perf-check.json" "$1" 2>/dev/null; }
  stop() { xcrun simctl terminate "$DEVICE" "$APP" >/dev/null 2>&1 || true; }
else
  DEVICE="${2:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && (/available/ || /connected/) { for (i = 1; i <= NF; i++) if ($i == "(UDID)") print $(i-1) }' | head -1)}"
  [ -n "$DEVICE" ] || { echo "No paired iPhone found. Connect and unlock it." >&2; exit 1; }
  # `--` stops devicectl reading the app's arguments (-FinanceDataSet …) as its own options.
  launch() { xcrun devicectl device process launch --device "$DEVICE" --terminate-existing "$APP" -- "$@" >/dev/null; }
  fetch() {
    xcrun devicectl device copy from --device "$DEVICE" --domain-type appDataContainer --domain-identifier "$APP" \
      --source Documents/perf-check.json --destination "$1" >/dev/null 2>&1
  }
  stop() { launch; } # devicectl has no plain terminate by bundle id; relaunching normally ends the timing run
fi

now_ms() { python3 -c 'import time; print(int(time.time() * 1000))'; }

# Waits for a perf-check.json written after $1 (ms since 1970).
wait_result() {
  for _ in $(seq 1 90); do
    if fetch "$TMP/r.json" && python3 -c "import json,sys; d=json.load(open('$TMP/r.json')); sys.exit(0 if d['startup']['homeReady'] and d['startup']['jsStart'] >= $1 and d['lines'] else 1)" 2>/dev/null; then
      return 0
    fi
    sleep 4
  done
  echo "No results after 6 minutes. Is the phone unlocked and the app installed?" >&2
  return 1
}

echo "Run 1: creating the timing database and warming up…"
T1=$(now_ms)
launch -FinanceDataSet perf -FinanceAutoPerf 1
wait_result "$T1"

echo "Run 2: cold start and the measured run…"
stop
sleep 3
T2=$(now_ms)
launch -FinanceDataSet perf -FinanceAutoPerf 1
wait_result "$T2"
stop # back to the real data

python3 - "$TMP/r.json" "$T2" "$OUT" <<'EOF'
import json, sys
r = json.load(open(sys.argv[1]))
launched = int(sys.argv[2])
cold = r["startup"]["homeReady"] - launched
r["coldStartMs"] = cold
r["lines"].insert(0, {"name": "Cold start → Home ready (Mac clock to phone clock)", "ms": cold, "target": 1500,
                     "detail": f'launch→bundle {r["startup"]["jsStart"] - launched} ms, bundle→layout {r["startup"]["layoutStart"] - r["startup"]["jsStart"]} ms, layout→Home {r["startup"]["homeReady"] - r["startup"]["layoutStart"]} ms'})
json.dump(r, open(sys.argv[3], "w"), indent=2)
print(f'{r["transactions"]} transactions, {r["device"].get("systemName", "")} {r["device"].get("osVersion", r["device"].get("version", ""))}')
ok = True
for l in r["lines"]:
    t = l.get("target")
    mark = "·" if t is None else ("✓" if l["ms"] <= t else "✗")
    ok &= mark != "✗"
    print(f'{mark} {l["name"]:<44} {l["ms"]:>8} {l.get("unit", "ms")}' + (f' / {round(t)}' if t else '') + (f'   {l["detail"]}' if l.get("detail") else ''))
if r.get("error"): print("Error:", r["error"]); ok = False
print("All targets met" if ok else "Some targets missed")
EOF
echo "Saved $OUT"
