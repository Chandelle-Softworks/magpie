# Magpie — Ooh, Shiny.

> *Have shiny things. Look at them.*

You see something shiny. You tap it. A magpie steals it out of the photo and drops it in your nest.

## What's in this repository

- **`web/`** — Offline-first Progressive Web App (PWA) implementing the full Magpie loop:
  - **Point → Snatch → Stash** studio with live camera, gallery upload and drag-and-drop.
  - **Magpie Trinket Hoard** (`web/hoard.js`): odds and ends to add to the nest with a tap, from a brass key to a jingle bell. Now and then she goes off one and throws it out (with **Undo**). She only ever does that to trinkets from the hoard, and not once one is marked ***mine***, has a note or was cut again. Everything else, including whatever comes out of a backup, is yours and she leaves it alone.
  - **5 shiny find types**: die-cut cream-edged stickers (`Object`), white-bordered matte prints (`Print`), perforated postage stamps (`Stamp`), tactile `#HEX` paint chips (`Color`), and torn paper font scraps (`Font`).
  - **Interactive cutout & correction**: tap an object or draw a ring round it to pick it, whatever its colour (a black battery on a dark desk included); then tap to add or remove a part (never more than 5% of the picture per tap), slide to add or remove what the finger passes over, or circle an object to take it whole, with `+ Brush` / `− Erase` refinement, and honest `"Not shiny enough. Point at it?"` fallback.
  - **Messy Nest + Depth**: the magpie carries each new find in, drops it, and flies back to her perch; drag and pile finds freely; turn and resize one with two fingers, or swing the magpie round it: she takes hold of whatever you move (Shift + wheel and wheel with a mouse); flick one over the rim to throw it out, with **Undo**; 40-find layer depth with **Dig**, ***mine*** items never sink, **Rummage** (shake or button), **Lay it all out** accessible grid view, and multiple nests.
  - **She helps**: the magpie flies over and does it with you, holding what you drag or turn, bringing in nest pieces, seeing off what you fling and stirring the nest when you rummage. She is one 3D bird on every screen (`web/bird/`): she flies while something is moving, stands and holds it when it stays put, and has the key only on first setup and in Settings. `web/nestbird.js` decides where she goes; she only follows, so nothing waits for her. Without WebGL 2 the drawn magpie in `web/wings.js` does the same jobs.
  - **Build the nest**: each nest is woven from its own seed, so no two look the same. **Build** opens a tray of twigs, branches, grass, moss, leaves, feathers, berries and ribbon: tap to weave one into the rim or drag it where you want it, turn and resize it like a find, flick it out or use **Take out**. What you build is saved with the nest and goes into exports and cloud backups.
  - **In the round**: the nest and everything built into it are solid 3D shapes in one light, the magpie's (`web/nest3d.js`). A piece you let go is woven in, with twigs over it. It is seen from above at a slant, the same way she is, with her feet on the rim. Drag any bare part of it to turn it, with her and everything in it (the wheel turns it too); where things lie in the nest is saved, not how far it is turned. It is only drawn when it turns or changes, on a canvas of its own. Without WebGL 2 the nest is drawn flat, as before. Finds lie in it as thin sheets of their own, so the rim and the twigs hide them like anything else: up to about their usual size they are stiff plastic chips resting on what sticks up, and made bigger they turn to paper that hangs over what is under it. A find the rim hides can't be taken hold of; turn the nest to get at it. In the hand, in the grid and on its sheet a find is a chip drawn by `web/depth.js`, which also takes off the soft shadow and jagged edge a cut-out is saved with. The saved picture itself is untouched. Bench: `test/bench/nest.html`.
  - **Search by Glint**: OKLab perceptual color extraction (cutout pixels only) + multi-color recipes for `gold`, `silver`, `brass`, `chrome`, `copper`, and `iridescent`, plus color wheel and text search. Matches glint and rise while non-matches dim.
  - **100% on-device**: IndexedDB storage, single-file `.magpie.json` export/import, reduced-motion accessibility mode, and `"Fine."` single-sticker sharing.
