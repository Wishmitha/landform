# Landform mobile development

The [Capacitor](https://capacitorjs.com/docs/getting-started) shells load the local Vite output. Phone browsers and the packaged apps share the same Map key, tour and safe-area styles. Browser detection combines a coarse primary pointer, no hover and phone-sized portrait or landscape dimensions. The packaged entry alone connects native lifecycle and external links. Phone browsers use web geolocation and standard browser links. Web development and Vercel still use `npm run dev` and `npm run build`. There is no live website URL in the shell. Internet access is required for map tiles, online search, previews and depths.

## Build once, sync after changes

Use Node 24 or newer and npm. Capacitor 9 is pinned in the lockfile. From the repository root run

```sh
npm ci
npm run mobile:sync
npm run test:mobile
```

`npm run mobile:build` type-checks and builds only `dist-mobile/`. The sync command also refreshes both native projects, plugins and generated configuration. Repeat sync after changing web code, data, plugins or configuration, then rebuild in each IDE. Do not edit either copied public directory. The smoke test compares both copies to the build, tests the local Worker origin policy and runs the packaged web assets in desktop Chrome with touch emulation. It requires Google Chrome and internet access. Use `node scripts/mobile-icons.mjs` only to refresh the native Lucide MountainSnow artwork.

The synced web payload is about **112.3 MiB per app**. It includes the runtime admin and feature shards, serif glyphs, depth credits and compiled code. Only these public assets are copied. The build skips the generated 3.6 GiB bathymetry tree and all preparation caches, and stops before sync above 150 MiB. A regular web build can include local bathymetry, so never sync `dist/`. The build appends `.bin` to locally bundled gzip shards so Android packaging preserves their paths and bytes. The original web assets and remote depth URLs do not change.

### Prototype verification

| Build | Size | Checks |
| --- | ---: | --- |
| Android debug APK | 141.2 MiB | Pixel 7 emulator, Android 37.0, WebView 145. Map rendering, pinch, pan, touch waypoints, Back, simulated GPS and denial, layers with added network latency, Galle search and Wikipedia, 5,000 samples, relative mode, rotation and resume. |
| Unsigned iOS Simulator .app | 117.8 MiB logical | iPhone 18 Pro, iOS 27.3. Terrain, tour welcome, software keyboard, Sri Lanka search bookmark, waterfall details, 11,008 km profile at 5,000 samples, relative mode and rotation. |

All 2,168 web files matched byte for byte in both built packages. These are debug measurements. Release download sizes will differ. Android instrumentation observed 1.8–3.3 seconds until map readiness. Sampled app-process PSS was about 141–147 MiB with the map or a chart open, excluding separately hosted WebView processes. Emulator startup showed some dropped frames. These observations do not predict phone performance. Test real hardware, iOS location prompts, compass, external app handoff and live mobile depth coverage before release.

## Online data

The default public URL is `https://landform-bathymetry.wishmithas-projects.workers.dev/v1`. Override only with a reviewed HTTPS endpoint using `VITE_BATHYMETRY_URL` in ignored `.env.mobile.local`, then sync. Vite variables are public. Never put API keys or signing material there.

**Pending hosting change.** The deployed Worker rejects both WebView origins with HTTP 403. The atlas keeps the ordinary water colour and existing unknown-depth conventions. This branch allows exactly two additional origins in the Worker source. Review and separately deploy it following [the existing runbook](scripts/bathymetry/DEPLOY.md) before expecting native depth coverage. An origin identifies a WebView context, not a trusted app. Keep all objects public-read only. Check both manifest and compressed grid responses after deployment and restart the app to clear its session manifest result.

```sh
for origin in https://localhost capacitor://localhost; do
  for item in manifest.json ocean/1/0-0.gz; do
    curl -sS -D - -o /dev/null -H "Origin: $origin" \
      "https://landform-bathymetry.wishmithas-projects.workers.dev/v1/$item"
  done
done
```

Expect HTTP 200 and matching Access-Control-Allow-Origin on available objects. Confirm actual ocean and lake values against the web atlas on device. Keep attribution accessible through the map credits. Standard HTTPS links open in a browser view and directions request the system handler. Local credits use an in-app dialog.

## Android on Apple silicon

Install Android Studio, command-line tools and JDK 21. The geolocation plugin requires a Java 21 toolchain even if Studio ships with a newer JDK. Use Studio's SDK Manager or the following commands. Review any licence prompts yourself.

```sh
brew install --cask android-studio android-commandlinetools
brew install openjdk@21
export JAVA_HOME="$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
sdkmanager --sdk_root="$ANDROID_HOME" platform-tools 'platforms;android-37.0' 'build-tools;36.0.0' 'build-tools;37.0.0'
npm run mobile:sync
npm run mobile:android
```

Select the same SDK and Gradle JDK in Android Studio. Minimum API 26, compile and target API 37. Update Android System WebView for WebGL 2, streaming decompression and abort signals. For an emulator create an ARM64 phone in Device Manager with recent Android and hardware graphics.

On your [Android phone](https://developer.android.com/studio/run/device), tap Build number seven times, enable Developer options → USB debugging, connect a data cable, unlock and approve the Mac's RSA prompt. Select the device and press Run in Studio or use the commands below. Use `adb -s SERIAL` when multiple devices are attached.

```sh
(cd android && ./gradlew :app:assembleDebug)
adb devices -l
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -W -n io.github.wishmitha.landform/.MainActivity
adb shell dumpsys meminfo io.github.wishmitha.landform
```

Run `(cd android && ./gradlew :app:connectedDebugAndroidTest)` with only the test emulator connected. Instrumented tests may remove the test installation or its data. Inspect debug WebViews via Chrome's inspect devices page. Disable USB debugging again when finished.

## iOS

Install full Xcode from the Mac App Store. Launch it, review the licence and install the iOS Simulator runtime in Settings → Components. Command Line Tools alone cannot build the app. The project uses Swift Package Manager. If needed run `xcodebuild -downloadPlatform iOS` to install the matching runtime. Choose an iPhone simulator with iOS 17.4 or later for the web APIs used by the atlas. Simulator testing does not require a paid developer account.

```sh
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl list devices available
npm run mobile:sync
npm run mobile:ios
```

In Xcode select the App scheme, choose the simulator and press Run. On Xcode 27, use Device Hub to interact with the simulator. For a compile check use

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/LandformDerived \
  CODE_SIGNING_ALLOWED=NO build
```

## Device checks and release gates

- Check first launch, replay, keyboard search, links, credits, portrait and landscape safe areas, pinch and pan, layers, map symbols and point panels. Exercise background/resume, Android Back and poor connectivity. Retry after restoring internet.
- Locate me starts a foreground watch only on request. Check denial and approximate/precise grants. Tracking stops when hidden. Tap again on return. No background location mode is enabled. Both iOS usage strings are required by the [geolocation plugin](https://capacitorjs.com/docs/apis/geolocation). Test compass and live GPS on physical devices.
- Compare coastline, open ocean, lake and inland routes with the website. Check waypoint insertion/drag, 5,000 samples, relative mode and touch readings. Profile startup, frame pacing and memory under repeated zooms and routes. Test a real iPhone before release.
- Confirm the provisional ID `io.github.wishmitha.landform` **before registration**. If changed, update capacitor.config.ts, Android namespace, application ID, Java packages and strings, and Xcode bundle identifiers. Sync does not rename existing native targets.
- Audit redistribution rights and attribution for bundled data, maps, font and icon licences, third-party services and Wikipedia images. Publish a privacy policy covering location, map tile requests, searches, external providers, local preferences and retention. Check actual SDK behavior, privacy manifests and precise-location policy before submitting.
- Google Play needs a developer account, a [signed release bundle](https://developer.android.com/studio/publish/app-signing), securely stored upload key, current target SDK, [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469), permission declarations, testing, listing and review. Apple needs Developer Program membership, signing and provisioning, App Store Connect privacy details, screenshots, an archive, TestFlight checks and [App Review](https://developer.apple.com/app-store/review/guidelines/). Verify minimum functionality, accessibility and licence compliance. Keep keys, provisioning profiles and credentials outside Git.
