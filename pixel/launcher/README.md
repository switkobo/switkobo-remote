# Switkobo Home

Home launches Termux on the first Home screen after boot. The existing Termux startup hook and server supervisor remain responsible for launching Node and restarting a failed Node process. The independent Home watchdog detects loss of the Termux process itself. On the Pixel 4a, Android blocked a background launch from the Home foreground service during a live test. A launch request in the log does not confirm recovery. Check for “Remote is listening” and a successful remote connection. If both services remain down, open Termux from the launcher or via paired wireless debugging.

## Operation

- Keep Switkobo Home as the default launcher. Its **Recover Termux automatically** switch controls the watchdog. Switch it off before intentional Termux maintenance. The switch does not change the existing launch-on-boot setting.
- Home starts the foreground monitor after boot, an app upgrade or returning to Home. The monitor connects only to loopback. Every ten seconds it checks the server TCP listener on port 48765. If that port is down, it checks the SSH manager on port 48767. No SSH credentials or remote access keys are needed.
- A live manager alone counts as healthy so the dashboard can still stop Node. Three consecutive misses and a final recheck cause Home to request the normal Termux launcher activity. Recovery attempts back off for one minute, three minutes, then fifteen minutes until either listener returns.
- The phone normally stays awake through Termux. Home also schedules an inexact fallback alarm for 90 seconds out, renewed by its regular checks. If the alarm fires, Home can keep the CPU awake for up to 40 seconds to check both listeners. Android can defer the alarm in deep sleep. No exact uptime guarantee is possible.
- Android can prevent recovery if Home is force-stopped, another launcher is selected, or background launch is denied. Check the monitor with `adb shell dumpsys activity services dev.switkobo.home` and `adb logcat -d -s SwitkoboWatch:I`. A listening socket verifies process availability, not the health of a particular movie or TV.
- The launcher does not change device backup settings. On a dedicated phone with Android device backup turned off, use the manager’s **Back up settings** action for local copies. This is a settings backup only. Check Android backup state with `adb shell bmgr enabled`. Re-enabling device backup in Android Settings can expose Termux to full backup interruptions again.

## Build and verify

Keep the original signing key in the private build directory and run `pixel/launcher/build.ps1` with JDK 17 and Android SDK 35. Install the signed APK as an update with `adb install -r deliverables/Switkobo-Home.apk`. Do not uninstall the launcher first.

From the repository root, run the standalone policy checks with a JDK on PATH.

```powershell
javac -d .tools/home-test pixel/launcher/Recovery.java pixel/launcher/test/RecoveryTest.java
java -ea -cp .tools/home-test dev.switkobo.home.RecoveryTest
```
