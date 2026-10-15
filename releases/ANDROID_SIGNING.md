# Android production signing

The Android v1 production identity lives on `exec-lich` under the `nyoung` account.
The repository contains only its public certificate and fingerprint:

- `android-release-certificate.pem`
- `android-signing.json`

The private identity is a PKCS12 keystore at
`/home/nyoung/.local/share/execute/signing/antimatter-android/release.p12`, alias
`antimatter`. Its password is read from the adjacent `release-password` file.
The identity directory is mode 700; the key and password files are mode 600. Keep
the identity in protected server backups: future Android upgrades require this
same key. Do not regenerate it for another release or copy it into release assets.

The certificate uses RSA 4096 with SHA256withRSA and the subject
`CN=Antimatter, O=Execute, C=US`. Its SHA-256 fingerprint is:

```text
9baaee2129b1bd0f21d6ef7559f825aaededaccd0f2c32ad0a5b3ce9a14b869a
```

The server's private Java runtime is OpenJDK 17.0.20.1 from Ubuntu 24.04's
`openjdk-17-jre-headless` package. The package was downloaded with APT and checked
against its repository SHA-256 before extraction. Its Java configuration symlinks
resolve within the extracted runtime. Android SDK Build Tools 36.1.0's
`apksigner.jar` was copied separately and verified with SHA-256:

```text
71e18adf733f5e112d1f062dbe6b0c2eb439a4d7c773d083c42a703c66f56df1
```

## Sign a verified release input

First assemble and verify the release from the reviewed commit. Keep the exact
unsigned APK and its provenance receipt for the release importer. Align a copy
with the pinned SDK's `zipalign` before uploading it to a private staging directory
on `exec-lich`:

```bash
"$ANDROID_HOME/build-tools/36.1.0/zipalign" -P 16 -f 4 app-release-unsigned.apk app-release-aligned.apk
```

Run the following on `exec-lich` as `nyoung`, from that staging directory. Passwords
are read directly from their protected file, never from command arguments or logs.
This PKCS12 identity uses the same password for the keystore and its private key.
Supply only `--ks-pass`; omitting `--key-pass` reuses that password. Passing the same
one-line file to both options makes `apksigner` try to read a nonexistent second
line. Disable v4 signing so the handoff consists of the APK without a separate
`.idsig` file, and refuse debuggable APKs when using the production identity.

```bash
set -eu
umask 077
signing_root="$HOME/.local/share/execute/signing/antimatter-android"
signing_tools="$HOME/.local/share/execute/signing-tools"
signing_java="$signing_tools/jre17/usr/lib/jvm/java-17-openjdk-amd64/bin/java"
signing_jar="$signing_tools/apksigner-36.1.0.jar"
test ! -e app-release-signed.apk
"$signing_java" -jar "$signing_jar" sign \
  --ks "$signing_root/release.p12" \
  --ks-key-alias antimatter \
  --ks-pass "file:$signing_root/release-password" \
  --v4-signing-enabled false \
  --debuggable-apk-permitted false \
  --out app-release-signed.apk app-release-aligned.apk
"$signing_java" -jar "$signing_jar" verify --verbose --print-certs app-release-signed.apk
```

Import only after the release gate confirms this certificate pin, package identity,
version, non-debuggable flag, and unchanged APK payload against the retained unsigned
input. This production identity is distinct from Android's debug key; a debug-signed
test installation cannot be upgraded in place with the production APK.
