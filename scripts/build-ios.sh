#!/usr/bin/env bash
# Release build installed on the connected iPhone (free Apple ID: re-run every 7 days; data is kept).
# Usage: ./scripts/build-ios.sh ["Device UDID"]   (default: the first reachable paired physical iPhone)
# scripts/auto-refresh.sh runs this automatically before the profile expires (install-auto-refresh.sh).
# NEVER delete the app from the phone — that erases its data.
#
# Builds with xcodebuild rather than `expo run:ios` so -allowProvisioningUpdates can replace an expired
# free-account profile. When a new certificate is created, trust it once on the phone:
# Settings › General › VPN & Device Management.
set -euo pipefail
cd "$(dirname "$0")/.."
npm test --silent
npm run typecheck --silent

DEVICE="${1:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && !/unavailable/ && (/available/ || /connected/) { for (i = 1; i <= NF; i++) if ($i == "(UDID)") print $(i-1) }' | head -1)}"
if [ -z "$DEVICE" ]; then
  echo "No paired iPhone found. Connect it (USB or same Wi-Fi), unlock it, and try again." >&2
  exit 1
fi

xcodebuild -workspace ios/Finance.xcworkspace -scheme Finance -configuration Release \
  -destination "id=$DEVICE" -derivedDataPath build/ios -allowProvisioningUpdates -quiet build
xcrun devicectl device install app --device "$DEVICE" build/ios/Build/Products/Release-iphoneos/Finance.app
[ -n "${FINANCE_NO_LAUNCH:-}" ] && exit 0 # automatic renewal: don't pop the app open
xcrun devicectl device process launch --device "$DEVICE" com.allenc.finance \
  || echo "Installed. If it didn't open: unlock the phone, or trust the developer in Settings › General › VPN & Device Management."
