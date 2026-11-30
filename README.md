# CrunchySpeed

> **Unofficial personal project.** Not affiliated with, endorsed by or sponsored by Crunchyroll.
> See [Disclaimer](#disclaimer).

A personal Android app that wraps the Crunchyroll website in a full-screen WebView and adds the
playback controls the official app is missing. There is also a small
[Chrome extension](#chrome-extension-desktop) that adds faster playback speeds on desktop.

## Features

- **Playback speed menu**: 0.5x–2x in 0.25 steps. The chosen speed is remembered across episodes
  and app restarts. The player's own speed button is hidden, since it duplicates this menu.
  Speeds changed in the player itself (for example with a keyboard shortcut) are picked up too,
  except 1x, which is what the player resets to; choose 1x from this menu.
- **Phone-style taps**: a tap shows the controls and another tap hides them; tapping
  never pauses. Pause with the centre play button.
- **Double tap to skip**: the left half skips back 10 s and the right half skips forward 10 s.
  Keep tapping to skip further.
- **Centre controls**: back 10 / play-pause / forward 10, shown together with the player controls.
- **Fullscreen**: rotates to landscape, hides the system bars and keeps the screen on.

## How it works

- `MainActivity.kt` is a WebView locked to `*.crunchyroll.com`. Other links open in the default
  browser. It grants protected-media (Widevine) access to Crunchyroll only, and it handles
  fullscreen video.
- Crunchyroll's mobile site refuses to play on phones, so the app identifies as **desktop Chrome on
  Windows**. It sets the UA string, the UA client hints and `navigator.platform`. The viewport stays
  phone-sized.
- `assets/speed.js` is injected at document start into every Crunchyroll frame using
  `WebViewCompat.addDocumentStartJavaScript`. It adds the speed menu, the tap handling and the centre
  controls. It also fixes the desktop player's layout on a phone-sized screen: it clips sideways
  overflow, hides the volume and speed buttons and scales the control bar to fit. The UI is mounted inside the
  player's `[data-testid="player-controls-root"]`, which keeps the player's own controls from
  auto-hiding when you tap the buttons.

## Build

Requires JDK 17 and the Android SDK (platform 35, build-tools 35).

```sh
# local.properties: sdk.dir=<path to Android SDK>
./gradlew assembleDebug
# -> app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Debug builds enable WebView remote debugging (`chrome://inspect`).

## Chrome extension (desktop)

The Crunchyroll web player's speed menu stops at 1x. The extension in `extension/` replaces it.

- **Speed menu** in the player's control bar, in place of the player's own button: 0.5x–2x in
  0.25 steps. It looks and opens like the player's menu.
- **Shortcuts**: `]` faster, `[` slower, `\` back to 1x. The new speed shows briefly on the video.
- The speed is saved with `chrome.storage.sync`, so it is kept across episodes, tabs and restarts.
  The first-run default is 1.5x.
- The player resets the speed on new episodes, ads and seeks; the extension puts it back. A speed
  set some other way right after a click or key press is kept instead (except 1x, which is what
  the player resets to: pick 1x from the menu or press `\`).

Install: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick
the `extension` folder. After changing the code, click the extension's reload button and refresh
the Crunchyroll tab.

Chrome sync doesn't install unpacked extensions on your other computers, so load it on each one
from its own copy of the repo. The `key` in `manifest.json` gives the extension the same ID
(`ogccammjhnopaohbecfkjleflnfcgcle`) wherever it is loaded, so with Chrome sync on, the saved
speed follows you between them. The matching private key, `extension-key.pem`, is kept out of
git; it is only needed to pack the extension as a `.crx` with that same ID.

Turn off any other speed extension on Crunchyroll: two extensions that both set the speed will
undo each other's changes.

## Known limits

- Log in with email and password. Google and Apple sign-in are blocked inside WebViews.
- The site uses software Widevine (L3), so video quality may be lower than in the official app on
  some devices.
- The script depends on Crunchyroll's player markup (`data-testid` attributes). If the site
  changes, the script may need small updates.

## Disclaimer

- This is a personal, non-commercial hobby project, shared as-is in case the code is useful to
  someone. It is **not affiliated with, endorsed by or sponsored by Crunchyroll, LLC** or its
  parent companies. "Crunchyroll" is a trademark of its owner. It is used here only to say which
  website the app works with.
- The repository contains no Crunchyroll code, video or other content. The app loads the public
  crunchyroll.com website, and you need your own Crunchyroll account (and subscription, where
  required).
- The app does not bypass DRM, paywalls or region restrictions, and it does not download, record
  or redistribute video. Playback runs through Crunchyroll's own player and Widevine DRM. The app
  only changes how the player looks and responds to taps on your device.
- Using a modified client may go against Crunchyroll's Terms of Service. Use it at your own risk.
  The software comes with no warranty (see [LICENSE](LICENSE)).
- If you represent Crunchyroll and have a concern about this project, please open an issue and it
  will be addressed promptly.

## License

[MIT](LICENSE)
