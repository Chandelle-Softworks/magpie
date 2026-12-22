# Magpie — Ooh, Shiny.

> *Have shiny things. Look at them.*

You see something shiny. You tap it. A magpie steals it out of the photo and drops it in your nest.

## What's in this repository

- **`web/`** — Offline-first Progressive Web App (PWA) implementing the full Magpie loop:
  - **Point → Snatch → Stash** studio with live camera, gallery upload, drag-and-drop, and a built-in **Shiny Test** 6-object bench (brass key, chrome pocket watch, iridescent sea glass, crimson wax seal, gold foil star, and Bodoni serif lettering).
  - **5 shiny find types**: die-cut cream-edged stickers (`Object`), white-bordered matte prints (`Print`), perforated postage stamps (`Stamp`), tactile `#HEX` paint chips (`Color`), and torn paper font scraps (`Font`).
  - **Interactive cutout & correction**: tap to re-select the subject, `+ Brush` / `− Erase` refinement, and honest `"Not shiny enough. Point at it?"` fallback.
  - **Messy Nest + Depth**: drag, turn, resize, and pile finds freely; 40-find layer depth with **Dig**, ***mine*** items never sink, **Rummage** (shake or button), **Lay it all out** accessible grid view, and multiple nests.
  - **Search by Glint**: OKLab perceptual color extraction (cutout pixels only) + multi-color recipes for `gold`, `silver`, `brass`, `chrome`, `copper`, and `iridescent`, plus color wheel and text search. Matches glint and rise while non-matches dim.
  - **100% on-device**: IndexedDB storage, single-file `.magpie.json` export/import, reduced-motion accessibility mode, and `"Fine."` single-sticker sharing.
- **`android/`** — Native Android wrapper (`com.chandellesoftworks.magpie`, minSdk 26 / targetSdk 34) bundling the web app offline with:
  - Adaptive Midnight Nest + Glint Gold launcher icon
  - `ACTION_SEND` (`image/*`) share receiver so you can share any photo or screenshot from any Android app directly into Magpie
  - Native camera permission & file picker integration
  - Native Android Share Sheet bridge for `"Fine."` sticker sharing and `.magpie.json` backups
  - Reproducible build script (`android/build-apk.sh`)
- **`brand/`** — Brand identity, color palette, typography, bird voice, and vector iconography (`BRAND.md`, `magpie-icon.svg`, `magpie-wordmark.svg`).
- **`.github/workflows/release.yml`** — GitHub Actions workflow that deploys `web/` to GitHub Pages and builds/attaches `Magpie.apk` to GitHub Releases on `v*` tags.

## Running locally

### Web App
Serve `web/` with any static server:
```bash
npx serve web
```

### Android APK
With Android SDK 34 (`platforms;android-34`, `build-tools;34.0.0`) and JDK 17 installed:
```bash
bash android/build-apk.sh
```
