# Antimatter for Android

The Android client is a native Jetpack Compose application inside the Antimatter repository. It
uses the same flat Clay roles as the desktop renderer and treats a paired desktop host as the
authority for inference, tools, files, credentials, orchestration, and active turns.
The current Android package version is `0.1.0-alpha.2`, synchronized with the desktop release.

The current alpha provides the mobile application shell and its first real remote-host path:

- conversation drawer with Pinned, Projects, and Recent sections;
- chronological transcript with tool activity anchored beside the assistant text that caused it;
- explicit allow-once/decline controls for approval-gated tool activity;
- one unified composer with access and model controls;
- the shared card-based Model Library interaction;
- remote-workspace and settings surfaces;
- a dedicated preview surface for opaque host assets and sandboxed public HTTPS pages;
- in-app QR pairing with a manual paste fallback, no browser/deep-link handoff, pinned HTTPS,
  Android Keystore credential storage, reconnect, and
  cursor-based event replay;
- remote host/project/model/conversation bootstrap plus host-issued create, select, model-change,
  and pin operations (the typed wire contract also carries revision-safe rename and delete);
- live remote turns with text, liveness, tools, approvals, stop, and steering/follow-up;
- debug-only preview data for visual development. Release builds start disconnected.

It does **not** expose Electron IPC, host filesystem paths, provider credentials, or direct model
endpoints to the phone. The current transport connects to one explicitly enabled LAN or VPN
interface; it does not yet have an account-backed Internet relay or wake-on-demand service.
Attachment/preview asset transfer, direct terminal/orchestrator control, and durable notifications
after Android kills the application process also remain disabled. The host advertises only the
capabilities that are complete. The cross-platform boundary and reconnect rules are documented in
[`docs/remote-workspaces.md`](../docs/remote-workspaces.md).

## Build

Requirements:

- JDK 17 or newer
- Android SDK Platform 36.1
- Android SDK Build Tools 36.1.0

The Gradle wrapper downloads Gradle 9.6.0 and verifies the distribution checksum. From the
repository root, set `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) and make the JDK available through
`JAVA_HOME` or `PATH`, then run the complete Android gate:

```bash
ANDROID_HOME=/path/to/Android/Sdk \
JAVA_HOME=/path/to/jdk \
npm run android:verify
```

The gate runs unit tests, lints both variants, and assembles debug plus minified release APKs. The
debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`; the release output is
intentionally unsigned until the protected distribution environment supplies its signing key, so
it is a build-verification artifact rather than an installable release. The repository does not
track `local.properties`, signing properties or keys, APKs, Gradle caches, or IDE state.

Dependency versions are locked in `app/gradle.lockfile`, and resolved artifact checksums are kept
in `gradle/verification-metadata.xml`. When the version catalog changes, regenerate both with the
same complete task graph and review the lock/checksum diff:

```bash
cd android
./gradlew --no-daemon --write-locks --write-verification-metadata sha256 \
  :app:testDebugUnitTest :app:lintDebug :app:lintRelease :app:assembleDebug :app:assembleRelease
```

## Architecture boundary

`remote/RemoteWorkspaceContract.kt` intentionally speaks product commands rather than desktop IPC
channel names. A turn keeps four identities distinct: thread, request/run, visible response
message, and tool occurrence. Events carry an opaque host epoch plus a monotonically increasing
sequence, allowing a sleeping phone to reconnect with a cursor and resume without reconstructing
state or confusing a restarted host with the prior session.

Credentials remain host-owned. QR frames and pairing material remain transient, validated,
log-redacted inputs, and the complete device credential is encrypted with an Android Keystore-held
key before persistence.
Authenticated previews use opaque asset IDs instead of host paths; public pages are a distinct
HTTPS-only type and never receive workspace authorization. Workspace URLs require HTTPS without
embedded credentials.
