#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
VERSION="${MAGPIE_VERSION:-0.12.0}"

# Pick installed build-tools & platform (prefer 34, fall back to latest installed)
BT="$(ls -d "$ANDROID_HOME/build-tools/34."* "$ANDROID_HOME/build-tools/"* 2>/dev/null | tail -n 1)"
PLATFORM="$(ls "$ANDROID_HOME/platforms/android-34/android.jar" "$ANDROID_HOME/platforms/android-"*/android.jar 2>/dev/null | tail -n 1)"

if [ -z "$BT" ] || [ -z "$PLATFORM" ]; then
  echo "ERROR: Android SDK build-tools or platform jar not found under $ANDROID_HOME" >&2
  exit 1
fi

# Render mipmap PNGs from brand SVG sources
render_png() {
  local src="$1" size="$2" out="$3"
  if command -v rsvg-convert >/dev/null 2>&1; then
    rsvg-convert -w "$size" -h "$size" "$src" -o "$out"
  elif python3 -c "import cairosvg" 2>/dev/null; then
    python3 -c "import cairosvg; cairosvg.svg2png(url='$src', write_to='$out', output_width=$size, output_height=$size)"
  else
    echo "ERROR: Need rsvg-convert or python3 cairosvg to render icon PNGs" >&2
    exit 1
  fi
}

FG_SRC="$ROOT/brand/magpie-icon-foreground.svg"
[ -f "$FG_SRC" ] || FG_SRC="$ROOT/brand/magpie-icon.svg"

for spec in "mdpi:48:108" "hdpi:72:162" "xhdpi:96:216" "xxhdpi:144:324" "xxxhdpi:192:432"; do
  IFS=: read -r d legacy_sz fg_sz <<< "$spec"
  mdir="$ROOT/android/res/mipmap-$d"
  mkdir -p "$mdir"
  render_png "$ROOT/brand/magpie-icon.svg" "$legacy_sz" "$mdir/ic_launcher.png"
  render_png "$ROOT/brand/magpie-icon.svg" "$legacy_sz" "$mdir/ic_launcher_round.png"
  render_png "$FG_SRC" "$fg_sz" "$mdir/ic_launcher_foreground.png"
done

mkdir -p "$ROOT/dist" "$ROOT/android/build/compiled_res" "$ROOT/android/build/gen" "$ROOT/android/build/classes" "$ROOT/android/build/dex"
rm -rf "$ROOT/android/assets/www"
mkdir -p "$ROOT/android/assets"
cp -r "$ROOT/web" "$ROOT/android/assets/www"
# What the perched magpie sees with (android/brain/README.md). The website does not need it.
mkdir "$ROOT/android/assets/www/brain"
cp "$ROOT"/android/brain/{*.js,*.mjs,*.wasm,*.onnx,LICENSE.txt} "$ROOT/android/assets/www/brain/"

"$BT/aapt2" compile --dir "$ROOT/android/res" -o "$ROOT/android/build/compiled_res/res.zip"
"$BT/aapt2" link \
  -o "$ROOT/android/build/magpie-unaligned.apk" \
  -I "$PLATFORM" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  -A "$ROOT/android/assets" \
  --java "$ROOT/android/build/gen" \
  --auto-add-overlay \
  "$ROOT/android/build/compiled_res/res.zip"

javac --release 11 \
  -classpath "$PLATFORM" \
  -d "$ROOT/android/build/classes" \
  "$ROOT/android/build/gen/com/chandellesoftworks/magpie/R.java" \
  "$ROOT"/android/src/com/chandellesoftworks/magpie/*.java

"$BT/d8" --min-api 26 --lib "$PLATFORM" --output "$ROOT/android/build/dex" \
  $(find "$ROOT/android/build/classes" -name "*.class")

(cd "$ROOT/android/build/dex" && zip -q -u "$ROOT/android/build/magpie-unaligned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$ROOT/android/build/magpie-unaligned.apk" "$ROOT/android/build/magpie-aligned.apk"

# Signing. Android installs an update over an existing app only when both are
# signed with the same key, so every release must use the one permanent Magpie
# release key. It is not in the repo: CI restores it from the GitHub secrets
# MAGPIE_KEYSTORE_BASE64 and MAGPIE_KEYSTORE_PASSWORD (see README, "Signing").
KEYSTORE="${MAGPIE_KEYSTORE:-$ROOT/android/magpie-release.jks}"
KEY_ALIAS="${MAGPIE_KEY_ALIAS:-magpie-release}"

if [ -f "$KEYSTORE" ] && [ -n "${MAGPIE_KEYSTORE_PASSWORD:-}" ]; then
  echo "Signing with the Magpie release key ($KEYSTORE)"
elif [ "${GITHUB_REF_TYPE:-}" = "tag" ]; then
  echo "ERROR: release key missing (keystore or MAGPIE_KEYSTORE_PASSWORD)." >&2
  echo "A release signed with any other key cannot update installed copies of Magpie." >&2
  exit 1
else
  # No release key here (a fork, or a local build without the password):
  # sign with a throwaway dev key so the APK still installs on a clean device.
  echo "WARNING: release key not available, signing with a local dev key." >&2
  echo "WARNING: this APK cannot update a released install of Magpie." >&2
  KEYSTORE="$ROOT/android/build/magpie-dev.jks"
  KEY_ALIAS="magpie-dev"
  export MAGPIE_KEYSTORE_PASSWORD="magpie-dev"
  if [ ! -f "$KEYSTORE" ]; then
    keytool -genkeypair \
      -keystore "$KEYSTORE" -storetype PKCS12 \
      -alias "$KEY_ALIAS" \
      -keyalg RSA -keysize 2048 -validity 10000 \
      -storepass "$MAGPIE_KEYSTORE_PASSWORD" \
      -dname "CN=Magpie dev build"
  fi
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass env:MAGPIE_KEYSTORE_PASSWORD \
  --key-pass env:MAGPIE_KEYSTORE_PASSWORD \
  --out "$ROOT/dist/Magpie-v${VERSION}.apk" \
  "$ROOT/android/build/magpie-aligned.apk"

# Prints the signer certificate digest; for the release key the SHA-256 is
# 737a54fa32ab72f18359f4b3642c285807a34c248aa0d6b608fea2075e9c9b2b
"$BT/apksigner" verify --verbose --print-certs "$ROOT/dist/Magpie-v${VERSION}.apk"
echo "Built $ROOT/dist/Magpie-v${VERSION}.apk"
