# Switkobo Server Manager

Open **Switkobo Manager** on the Windows desktop. Use **switkobo.local** on the same Wi-Fi as the Pixel. The Pixel advertises this name while the remote runs. The manager remembers the last verified IP for SSH when the name is unavailable. If multicast is blocked or the server stopped before a network change, enter the Pixel's private IPv4 address and choose **Connect**. Closing the dashboard leaves the Pixel running.

The dashboard refreshes once a minute while visible. **Refresh** requests a fresh reading. Server memory is the Node remote's resident memory. Server uptime starts with the current Node process. Device uptime starts at Android boot. The TV's connection is separate from the server state.

## Pixel health

The sidebar shows the battery level, the power state (Charging, On battery, Full or Not charging), the battery temperature and the health Android reports. The Pixel reads them from termux-battery-status and falls back, value by value, to the kernel battery files under /sys/class/power_supply/battery where Android lets Termux read them. A value neither source can supply, or one outside a plausible range, shows as **Not available**.

A written warning appears under the readings and in Activity when:

- the battery is at 40 °C or above (running hot)
- the battery is at 45 °C or above (very hot, stop playback and let it cool)
- the battery is at 20% or below and the Pixel is on battery or not charging
- Android reports battery health other than good

The limits are set once, in `limits` in manager/health.mjs, and the Pixel decides which warnings apply. The readings are part of the existing status reply. No command was added and none takes arguments.

The Windows app does not update the Pixel's management service. Copy manager/control.mjs and manager/health.mjs to ~/pixel-tv/manager on the Pixel together, then run bash ~/pixel-tv/manager/install.sh to check them. Until then the dashboard still shows the readings from the older service, but the temperature and low battery warnings do not appear.

## Service controls

- **Pixel QR** opens Pixel Control on an iPhone on the same Wi-Fi. The manager generates it locally from the saved mobile admin key, even when wireless debugging is unavailable. The wireless debugging prompt also offers this code. Keep it private. It grants phone and server access and hides after 90 seconds without revoking access.
- **TV QR** in name mode reads the remote access key from settings over the pinned SSH connection and generates the code locally in memory. In IP mode it retrieves the QR image over SSH. Scan once for each new address because browser storage is separate by origin. The window closes after 90 seconds. Closing it does not revoke access. Use the HTTP remote only on trusted Wi-Fi.

- **Stop server** closes the remote. SSH remains available. A phone reboot or a new interactive Termux shell can start the remote again.
- **Start server** uses the existing supervisor and lock in the Pixel's private ~/pixel-tv folder.
- **Restart server** interrupts remote sessions and waits for the previous lock to be released. It does not reboot Android.
- **View logs** reads recent supervisor, server and startup output.
- **Back up settings** copies settings.json, including TV pairing and access details, to a Windows DPAPI file in %LOCALAPPDATA%\SwitkoboManager\Backups. The manager decrypts it in memory and compares the result with the original. Keep your current Windows account and profile. These backups are not portable to an unrelated account and exclude media, app code and the SSH keys.

## Wireless deployment

Use **Choose folder** for a different checkout. Select its root or the web directory. The default source is stored in %LOCALAPPDATA%\SwitkoboManager\project. **Deploy update** packages the saved files on disk, including uncommitted changes. Only deploy a trusted checkout. This key can publish JavaScript that runs as the Termux user.

The Windows app requires Node.js 24 in Program Files for packaging. It checks JavaScript syntax, builds the browser cache in a temporary copy and sends top-level application .mjs files plus supported public assets over SSH. It preserves the Pixel FFmpeg adaptation. It excludes the PC's settings, .env, tests and node_modules. It does not install new dependencies, update the Windows app or update the management service.

The Pixel checks the package before it stops the remote. It keeps the existing runtime dependencies and private data. A changed build briefly interrupts control. The dashboard verifies the new process, authenticated state and served browser version. A failed startup or health check triggers recovery. **Roll back** switches between the last two releases. The browser build can stay the same after a server-only update. The wireless deployment ID covers the complete package.

If Wi-Fi drops during a deployment, reconnect and refresh to see which release is active. A partial upload never replaces the active files. The server health check does not require the TV to be turned on.

## Administration

Windows OpenSSH uses a dedicated private key named manager and a pinned hosts file under %LOCALAPPDATA%\SwitkoboManager. Do not share that directory. The Pixel's SSH listener is on TCP 48767 and uses a dedicated authorized key, a forced command, no password authentication, no terminal and no forwarding. Keep this port off public networks. No router configuration is required. The manager does not use wireless ADB.

The Pixel's ~/pixel-tv/start.sh calls manager/ensure.sh before the remote starts. SSH uses its own process. If it is unavailable, run bash ~/pixel-tv/manager/ensure.sh inside Termux. If SSH reports a host key mismatch, verify the device over USB. Do not bypass host checking.

To revoke this PC's access from Termux, rename ~/pixel-tv/manager/authorized to authorized.disabled in the same directory. Existing sessions may finish. For a replacement PC, pair a new public key locally and independently verify the Pixel's public host key over USB.

## Build

Run manager/build.ps1 on 64-bit Windows with .NET Framework 4.8 and Windows OpenSSH Client. The executable embeds Main.xaml and is written to deliverables. Close the manager before replacing its installed executable. The client profile is separate from the executable.

## Control Pixel

Choose **Control Pixel** to open scrcpy on the same trusted Wi-Fi. The window accepts mouse and keyboard input. Closing it leaves the Node server running. The session requests screen-off mode, disables audio and limits video to 1280 pixels and 30 fps.

The manager uses the portable scrcpy distribution in %LOCALAPPDATA%\SwitkoboManager\scrcpy and a separate local ADB service on port 5039. The adjacent pixel-serial file holds the expected Android serial. The manager checks it before starting scrcpy. The pixel-port file stores the last successful wireless debugging port. Android must authorize this PC.

If Android changes the port and mDNS discovery misses it, use USB scrcpy to open Developer options → Wireless debugging. Enable it on your trusted network if needed. Enter the port from **IP address & Port** in the dashboard prompt. Keep the pairing code private. The dashboard first tries the saved port, then requests the Pixel's Android TLS service directly and checks ADB discovery. It verifies the serial before opening scrcpy.

### After a Pixel restart

Switkobo Home 1.1 schedules a Wi-Fi job at boot or when Home resumes. Once a Wi-Fi address is available, the job requests wireless debugging once per boot. Android still checks the trusted network and authorized PC. Turning wireless debugging off manually leaves it off until the next boot. Network changes, revoked trust, or a locked device may require local intervention.

This requires the broad WRITE_SECURE_SETTINGS permission granted locally to dev.switkobo.home. To disable automatic recovery, revoke it from an authorized ADB connection with `adb shell pm revoke dev.switkobo.home android.permission.WRITE_SECURE_SETTINGS`. Turn off Wireless debugging separately to close the current session. The launcher does not change Android pairing or network trust.