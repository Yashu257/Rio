#!/usr/bin/env bash
# RIO Companion — manual RELEASE (unsigned) APK build.
# Same pipeline as build-apk.sh but stops before signing: a release APK must
# be signed with the OWNER'S private release keystore, which must never be
# created or held by the assistant. Signing commands: docs/ANDROID_SETUP.md
# ("Release signing"). Output: app/build/outputs/apk/release/app-release-unsigned.apk
set -euo pipefail
cd "$(dirname "$0")"

ANDROID_HOME="${ANDROID_HOME:-$HOME/workspace/jarvis/tools/android/sdk}"
JAVA_HOME="${JAVA_HOME:-$HOME/workspace/jarvis/tools/android/jdk-17.0.21+9}"
KOTLINC="${KOTLINC:-$HOME/workspace/jarvis/tools/android/kotlinc/bin/kotlinc}"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$ANDROID_HOME/build-tools/34.0.0"
AJAR="$ANDROID_HOME/platforms/android-34/android.jar"
OUT=build/manual-release
rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes"

echo "[1/5] aapt2: compile + link resources/manifest"
"$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip" 2>/dev/null || "$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/app-unsigned.apk" -I "$AJAR" --manifest app/src/main/AndroidManifest.xml \
  --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 34 --version-code 2 --version-name 0.2.0 "$OUT/res.zip"

echo "[2/5] kotlinc: compile app sources"
"$KOTLINC" -cp "$AJAR" -d "$OUT/classes" $(find app/src/main/java -name '*.kt') $(find "$OUT/gen" -name '*.java')

echo "[3/5] d8: dex"
mkdir -p "$OUT/dex"
"$BT/d8" --lib "$AJAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class') "$HOME/workspace/jarvis/tools/android/kotlinc/lib/kotlin-stdlib.jar"

echo "[4/5] package dex + zipalign (NO signing — owner signs the release)"
cp "$OUT/app-unsigned.apk" "$OUT/app.apk"
(cd "$OUT/dex" && zip -q "../app.apk" classes.dex)
mkdir -p app/build/outputs/apk/release
"$BT/zipalign" -f 4 "$OUT/app.apk" app/build/outputs/apk/release/app-release-unsigned.apk

echo "[5/5] verify structure (apksigner will report NOT signed — expected for this artifact)"
"$BT/aapt2" dump badging app/build/outputs/apk/release/app-release-unsigned.apk | head -3
"$BT/apksigner" verify app/build/outputs/apk/release/app-release-unsigned.apk 2>&1 | head -2 || true
ls -la app/build/outputs/apk/release/app-release-unsigned.apk
echo "UNSIGNED RELEASE APK OK -> apps/android/app/build/outputs/apk/release/app-release-unsigned.apk"
echo "Next (owner only): sign with your release keystore — see docs/ANDROID_SETUP.md 'Release signing'."
