# Set up TV Remote

## Connect your phone and TV

1. Install Node.js 22 or newer and double-click **Start Remote.cmd** from the repository root. On the first run, the launcher installs dependencies. It then opens [the PC connection page](http://127.0.0.1:48765/connect/).
2. Keep the phone, TV, and PC on the same trusted home network. Scan the QR under **Connect phone** using the phone’s Camera. You can also use **Copy private link** on the PC and open it on your phone.
3. In the remote, choose **Connect**. Select a saved TV, use **Find TVs on my network**, or enter the TV’s IP address manually. You can find the address in the TV’s network status or IP settings.
4. Approve **TV Remote** on the television when prompted. Try navigation and volume first.

## Watch on a laptop or phone

The same helper can play Cinema videos without a TV. Keep both devices on the same trusted network. Tap the device name in Remote, or **Connect** if you have no saved TV.

- **Laptop** — Open **Connect a laptop** and type the displayed web address into the laptop browser. Enter the six digits from the laptop on the phone. Leave the receiver tab open. The code expires after five minutes and refreshes automatically. Only share it with someone you trust.
- **Phone** — Select **This phone** or **This device**. Keep the app in the foreground. Use **Controls** to return to Now Playing. Use the phone’s volume buttons if the browser limits volume adjustments.
- **Watch independently** — Select a screen in Connect. Switching screens leaves the previous video running. Select it again to control it. Each phone player and paired laptop has its own session. Remotes selecting the same TV share that TV’s controls. Choose different Cinema profiles for separate history and resume positions.

Open Cinema and play a title. If the browser requires a gesture for sound, tap **Play video** on the receiving screen. With an updated browser receiver, eligible FourMovie streams load video directly from its public CDN. The CDN sees the receiving device’s network address. The helper still handles discovery, stream validation and controls. If direct access fails or stalls, the helper retries through its relay, then uses conversion for browser decoding errors. For other compatible HLS streams the helper relays original segments, and H.264 device videos use browser range requests. Separate audio tracks, burned-in subtitles and compatibility fallback use FFmpeg. Simultaneous streams share the helper’s memory, processor and network capacity. Browser codec support varies. Safari uses native HLS and Chromium uses the bundled [hls.js](https://github.com/video-dev/hls.js) light build 1.6.13 with its [license](public/vendor/hls-license.txt).

Keep the helper running and the PC awake while using the remote. To stop the helper, run **Stop Remote.cmd**. To reopen the connection page, run Start Remote again.

On the PC’s remote screen, use **arrow keys** to navigate, **Enter** to select, **Backspace** to go back, and **Home** to open TV Home. Use **+ / −** for volume, **M** to mute, **Page Up / Page Down** to change channels, **P / K** for Play and Pause, and **0–9** for numbers. **Settings → Keyboard shortcuts** lists the keys and lets you turn controls off. Enter still activates a focused button, and typing in a field never sends a TV command.

If the phone cannot reach the helper, check that it is on the home network and that neither device is on an isolated guest network. If Windows prompts for network access, allow Node.js on the private network. For a TV that has refused pairing, check its device connection settings and try again. Use **Connection help** for the private QR or certificate steps.

## Install on iPhone or Android

Samsung and LG webOS are available in **TV details → TV brand** if network
discovery does not find the TV. For LG, enable **LG Connect Apps** if present,
then approve the TV Remote prompt with **Yes** or **Allow**. Wake needs the
TV's MAC address and **Mobile TV On → Turn on via Wi-Fi**. Menu names depend
on the webOS version. LG playback discovers the TV's DLNA video receiver.
LG hardware verification is pending; older NetCast and non-smart LG TVs are
not included. The web app still requires the PC helper; the Android app does not.

1. After running **Start Remote.cmd** once, run **Enable Secure Remote.cmd** to set up local HTTPS. Running this command restarts the helper, so finish any playback first.
2. On the PC connection page, choose **Set up a new phone**. Scan its setup QR and follow the guide on your phone. On iPhone, install the profile and enable trust for **TV Remote Local CA** under **Settings → General → About → Certificate Trust Settings**. On Android, install the downloaded certificate as a CA certificate. The exact menu varies by device. Install only the certificate from your own PC.
3. Open the secure check in the guide. Then return to **Connect phone** on the PC and scan the private QR.
4. On iPhone, open the remote in Safari and use **Share → Add to Home Screen**. Enable **Open as Web App** if offered. On Android, use Chrome’s **Install app** option or **Settings → Install app** in the remote.

If the PC’s network address changes or the server certificate expires, rerun **Enable Secure Remote.cmd** and scan the updated connection QR. Routine renewal reuses the local CA. The installed app can open its interface offline, but TV control needs a connection to the helper and television.

## YouTube typing and voice search

Tap **Search** below Volume on the remote. On the TV, open YouTube's
**Settings → Add a device** (or **Link with TV code**) and enter its 12-digit
TV code in the remote. This is separate from Google Account sign-in and Samsung
pairing. The helper saves the link once for that TV, so every phone using this
helper can use it. **Forget YouTube link** removes that saved link from the PC.

Keep YouTube open on the TV. Type a query or choose **Dictate**, review the
words, then choose **Search on YouTube**. Enter on the phone keyboard also
searches. The PC helper must stay running and both the PC and TV need internet.
The helper uses YouTube's undocumented Lounge protocol, which can change.
It keeps one YouTube control session alive between searches, including when you
close the phone's search sheet. It reconnects on your next search if YouTube
was closed or the channel expired. It does not sign in to a Google Account.

Browser dictation needs a supported speech service and a secure app address.
If it isn't available or microphone access is denied, tap the input and use the
microphone on your phone's keyboard, or type normally. Dictation never submits
automatically. Recognition uses the browser or phone's speech service; this
helper does not record audio. Actual iPhone microphone behavior still needs
checking on the device. YouTube's [TV-code guide](https://support.google.com/youtube/answer/7640706)
explains where to find the code on different app versions.

## Play on TV

Open **Cinema** to browse or search. Tap **+** beside search to choose a file or paste a compatible HTTPS video page. Only play media you’re authorized to access.

**Pixel host.** Keep the Pixel on the TV’s Wi-Fi. The PC can be off. The Termux runtime needs FFmpeg on PATH, Chromium in the Termux prefix, and the matching Playwright and playwright-core packages in ~/pixel-tv/node_modules. The Windows deployment keeps these dependencies on the phone. It only updates the app. Use 480p first. Subtitles rendered into the video require extra CPU.

**Windows host.** Run **Setup Playback.cmd** to install the optional browser. Keep this host awake during playback.

- **Now playing** includes pause, resume, seeking, available quality options, and subtitle controls. Starting playback or changing streams can take time while the helper buffers. Available resolutions depend on the source.
- **Data Saver** uses the lowest resolution the source offers and keeps it there. Choose it under Playback options or in Now Playing. This browser remembers the choice for new videos, pasted links and resumes until you select Auto or a fixed resolution. HD-only sources may still use significant data.
- **Auto quality** is the initial default for new videos and history resumes. Catalog playback targets up to 720p by default. Direct links without title metadata start with a 480p target. The helper can lower quality when downloads lag and raise it as playback stabilizes. To request a specific resolution before playback, choose a server and select **Quality → Check resolutions**. Switching streams may briefly reload the TV player. Choose a resolution in Now Playing to lock it for this session. Available resolutions appear after playback starts. A stream with no known resolution stays on Auto.
- **Recovery** retries from about 12 seconds earlier after a likely buffer interruption if the TV still identifies the same stream. Further attempts require 45 seconds of playback progress, with a maximum of three recoveries per session. Manual quality stays locked.
- **Buffering** targets up to two minutes ahead, limited by segment size, connection speed and memory. If the reserve runs low during a sustained slowdown, the helper can pause the TV and resume when about 20 seconds are ready. During temporary gaps the helper can send MPEG-TS padding for up to a minute. The TV may still close its player.
- **Auto server** starts catalog titles on the server that has recently started fastest and failed least, ranked separately for movies and series. The helper keeps this ranking in `provider-history.json` in its data folder, so it survives restarts, lets older results fade and gives a lower-ranked server an occasional first turn. Choosing a server yourself is unaffected.
- **Server fallback** can check the other Movy or Cinejoy server during a prolonged automatic pause for a catalog title. A switch requires the same title and episode, runtime within three seconds, enough buffered video and a matching manually selected resolution. The original subtitles and delay carry over. Switching reopens the player and can briefly interrupt playback. Pasted links stay on their original server.
- **History** and **Continue watching** use checkpoints stored by the helper. The remote can resume a saved title once its source is available. Phones using the same profile share progress. Each series has one history row and separate checkpoints for each episode.
- **Next episode** starts 15 seconds after an episode finishes, including the first episode of the following season. The helper runs the countdown, so it works while the phone is locked. Open the remote during the countdown to play at once or choose **Cancel countdown**. After three episodes in a row with no one touching the playback controls, the helper stops advancing. To turn this off, set **Next episode** to **Waits for you** in Now Playing. The choice is saved on the helper for every phone and profile.
- **Sleep timer** in Now Playing stops the video after 15, 30, 45 or 60 minutes, or at the end of the current episode or film. It saves your place and, when the video is on the TV, turns the TV off. A timed sleep carries into the next episode. If nothing else is queued when an episode ends, the timer acts then. **Stop** cancels it. On a laptop or phone screen it only stops the video.
- **Subtitles** supports source tracks, imported SRT/VTT files, and timing adjustments. For optional online search, copy `.env.example` to `.env` in `web/` and set `WYZIE_API_KEY` on the PC. One key serves all connected devices.

Catalogs, poster images, online subtitle search, and streaming sources depend on external services. Ordinary remote buttons use the local connection. If video fails while remote commands still work, try an available lower quality or another compatible source.

## Cinema profiles

Open Cinema and choose a profile. Tap the profile avatar to create, edit or switch profiles. Each browser remembers its selection. The first profile, **Home**, keeps your existing watch history. Saved titles appear in **My list**. Clearing history keeps the watchlist. A playback session records progress for the profile that started it.

Profiles are for a trusted household. A profile without a PIN can be opened by anyone with remote access. The TV, active playback, playback controls and data usage remain shared by every profile.

### Profile PINs

To protect a profile, choose **Manage profiles**, open the profile and choose **Set PIN**. A PIN is 4 digits. Each phone or browser is asked for it the first time it opens that profile and is remembered after that. Changing or removing a PIN asks for the current one, and changing it makes every other device enter the new PIN.

The helper enforces the PIN. A device that has not entered it gets no history, list, catalogue or playback start for that profile, whatever the app shows. The helper keeps a salted scrypt hash in `cinema-profiles.json` and never stores or sends the PIN. After five wrong PINs the profile makes everyone wait 30 seconds, and each further wrong PIN doubles the wait, up to an hour. The app shows how long is left. A PIN protects one profile's Cinema data. It does not lock the TV remote.

### Kids profiles

Turn on **Kids profile** when you create or edit a profile. The chooser labels it **Kids**. A kids profile shows only titles rated PG or lower: G and PG films, and TV-Y, TV-Y7, TV-G and TV-PG series in the United States, or the matching ratings from the profile's own region, the United Kingdom, Canada, Australia, Ireland, New Zealand or Germany. The profile's region decides when it has rated the title. A title with no rating in any of these countries is hidden.

The helper applies this to Discover, Services, search, related titles, title pages, episodes, My list, history and playback. It refuses to start a blocked title and refuses pasted video links on a kids profile. Videos sent from the device itself still play. A phone in a kids profile gets new episode alerts only for series that profile may see. Ratings come from TMDB, so a kids profile needs the TMDB catalogue below and shows nothing without it. The helper caches ratings in `kids-ratings.json`.

A kids profile has no PIN of its own. Once a phone opens a kids profile, it needs a PIN to open any other profile and cannot create or edit profiles. It asks for the other profile's PIN, or for the PIN of any profile when the one being opened has none. Set a PIN on at least one other profile, or a child can leave freely. Give every adult profile its own PIN for the strongest protection.

### Forgotten PIN

Only the person who runs the helper can clear a PIN. On the computer or Pixel that runs it, open a terminal in the helper's folder (`web` on Windows, `~/pixel-tv/app` in Termux on a Pixel) and run:

```sh
node clear-profile-pin.mjs
node clear-profile-pin.mjs "Profile name"
```

The first command lists the profiles. The second removes that profile's PIN and ends any wait. It works while the helper is running. On a Pixel, set `SWITKOBO_DATA_DIR` to the helper data folder first (`~/pixel-tv/data`). History and lists are kept. There is no email or online recovery.

### Optional TMDB catalogue

1. Obtain an [API Read Access Token](https://www.themoviedb.org/settings/api). Review [TMDB's terms and attribution requirements](https://developer.themoviedb.org/docs/faq).
2. Set `TMDB_READ_TOKEN` in the helper’s private `.env`. On a Pixel, use the persistent helper data directory (`SWITKOBO_DATA_DIR`) so the token survives deployments. The helper also accepts an environment variable or a `.env` alongside `server.mjs`. Keep it out of Git and the public folder.
3. Restart the helper when nobody is watching. Choose a streaming region in Profiles. The server default is `TMDB_REGION` (NG if unset). Each profile can change its own region.
4. Open **Services** and select a streaming service. Scroll to load more titles. Subscription availability comes from JustWatch via TMDB. Studio and network filters show production or network credits independent of regional availability. They cannot certify that every title is an exclusive original.

Playback sources are separate. TMDB provides metadata, never video.

### New episode alerts

With the TMDB catalogue configured, the helper can send a push notification when a series in any profile's **My list** gets a new episode. On each phone, open **Settings → Notifications**, enable notifications, then turn on **New episodes**. The choice is stored per device on the helper and is off until you turn it on.

The helper asks TMDB about saved series about four times a day and never while something is playing. An alert goes out once the episode's air date has passed (UTC), so it can arrive some hours after a same-day release. The first check after you save a series, or after the first device opts in, only records where the series stands. Episodes older than 14 days are not announced. What has been announced is kept in `episode-alerts.json` in the helper data folder, so a restart does not repeat an alert. Tapping an alert opens the series in Cinema. TMDB air dates do not guarantee that a playback source already has the episode.

## Private data

The helper stores pairing, access credentials, certificates, playback history, profile PIN hashes, and logs under `%LOCALAPPDATA%\SwitkoboRemote`. `SWITKOBO_DATA_DIR` can override that path. Keep the private QR, link, environment file, and helper data out of Git and public reports.

The PC connection page is available only from the PC. The default local ports are 48765 for HTTP and 48766 for HTTPS. Keep them on the home network and do not forward them to the internet. The helper pins the TV’s certificate after pairing. If a previously paired TV presents a different certificate, verify the device before resetting its pairing.

See [Contributing](../CONTRIBUTING.md) for development and tests, and [third-party notices](THIRD_PARTY.md) for bundled assets and dependencies.
