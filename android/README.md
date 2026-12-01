# TV Remote for Android

Install the APK on Android 8.0 or newer. Open **Connect a TV**, select your
Samsung TV on the same Wi-Fi, and select **Allow** on the TV. If discovery
doesn't find it, enter the TV's IP address. The TV may ask to approve the
Android remote even if it has already approved the PC helper.

The remote buttons, gesture pad, app shortcuts, and TV keyboard connect
directly to the television. Wake depends on the TV remaining reachable in
standby and may require **Power On with Mobile** in its settings.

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

Version 0.2.9 is named **TV Remote**. It retains the package identity and
signing key used for versions 0.2.6–0.2.8, previously labeled TV Remote Voice
Test, so installing the update preserves that app's settings and saved
YouTube links. The internal `voicePreview` build option selects that existing
package for update compatibility; it does not change the visible app name.
The original TV Remote package has a different, unavailable signing key.
Do not uninstall your working app to install this update.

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
