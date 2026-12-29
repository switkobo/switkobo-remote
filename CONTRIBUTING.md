# Contributing to TV Remote

The project includes a web remote with a Windows or Pixel helper and an Android app for Samsung and LG webOS TVs. The browser UI lives in `web/public/`. The Node.js helper, protocol, and playback modules live in `web/`. The Kotlin/Compose Android app lives in `android/` and bundles the shared playback UI during its build. Keep TV control usable without an account, ads, or a subscription.

From the repository root, run the following commands with Node.js 22 or newer.

```sh
cd web
npm ci
npx playwright install chromium webkit
npm test
npm run test:ui
```

The TLS test uses the OpenSSL command line tool to generate an ephemeral identity. On Windows it also checks the standard Git for Windows installation. The tests use simulated TVs and temporary data. The GitHub workflow runs these checks on Linux. Browser tests cover desktop Chromium and simulated iPhone and Android layouts.

For Android, use JDK 17, Android SDK 36 with build tools 36.0.0, and Gradle 8.13. From the repository root run:

```sh
gradle -p android :app:assembleDebug :app:testDebugUnitTest
```

See [the Android guide](android/README.md) for installation and package compatibility. Use your own local signing key; do not commit signing files, Android SDK paths, build outputs, API keys, or real TV pairing data. Native phone/TV checks require hardware and are separate from browser emulation and unit tests.

If you change the app shell or its offline assets, run `node scripts/pwa-assets.mjs` from `web/` and include the updated build marker and service worker. Use `npm run build:pwa` when changing the app icon exports as well.

In a pull request, describe the user-visible change and the checks you ran. For UI changes, include a narrow-screen screenshot using test data. Preserve keyboard access and alternatives to gestures.

Hardware reports are welcome. Include the TV model and firmware, phone and browser, action attempted, and what happened. Remove private QR codes, access links, local IP addresses, source URLs with credentials, and API keys from attachments and logs.

Contributions use the [MIT license](LICENSE). Bundled third-party assets and dependencies retain their [own notices](web/THIRD_PARTY.md).
