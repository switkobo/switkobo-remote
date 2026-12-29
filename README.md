# TV Remote

TV Remote is an open-source remote for Samsung smart TVs and LG webOS TVs, available as an Android app and a web app. Both include navigation, volume, app shortcuts, YouTube typing and voice search, and Play on TV for compatible movie and series sources.

## Android app

The Android app connects directly to the TV without a PC. It includes haptic feedback, a Quick Settings tile, sharing video links into TV Remote, playback controls, subtitles, quality selection, and viewing history stored on the phone. The phone and TV must be on the same home network. Keep the phone available while it relays video to the TV.

See the [Android guide](android/README.md) for setup, supported devices, limitations, and building the APK. Android source lives in `android/`; build outputs and signing keys are excluded from this repository.

## Web app

The helper can run on a Windows PC or a configured Pixel phone. Keep the host awake on the same network as the TV and the device controlling it. See the [Pixel hosting notes](web/README.md) for the Termux requirements.

For Windows, run the helper on your PC, then open the remote in your phone’s browser or install it on the Home Screen.

1. Install [Node.js 22 or newer](https://nodejs.org/).
2. Run **Start Remote.cmd** on the PC. It opens the private connection page.
3. Scan the QR under **Connect phone**, open the link on your phone, and choose **Connect a TV**. Approve the request on your TV if prompted.

See the [web setup and usage guide](web/README.md) for iPhone and Android PWA installation, optional playback, and troubleshooting.

Pairing and playback were tested on a Samsung Q65B. A user also confirmed standby wake on a Samsung RU7300 after enabling **Power On with Mobile**. Discovery, standby wake, app launching, typing, and playback support vary by model, firmware, and network. Netflix and Prime Video typing are not verified. YouTube search requires a separate TV-code link and internet access.

LG webOS support is new and awaits a physical test on the LG 32LM63 / LM6300 family. Its pairing, navigation, app commands, and playback discovery have automated tests. This does not include older NetCast TVs or non-smart LG models. See the [LG setup and compatibility notes](android/README.md#lg-webos-support).

API keys, pairing details, private connection links, certificates used by the helper, and viewing history stay in local configuration or device storage. Supply your own credentials where an optional integration requires them; do not commit those files.

### Automatic playback

Play using defaults to Automatic. For catalog titles and history, the server requests the same title and episode from ShuttleTV, Movy and Cinejoy. Aether, SweetFox and CineLite remain available for manual selection before and during playback. This shares the title or episode lookup with multiple providers. To use a single playback provider, choose one under Play using before pressing Play. Search in controls the catalog separately. Local video uploads stay out of the race.

The first source to validate and buffer video at the requested position wins. The requested quality is a preference and availability varies by provider. The server keeps at most one alternative during startup and releases it once the TV confirms playback. It does not switch providers mid-episode.

For Automatic playback at 720p, sources with a lower rendition can step down to 480p or 360p when downloads stall. The server aims to keep about a minute of video ready within its memory budget. After a minute of healthy buffering it tests 720p again. The Samsung player reopens the stream at a nearby segment boundary, which may briefly pause or repeat a few seconds of playback. Select a fixed quality in the player to disable adaptive switching. Auto is available only for compatible streams. Successful startup timings influence launch order until the server restarts.

For troubleshooting, the authenticated cast state includes per-provider discovery and ready times in milliseconds under `servers`. These timings include provider lookup. Confirm actual playback with the TV state and advancing playback position. Run `node --test test/provider-fallback.test.mjs` from the web directory to exercise the race without starting a real video.

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Third-party notices](web/THIRD_PARTY.md)
