#!/bin/sh
# What only the built APK shows of the app: that it installs on 64-bit and 32-bit ARM phones with Android 12 or later
# (PLT-50), and that it answers to the names the web-view app's notifications and home-screen icons hold (PLT-55).
# Run after `./gradlew assembleStagingDebug`.
set -eu
: "${ANDROID_HOME:?}"
apk=$(find "$(cd "$(dirname "$0")" && pwd)/build/outputs/apk/staging/debug" -name '*.apk' | head -n 1)
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -n 1)

"$tools/aapt2" dump badging "$apk" | grep -Eq "^(minSdkVersion|sdkVersion):'31'" || { echo "the oldest Android served is not 12" >&2; exit 1; }

# A native library built for one kind of processor is built for both of ARM's.
for library in $(unzip -Z1 "$apk" | sed -n 's|^lib/[^/]*/||p' | sort -u); do
  for abi in arm64-v8a armeabi-v7a; do
    unzip -Z1 "$apk" | grep -qx "lib/$abi/$library" || { echo "no $library for $abi" >&2; exit 1; }
  done
done

manifest=$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$apk")
for name in io.github.quaint666.gom.MainActivity io.github.quaint666.gom.NoticeReceiver; do
  printf '%s\n' "$manifest" | grep -Fq "=\"$name\"" || { echo "the manifest lacks $name" >&2; exit 1; }
done