- **`android/`** — Native Android wrapper (`com.chandellesoftworks.magpie`, minSdk 26 / targetSdk 34) bundling the web app offline with:
  - Adaptive Swoop Blue launcher icon
  - `ACTION_SEND` (`image/*`) share receiver so you can share any photo or screenshot from any Android app directly into Magpie
  - Native camera permission & file picker integration
  - Cloud backup: OneDrive through a Microsoft sign-in in the browser (the backup lives in OneDrive's `Apps/Magpie` folder, the only folder Magpie can reach), Google Drive and other storage apps through Android's file picker
  - **The magpie over other apps** (Settings → *Your magpie* → **Send her out**): she perches on top of whatever you are looking at. Tap her, then tap what you want and she grabs that; wait, or tap her again, and she takes the shiniest thing on screen. Tap her while she carries something to **Keep**, **Drop**, **Swap** (tap something else instead) or **Edit** it (it opens in Magpie for another cut). Tapping her twice drops it, always, and it is not saved. While you scroll she also swoops by herself (switch it off with *Swoop by herself while you scroll*). Drag her to move her, or onto **Home** to call her back. She is the same 3D bird as in the nest, in a small see-through window that flies along with her (`web/perch-bird.js`, `BirdView.java`); what to take is decided in `web/perch.js`.
    - She learns from what you keep, throw out and make her drop, but only listens while she is fed. To feed her, get a photo of food on the screen and tap her. Whatever she learns, shiny and iridescent things come first. Hungry, she still drops things when told, learns nothing from it, and now and then fetches something you flung out back into the nest. What she has learned goes into exports and cloud backups.
    - When there is a child in a photo on the screen she dives at it, pulls up just above its head and flies back to her branch. She holds a grudge: every new photo with children in it adds to it for good, and more children at once add much more (1 for one child, 3 for two, 28 for a crowd). To begin with she leaves ten seconds between attacks and comes down once for one child or three times in a crowd. The angrier she gets, the shorter the rests, the more dives (up to five, at different children), and the faster and closer she comes. About fifty family photos make her two thirds furious. The grudge goes into backups. Not with less motion turned on. Her image model spots about eight children in ten and seldom mistakes a grown-up for one; teenagers go either way. She tells one child from two from a crowd, no finer.
    - She sees the screen through Android's screen sharing, so Android asks every time she is sent out, and when sharing ends she flies home. Recent versions also end it when the phone locks. Everything happens on the phone; only the thing she took and the photo around it are saved. The image model is described in [`android/brain/README.md`](android/brain/README.md).
    - An APK installed from a file may show the "display over other apps" switch greyed out: open Magpie's App info, ⋮, **Allow restricted settings**.
  - Native Android Share Sheet bridge for `"Fine."` sticker sharing and `.magpie.json` backups
  - Reproducible build script (`android/build-apk.sh`)
- **`windows/`** — The little Windows app (`Magpie-Setup-vX.Y.Z.exe`, 64-bit Windows 10 and 11). The nest is a small window in the corner; **Send her out** and she perches over your other windows, and everything under *The magpie over other apps* goes for her here too, with a click for a tap.
  - C# on the .NET Framework and WebView2 that Windows already has. `Nest.cs` shows `web/`, `Perch.cs` is `PerchService.java` for a desktop, and `bridge.js` gives the pages the same bridges as on the phone.
  - Drag her to either side of any screen. Right-click her, or her icon by the clock, for the menu, which can also send her out when Windows starts. She is quiet while something else plays sound or fills the screen.
  - She looks at the screen she is on, for photos at least 120 pixels across (at 100% scaling). A desktop is looked at in more detail than a phone, and window frames and the wallpaper are told apart from the photos in front of them (`desk` in `web/feed.js`). She isn’t picky either: every minute or so, and when you click her with nothing shiny about, she takes whatever she fancies, be it a word, an icon or a whole picture (`anything` in `web/perch.js`).
  - She looks at the screen only in memory; only the thing she took and the photo around it are saved. Windows doesn’t ask for permission the way Android does.
  - The nest is in `%LOCALAPPDATA%\Magpie` and stays when Magpie is uninstalled. OneDrive in Settings uses the same backup file as the phone, in the PC's own OneDrive folder.
  - Build: `powershell -File windows/build.ps1` on any Windows PC; the installer also needs Inno Setup 6. `windows/test/` uses it with a real mouse on GitHub's machines and keeps pictures of it with every run. The installer isn't signed, so SmartScreen warns about it.
- **`brand/`** — Brand guide, Swoop Blue launcher artwork, Ring Thief backup icons and the Magpie wordmark.
- **`web/bird/`** — The 3D magpie every screen shares. `model.js` is her body, made from `body.js`, which Blender writes (`blender --background --factory-startup --python art/bird/build.py`, shapes in `art/bird/shape.py`). `magpie3d.js` moves her (how to drive her is at the top of that file), `three.min.js` is three.js r160 (MIT). `test/bench/bird.html` shows her on her own.
- **`web/sounds.js`** — What she sounds like: real recordings in `web/sounds/` (sources and licenses in its README). It listens for the window event `magpie`, `{ detail: { name, ...} }`, with the bird’s own event names. `Voice.java` does her calls over other apps. Silent mode, or the switch in Settings, keeps her quiet; over other apps so does music or a video.
- **`.github/workflows/release.yml`** — GitHub Actions workflow that deploys `web/` to GitHub Pages, and builds and tests the APK and the Windows installer; on `v*` tags a PC then signs and releases them. How they are built, tested, signed and published is in `release.json`, which [release-kit](https://github.com/Chandelle-Softworks/release-kit) reads, on GitHub or on a PC.

## Running locally

### Web App
Serve `web/` with any static server:
```bash
npx serve web
```

### Android APK
With the Android SDK (`platforms;android-35`, build-tools 34 or newer), JDK 17 or newer, and Bash (on Windows, Git Bash):
```bash
bash android/build-apk.sh
```
That makes `dist/Magpie-unsigned.apk`, which no phone installs until it is signed (below).

#### Updates

The installed app reads `magpie/latest.json` in the public [chandelle-releases](https://github.com/Chandelle-Softworks/chandelle-releases) repo when it is opened and every six hours, and shows **Update to x.y.z** when a newer one is published. The first tap asks you to allow Magpie under **Install unknown apps**. After that, on Android 12 and later, updates also install by themselves in the background; Android 8 to 11 always asks. Releases must be tagged `vX.Y.Z` with an asset named `Magpie-vX.Y.Z.apk`.

The Windows app reads the same file and shows the same button; it installs only when you click it.

A tag makes GitHub build and test both apps. Josiah's PC then fetches that build, has Nutcracker sign the APK, makes the release here, copies both files to chandelle-releases and updates `latest.json`, which is when phones and PCs get them. The PC looks every 10 minutes while it is awake (`node release.mjs local schedule magpie` in release-kit starts that). When GitHub Actions is not running, release-kit does all of it from a PC: `node release.mjs local all magpie`.

The newest APK is always at https://github.com/Chandelle-Softworks/chandelle-releases/releases/download/magpie-latest/Magpie.apk. Versions 0.8.0 to 0.10.0 read this repo's latest release instead, so they stop seeing updates once this repo is private.

#### Signing

Android installs an update over an existing app only when both APKs are signed with the same key. Every release is signed with one permanent Magpie release key, so updates install in place.

- The key is not in this repository. It stays inside Nutcracker, as the entry named in `release.json`, which signs without handing it out. The workflow does not use a key.
- The certificate SHA-256 is in `release.json`. A key with any other certificate is refused, and so is a signed APK that does not verify with it.
- Without the key, `node release.mjs sign --throwaway` signs with a throwaway one, and that APK cannot update a released install. Builds of pull requests and of main are signed that way. A version tag's build is left unsigned for the PC.
- Raise `android:versionCode` in `android/AndroidManifest.xml` with every release. Android refuses to install a lower version code over a higher one.
- Keep the key safe. If it is lost, everyone has to uninstall and reinstall once more.
