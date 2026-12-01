#!/bin/bash
# Re-signs the app on the iPhone before the free Apple ID's 7-day profile runs out. Run every hour by
# the "Finance Refresh" helper (scripts/install-auto-refresh.sh); does nothing unless the installed
# build expires within REFRESH_BEFORE_HOURS and the phone is reachable (cable or same Wi-Fi).
# The app is installed over the top, so its data is kept. It never deletes the app.
#
#   scripts/auto-refresh.sh            normal hourly check
#   scripts/auto-refresh.sh --force    renew now if the phone is reachable
#   scripts/auto-refresh.sh --status   print the recorded expiry and exit
set -uo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$(dirname "$0")/.." || exit 1

STATE="$HOME/Library/Application Support/FinanceRefresh"
EXPIRES_FILE="$STATE/expires"       # epoch seconds when the installed profile expires
NOTIFIED_FILE="$STATE/last-warning" # epoch seconds of the last warning, so warnings come once a day
LOCK="$STATE/lock"
REFRESH_BEFORE_HOURS=48
BUNDLE_ID=com.allenc.finance
mkdir -p "$STATE"

# Keep the log small: each renewal adds a few thousand lines of build output.
LOGFILE="$HOME/Library/Logs/FinanceRefresh.log"
if [ -f "$LOGFILE" ] && [ "$(stat -f %z "$LOGFILE")" -gt 2000000 ]; then
  tail -n 6000 "$LOGFILE" >"$LOGFILE.tmp" && cat "$LOGFILE.tmp" >"$LOGFILE" && rm -f "$LOGFILE.tmp"
fi

now=$(date +%s)
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
notify() { osascript -e "display notification \"$2\" with title \"$1\"" >/dev/null 2>&1 || true; }
warn_daily() {
  local last=0
  [ -f "$NOTIFIED_FILE" ] && last=$(cat "$NOTIFIED_FILE")
  if [ $((now - last)) -ge 86400 ]; then
    notify "$1" "$2"
    echo "$now" >"$NOTIFIED_FILE"
  fi
}
fmt() { date -r "$1" '+%a %-d %b, %H:%M'; }

expires=0
[ -f "$EXPIRES_FILE" ] && expires=$(cat "$EXPIRES_FILE")

if [ "${1:-}" = "--status" ]; then
  if [ "$expires" -gt 0 ]; then echo "Installed build expires $(fmt "$expires")"; else echo "No renewal recorded yet"; fi
  exit 0
fi

left=$((expires - now))
if [ "${1:-}" != "--force" ] && [ "$left" -gt $((REFRESH_BEFORE_HOURS * 3600)) ]; then
  exit 0 # not due: stay silent
fi

# One run at a time; a lock older than two hours is left over from a crash.
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ $((now - $(stat -f %m "$LOCK"))) -lt 7200 ]; then exit 0; fi
  rm -rf "$LOCK" && mkdir "$LOCK"
fi
trap 'rm -rf "$LOCK"' EXIT

# The paired physical iPhone, if it can be reached right now.
JSON="$STATE/devices.json"
xcrun devicectl list devices --json-output "$JSON" >/dev/null 2>&1
DEVICE=$(/usr/bin/python3 -I -c '
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    if d.get("hardwareProperties", {}).get("reality") == "physical" and d.get("connectionProperties", {}).get("pairingState") == "paired":
        print(d["hardwareProperties"]["udid"]); break
' "$JSON" 2>/dev/null)
if [ -z "$DEVICE" ] || ! xcrun devicectl device info details --device "$DEVICE" --timeout 20 >/dev/null 2>&1; then
  log "due (expires $( [ "$expires" -gt 0 ] && fmt "$expires" || echo unknown)) but the iPhone isn't reachable"
  if [ "$expires" -gt 0 ] && [ "$left" -lt 86400 ]; then
    warn_daily "Finance needs your iPhone" "The app stops opening $(fmt "$expires"). Bring the phone near the Mac, on the same Wi-Fi, unlocked."
  fi
  exit 0
fi

log "renewing on $DEVICE"
# Xcode reuses its cached profile until that expires, so a renewal would install the same expiry date.
# Move this app's cached profiles aside; -allowProvisioningUpdates then fetches a fresh 7-day one.
PROFILES="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$STATE/old-profiles"
for f in "$PROFILES"/*.mobileprovision; do
  [ -f "$f" ] || continue
  app_id=$(security cms -D -i "$f" 2>/dev/null | plutil -extract Entitlements.application-identifier raw -o - - 2>/dev/null)
  case "$app_id" in *".$BUNDLE_ID") mv "$f" "$STATE/old-profiles/" && log "set aside cached profile $(basename "$f")" ;; esac
done
ls -t "$STATE/old-profiles"/*.mobileprovision 2>/dev/null | tail -n +6 | while read -r old; do rm -f "$old"; done
if FINANCE_NO_LAUNCH=1 ./scripts/build-ios.sh "$DEVICE"; then
  profile=build/ios/Build/Products/Release-iphoneos/Finance.app/embedded.mobileprovision
  exp=$(security cms -D -i "$profile" 2>/dev/null | plutil -extract ExpirationDate raw -o - - 2>/dev/null)
  epoch=$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$exp" +%s 2>/dev/null || echo $((now + 6 * 86400)))
  echo "$epoch" >"$EXPIRES_FILE"
  rm -f "$NOTIFIED_FILE"
  log "renewed; expires $(fmt "$epoch")"
  notify "Finance renewed" "Works until $(fmt "$epoch"). Your data is unchanged."
else
  log "renewal FAILED (see above)"
  warn_daily "Finance renewal failed" "Open ~/Library/Logs/FinanceRefresh.log, or run ./scripts/build-ios.sh"
  exit 1
fi
