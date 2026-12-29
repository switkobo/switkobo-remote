# TV Remote for Android

Install the APK on Android 8.0 or newer. Open **Connect a TV**, select your
Samsung or LG webOS TV on the same Wi-Fi, and approve the connection on the TV.
If discovery doesn't find it, enter the TV's IP address and select its brand.
The TV may ask to approve the
Android remote even if it has already approved the PC helper.

The remote buttons, gesture pad, app shortcuts, and TV keyboard connect
directly to the television. Wake depends on the TV remaining reachable in
standby. Samsung may require **Power On with Mobile**; LG may require
**Mobile TV On → Turn on via Wi-Fi** and its Wi-Fi MAC address entered in
the TV connection form. Menu locations and wake support vary by model.

### LG webOS support

Version 0.3.0 adds an LG webOS adapter alongside Samsung. The LG 32LM63 / LM6300
webOS family is a target for the first hardware check. Pairing, reconnecting,
navigation, selection, volume, mute, channels, power off, app discovery,
launching apps, and typing use LG's own local SSAP protocol. If the TV has an
**LG Connect Apps** setting, enable it, then select **Yes** or **Allow** when
TV Remote asks to connect. Saved LG pairing keys use Android Keystore storage.

LG Play on TV discovers the television's advertised DLNA video receiver rather
than using Samsung's fixed address. Existing search, history, quality controls,
and subtitle tools remain on the phone. Actual playback depends on the TV
advertising a receiver and accepting the relayed stream; this has not yet been
verified on physical LG hardware. The supplied APK has automated protocol and
regression coverage, not a claim that every LG model is compatible.

This adapter targets consumer LG webOS TVs, generally the 2014-and-newer smart
TV platform. Older NetCast TVs, non-smart models, and restricted commercial TVs
are not supported. Firmware, app IDs, typing support, and pairing permissions
vary, including on newer webOS releases. No LG account or developer mode is
required for the prompt-based local connection.

### YouTube typing and voice search

Tap **Search** below Volume in the Android app. You can also open
**Settings → TV keyboard → YouTube**. On your TV,
open YouTube's **Settings → Add a device** (or **Link with TV code**), then enter that 12-digit code
in TV Remote. This is a separate YouTube link, not the Google sign-in code or
the Samsung pairing prompt. The link is stored per TV using Android Keystore
encryption. Use **Forget YouTube link** to remove it from this phone.
YouTube's [TV-code help](https://support.google.com/youtube/answer/7640706)
describes where to find the code on different app versions.

Once linked, keep YouTube open on the TV, type a query or choose **Dictate**,
review the words, and choose **Search on YouTube**. The phone sends the query
through YouTube's own remote connection instead of Samsung's text command.
The laptop is not involved. Both devices need internet access. The app does
not ask for your Google Account credentials. Voice recognition depends on a
speech service installed on the phone.

The app reuses its YouTube connection between searches. When Android is in
the background, it pauses connection polling and resumes the same session
when you return, including after dictation. A disconnected session is opened
again only when you explicitly search. Your unfinished query stays available
when you close and reopen the keyboard during the current app session.

This integration uses YouTube's undocumented Lounge protocol. Its search
sequence was verified against YouTube's public TV browser client on
2026-11-22. The web integration was subsequently confirmed on the Samsung;
the updated Android build still needs an on-phone search and dictation check.
YouTube can change the protocol without notice. Generic TV typing works only
in fields that accept Samsung's text command. Netflix and Prime Video search
have not been verified and are not advertised as supported integrations.

### Updating the app

Version 0.3.4 is named **TV Remote**. It retains the package identity and
signing key used for versions 0.2.6–0.3.3, initially labeled TV Remote Voice
Test, so installing the update preserves that app's settings and saved
YouTube links. The internal `voicePreview` build option selects that existing
package for update compatibility; it does not change the visible app name.
The original TV Remote package has a different, unavailable signing key.
Do not uninstall your working app to install this update.

Volume holds wait for each LG request to finish before repeating. They stop
when the finger lifts, moves outside the button, the connection changes, or
the app leaves the foreground. The Now Playing controls also wait for the
actual LG acknowledgement rather than queuing commands in the background.
LG OK and trackpad taps send the focused ENTER key rather than a mouse click.

Version 0.3.3 fixes a video-page startup failure that left **Opening video**
waiting without a playlist. The source browser preserves the service-worker
event API that providers expect; worker network, file, and content access
remain blocked by Android's native controller. The old sandbox's deletion of
that API was reproduced against Cinejoy; the corrected sandbox resolved a
playlist in the browser comparison. On-phone playback still needs checking.

Version 0.3.4 retries a timed-out video-page GET once over HTTP/1.1, keeping
the same public-address validation and TLS checks. It reports connecting,
retrying, and stream discovery separately, and stops waiting as soon as the
page request has definitively failed. The retry does not cover media chunks,
provider POSTs, blocked destinations, or HTTP error responses. Provider pages
responded from the development PC; the reported phone timeout has not been
reproduced on an attached Android device.

Open **Play on TV** to search for movies and series or use a compatible HTTPS
video link. Android finds and relays the stream directly to the paired
Samsung TV. Keep the phone on the same Wi-Fi as the TV. While casting,
Android runs a foreground service with a notification to return to playback
or stop it.

Continue Watching stores new playback positions on the phone. The web
app’s existing history stays on the PC. Available quality options depend on
the stream. You can use source subtitles or import SRT/VTT files and adjust
their timing. For online subtitle search, enter your Wyzie key in the playback
screen’s **Subtitle settings**. The phone stores it with Android Keystore
protection. Subtitle rendering uses the phone’s H.264 encoder.

The phone relay is included for 64-bit ARM and x86 Android devices. Movie
metadata comes from TMDB. Use media you’re authorized to access.

In app settings, choose **Add Quick Settings tile**. On Android versions where
the system doesn't offer an add prompt, edit the Quick Settings panel and drag
**TV Remote** into your active tiles. To send a compatible video link from
Chrome, choose **Share → TV Remote**, review the link, and tap **Play on TV**.

Open this directory in Android Studio with JDK 17 and Android SDK 36. Build
and test using Gradle 8.13 with `:app:assembleDebug :app:testDebugUnitTest`.
The installable debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`.
The app uses the artwork and icon licenses from the web remote.
The Android media relay uses [FFmpegKit Video 8.1.9](https://github.com/ffmpegkit-maintained/ffmpeg/tree/v8.1.9)
under LGPL v3. The AAR includes its notices and its build source is in that
repository.
