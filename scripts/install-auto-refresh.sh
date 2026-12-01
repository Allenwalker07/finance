#!/bin/bash
# Sets up the hourly automatic re-sign (scripts/auto-refresh.sh). Run once from Terminal.
#   ./scripts/install-auto-refresh.sh             install, or update after moving the project
#   ./scripts/install-auto-refresh.sh --remove    stop it and remove the helper
#
# macOS doesn't let background jobs read ~/Desktop, so the job runs inside a tiny AppleScript app,
# "Finance Refresh", which asks once for Desktop access. Logs: ~/Library/Logs/FinanceRefresh.log
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT="$(pwd)"
LABEL=com.allenc.finance.refresh
STATE="$HOME/Library/Application Support/FinanceRefresh"
APP="$STATE/Finance Refresh.app"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/FinanceRefresh.log"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "--remove" ]; then
  rm -rf "$APP" "$PLIST"
  echo "Automatic renewal removed. Renew by hand with ./scripts/build-ios.sh"
  exit 0
fi

mkdir -p "$STATE" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
rm -rf "$APP"
osacompile -o "$APP" -e "do shell script \"/bin/bash \" & quoted form of \"$PROJECT/scripts/auto-refresh.sh\" & \" >> \" & quoted form of \"$LOG\" & \" 2>&1; exit 0\""
plutil -replace LSUIElement -bool true "$APP/Contents/Info.plist" # no Dock icon
plutil -replace CFBundleIdentifier -string "$LABEL" "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" >/dev/null 2>&1

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/applet</string></array>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed: checks every hour, renews within 2 days of expiry. If macOS asks whether"
echo "\"Finance Refresh\" may access your Desktop folder, click Allow."
