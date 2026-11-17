# Installing on iPhone (free Apple ID)

**J5. How to install and test on the iPhone (₹0):**
1. Install **Xcode** from the Mac App Store (free, about 15 GB, roughly an hour). Open it once, then sign in with your Apple ID under Settings › Accounts. This creates a free "Personal Team".
2. On the iPhone, turn on Settings › Privacy & Security › **Developer Mode** (requires a restart).
3. Day-to-day development runs in the **iOS Simulator** (free, no signing, fast reload).
4. To install on the phone:
   - Connect it by USB and trust the computer.
   - Run `./scripts/build-ios.sh`, which runs `npx expo run:ios --device --configuration Release`.
   - The first time, go to iPhone Settings › General › VPN & Device Management and trust your developer certificate.
   - The release build bundles everything, so the phone does not need the Mac afterwards.
5. **Every 7 days**, re-run step 4 (USB, or Wi-Fi once paired in Xcode › Devices). It takes about a minute and **keeps all data**. The app warns you from day 5.
6. ⚠️ **Never delete the app from the phone**: that erases its data. Keep off-device backups.
   - ⚠️ **Don't press Run (▶) in Xcode with the iPhone selected.** That installs a Debug build, which needs the Mac's dev server and shows a red "No script URL provided" screen on its own. Data is not lost; re-run `./scripts/build-ios.sh` to fix it. (Happened 2026-10-16.)
   - Raw copy of the database without opening the app: `xcrun devicectl device copy from --device <UDID> --domain-type appDataContainer --domain-identifier com.allenc.finance --source Documents/SQLite/finance.db --destination <file>` (repeat for `finance.db-wal` and `finance.db-shm`; all three are needed).
7. Limits: 7-day expiry, at most 3 sideloaded apps, no widgets, no push notifications (local reminders work), no App Store or TestFlight.
8. Optional upgrade with no code changes: the Apple Developer Program ($99/yr) gives TestFlight builds and widgets. Optional advanced route: SideStore refreshes on the phone over Wi-Fi without the Mac. It is fiddlier to set up.

