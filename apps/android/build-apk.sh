#!/usr/bin/env bash
# RIO Companion — manual debug APK build (no Gradle daemon required).
# Uses only the Android SDK build-tools + the Kotlin compiler, so it works in
# restricted CI/sandbox environments where the Gradle daemon cannot run.
# On a normal dev machine, `gradle assembleDebug` (wrapper) does the same job.
set -euo pipefail
cd "$(dirname "$0")"

ANDROID_HOME="${ANDROID_HOME:-$HOME/workspace/jarvis/tools/android/sdk}"
JAVA_HOME="${JAVA_HOME:-$HOME/workspace/jarvis/tools/android/jdk-17.0.21+9}"
KOTLINC="${KOTLINC:-$HOME/workspace/jarvis/tools/android/kotlinc/bin/kotlinc}"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$ANDROID_HOME/build-tools/34.0.0"
AJAR="$ANDROID_HOME/platforms/android-34/android.jar"
OUT=build/manual
rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes"

echo "[1/6] aapt2: compile + link resources/manifest"
"$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip" 2>/dev/null || "$BT/aapt2" compile --dir app/src/main/res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/app-unsigned.apk" -I "$AJAR" --manifest app/src/main/AndroidManifest.xml \
  --java "$OUT/gen" --min-sdk-version 26 --target-sdk-version 34 --version-code 2 --version-name 0.2.0 "$OUT/res.zip"

echo "[2/6] kotlinc: compile app sources"
"$KOTLINC" -cp "$AJAR" -d "$OUT/classes" $(find app/src/main/java -name '*.kt') $(find "$OUT/gen" -name '*.java')

echo "[3/6] d8: dex"
mkdir -p "$OUT/dex"
"$BT/d8" --lib "$AJAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class') "$HOME/workspace/jarvis/tools/android/kotlinc/lib/kotlin-stdlib.jar"

echo "[4/6] package dex into APK"
cp "$OUT/app-unsigned.apk" "$OUT/app.apk"
(cd "$OUT/dex" && zip -q "../app.apk" classes.dex)

echo "[5/6] zipalign + sign (debug key)"
[ -f "$OUT/debug.keystore" ] || "$JAVA_HOME/bin/keytool" -genkeypair -keystore "$OUT/debug.keystore" -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=RIO,C=IN" >/dev/null 2>&1
"$BT/zipalign" -f 4 "$OUT/app.apk" "$OUT/app-aligned.apk"
mkdir -p app/build/outputs/apk/debug
"$BT/apksigner" sign --ks "$OUT/debug.keystore" --ks-pass pass:android --key-pass pass:android --out app/build/outputs/apk/debug/app-debug.apk "$OUT/app-aligned.apk"

echo "[6/6] verify"
"$BT/apksigner" verify app/build/outputs/apk/debug/app-debug.apk
ls -la app/build/outputs/apk/debug/app-debug.apk
echo "APK BUILD OK -> apps/android/app/build/outputs/apk/debug/app-debug.apk"
