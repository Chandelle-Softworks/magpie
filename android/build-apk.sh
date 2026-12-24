#!/usr/bin/env bash
# Builds dist/Magpie-unsigned.apk, on Linux, a Mac or Windows (Git Bash). Signing is release-kit's job: README, "Signing".
# The launcher icons in res/mipmap-*dpi are drawn from brand/magpie-icon.svg and magpie-icon-foreground.svg. Draw them again when those change.
set -euo pipefail
cd "$(dirname "$0")/.."

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
tools="$(ls -d "$sdk"/build-tools/[0-9]* 2>/dev/null | sort -V | tail -n 1)"
platform="$(ls "$sdk"/platforms/android-35/android.jar 2>/dev/null || ls "$sdk"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -n 1)"
if [ -z "$tools" ] || [ -z "$platform" ]; then echo "ERROR: no Android build-tools or platform under $sdk" >&2; exit 1; fi

b=android/build/apk
rm -rf "$b"
mkdir -p "$b"/{gen,classes,dex,packed/assets,plain} dist

"$tools/aapt2" compile --dir android/res -o "$b/res.zip"
"$tools/aapt2" link -o "$b/magpie.apk" -I "$platform" --manifest android/AndroidManifest.xml --java "$b/gen" --auto-add-overlay "$b/res.zip"
javac -encoding UTF-8 --release 11 -classpath "$platform" -d "$b/classes" "$b/gen/com/chandellesoftworks/magpie/R.java" android/src/com/chandellesoftworks/magpie/*.java
find "$b/classes" -name '*.class' > "$b/classes.txt"
java -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 26 --lib "$platform" --output "$b/dex" "@$b/classes.txt"

# The web app goes in with jar: aapt2 on Windows writes backslashes into the paths, and the app then finds nothing.
cp -r web "$b/packed/assets/www"
# What the perched magpie sees with (android/brain/README.md). The website does not need it.
mkdir "$b/packed/assets/www/brain"
cp android/brain/{*.js,*.mjs,*.wasm,*.onnx,LICENSE.txt} "$b/packed/assets/www/brain/"
# Sounds and pictures are packed as they are: Android plays and shows them straight from the APK.
(cd "$b/packed" && find assets -name '*.wav' -o -name '*.png' | while read -r f; do mkdir -p "../plain/$(dirname "$f")"; mv "$f" "../plain/$f"; done)
cp "$b/dex/classes.dex" "$b/packed/"
jar uf "$b/magpie.apk" -C "$b/packed" classes.dex -C "$b/packed" assets
jar u0f "$b/magpie.apk" -C "$b/plain" assets

"$tools/zipalign" -f -p 4 "$b/magpie.apk" dist/Magpie-unsigned.apk
echo "Built dist/Magpie-unsigned.apk"
