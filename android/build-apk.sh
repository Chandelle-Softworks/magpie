#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
VERSION="${MAGPIE_VERSION:-0.4.0}"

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
  "$ROOT/android/src/com/chandellesoftworks/magpie/MainActivity.java" \
  "$ROOT/android/src/com/chandellesoftworks/magpie/MagpieShareProvider.java"

"$BT/d8" --min-api 26 --lib "$PLATFORM" --output "$ROOT/android/build/dex" \
  $(find "$ROOT/android/build/classes" -name "*.class")

(cd "$ROOT/android/build/dex" && zip -q -u "$ROOT/android/build/magpie-unaligned.apk" classes.dex)
"$BT/zipalign" -f -p 4 "$ROOT/android/build/magpie-unaligned.apk" "$ROOT/android/build/magpie-aligned.apk"

KEYSTORE="$ROOT/android/magpie-release.jks"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias magpie-release \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass magpie2026 -keypass magpie2026 \
    -dname "CN=Chandelle Softworks, OU=Magpie, O=Chandelle Softworks, L=Stuarts Draft, ST=VA, C=US"
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias magpie-release \
  --ks-pass pass:magpie2026 \
  --key-pass pass:magpie2026 \
  --out "$ROOT/dist/Magpie-v${VERSION}.apk" \
  "$ROOT/android/build/magpie-aligned.apk"

"$BT/apksigner" verify --verbose "$ROOT/dist/Magpie-v${VERSION}.apk"
echo "Built $ROOT/dist/Magpie-v${VERSION}.apk"
