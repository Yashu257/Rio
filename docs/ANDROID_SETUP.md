# RIO — Android Setup

Status: **Not implemented yet** (Prompt 12 is a later phase; real-device testing is blocked by hardware).

Planned design (from the target architecture):
- React Native + TypeScript app talking to the same RIO backend.
- Secure login + device pairing (same pairing model as the Windows agent), task status, approval requests with push notifications, voice conversations, memory/project views, revocation from the Command Center.
- Android limits respected: no unrestricted control of other apps; background execution within Android's rules.

Prerequisite before building: backend API authentication (see SECURITY_GAP_REPORT.md gap 1) — the phone must never reach an unauthenticated backend.

This file will be replaced with real setup steps when the Android phase is built and tested on an actual device.

## Update (Master Build, 2026-11-18): companion backend API is implemented and tested
- Owner: POST /api/companion/pair/start -> one-time 6-digit code (10 min).
- Device: POST /api/companion/pair/complete {code, deviceName} -> device token (shown once; only its sha256 is stored).
- Device session (header X-Jarvis-Device): GET /api/companion/session/state · POST /api/companion/session/message · POST /api/companion/session/emergency-stop.
- Least privilege: companions run the same permission pipeline (Level-2 stops at Awaiting Approval) and can engage the emergency stop, but cannot approve tasks or resume from a stop — those are owner-only.
- Owner: GET /api/companion/devices · POST /api/companion/revoke {deviceId} (immediate effect, verified).
- The native Android client remains NOT BUILT: no Android SDK/emulator/device exists in this environment. The API above is its contract; capabilities marked desktop-online-dependent in the original guide still apply.

## Build status (2026-11-19): debug APK BUILT
- APK: `apps/android/app/build/outputs/apk/debug/app-debug.apk` (signed with the debug key, apksigner-verified).
- Build here: `bash apps/android/build-apk.sh` (manual aapt2/kotlinc/d8 pipeline — needed because the Gradle daemon is terminated by this sandbox's process supervision). On Karna's PC/Android Studio, open `apps/android/` and Run — the same sources build under Gradle (AGP 8.5.2, Kotlin 1.9.24).
- JVM unit tests: 3/3 pass (`ApiShapeTest`).
- Install on a phone: enable "Install via USB", `adb install app-debug.apk`, or copy the APK to the phone and open it.
- NOT yet done: running the app on an emulator or physical device (none available in this environment — no KVM). Pairing/chat/voice/stop flows are implemented against the tested companion API but their on-device behaviour is UNVERIFIED until installed on Karna's phone.
- The app stores its device token encrypted via AndroidKeyStore (AES-GCM); no provider keys exist in the APK; cleartext HTTP is enabled for LAN development only — use the production HTTPS URL (JARVIS_PUBLIC_URL) outside the home network.

## Release build & signing (added 2026-11-19, Final Completion Phase F)
- `apps/android/build-release.sh` runs the same manual pipeline as the debug
  build but stops **before signing**, producing
  `app/build/outputs/apk/release/app-release-unsigned.apk` (built and
  structure-verified 2026-11-19: package com.jarvis.companion, minSdk 26,
  targetSdk 34; apksigner correctly reports it unsigned). An unsigned APK
  cannot be installed — that is expected.
- A signed debug APK is **not** a production release. The release keystore
  is Karna's private credential: the assistant does not create or hold it.
- Owner signing procedure (run on your own machine, keep the keystore file
  and passwords private and backed up — losing them means losing the app's
  update identity):
  1. Create the keystore once:
     `keytool -genkeypair -keystore rio-release.jks -alias rio -keyalg RSA -keysize 2048 -validity 10000`
  2. Sign the unsigned release APK:
     `apksigner sign --ks rio-release.jks --out app-release.apk app/build/outputs/apk/release/app-release-unsigned.apk`
  3. Verify: `apksigner verify --print-certs app-release.apk`
  4. Install: `adb install app-release.apk` (or copy to the phone).
- Nothing is published anywhere by the build scripts; any store submission
  is a separate, owner-approved step that has not been taken.

## Android completion v0.2.0 (2026-11-19) — installable and feature-complete against the real backend
- **Version**: versionCode 2, versionName 0.2.0, package `com.jarvis.companion` (unchanged — installs over v0.1.0). Debug APK signed + verified; release APK built unsigned (owner signing below).
- **What's new in the app**: persistent conversation history (app-private storage, clearable in Status & Safety); server settings editable after pairing (Status & Safety → Server settings); task list flags items "Awaiting Approval" as owner-only; connection line auto-retries reads after network blips and refreshes when the app resumes.
- **Voice is the real RIO pipeline now** (was: on-device speech recognizer/TTS): the backend gained device-authenticated `POST /api/companion/session/transcribe` (local whisper.cpp) and `POST /api/companion/session/speak`, which proxy to the exact owner voice pipeline — so the phone records 16 kHz WAV (AudioRecord), gets a whisper transcription back, and plays replies generated by the backend voice service (cloned XTTS voice → Piper). The phone never runs the model. Speak can be interrupted (tap Speak again); long replies are spoken shortened (~480 chars) with a note in the chat; if the backend voice is unreachable the app falls back to the phone's device voice and says so in the chat. Microphone denial shows guidance (incl. the Settings path when permanently denied) and typing always remains available.
- **Address policy (security)**: the app refuses public `http://` backend addresses — remote backends must be `https://`. Plain HTTP is accepted only for localhost / *.local / private LAN ranges (10.*, 172.16–31.*, 192.168.*), i.e. the trusted-home-network setup. Enforcement is in `UrlPolicy` (JVM-tested, 6 cases) and applies to pairing, settings and every request. The manifest still declares cleartext traffic because Android needs the flag for LAN HTTP to work at all; the app-level policy is the real gate.
- **Connecting**: (1) same Wi-Fi: run RIO on the PC (`start-rio.bat`), find the PC's LAN IP (e.g. 192.168.1.10), start pairing on the desktop, enter `http://192.168.1.10:4177` + the code on the phone. The backend listens on the LAN via the PC — if pairing times out, allow Node.js through Windows Firewall for private networks. (2) Remote: NOT deployed — it needs a hosted HTTPS backend (owner approval + domain + the PRODUCTION_DEPLOYMENT guide). Do not port-forward 4177/4180/4191.
- **Permissions used**: INTERNET, RECORD_AUDIO (requested at first Talk tap, only used while recording). Nothing else.
- **Security verification (this phase)**: device token only in AndroidKeyStore-encrypted storage; DEX scan of the built APK found no API keys, tokens or passwords; companions still cannot approve (verified live: HTTP 401) or resume; companion emergency stop now also cancels backend voice generation; device tokens have no expiry by design (revocation is the control — owner-side, immediate, verified live).
- **Testing status**: JVM unit tests 11/11 (shapes + UrlPolicy + voice shapes). Live API integration vs the real backend: pairing, transcribe (exact text back), speak via Piper AND via the XTTS service (audio bytes verified), revoke → 401 — all PASS. On-device behaviour: **UNVERIFIED** — follow `docs/ANDROID_DEVICE_CHECKLIST.md` on the phone (14 items, all PENDING; notifications are NOT IMPLEMENTED — RIO has no push channel).
