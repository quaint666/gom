#!/bin/sh
# Every native library the module puts into an app must load on 16 KB pages (Google Play, from February 2027): each of its
# loadable parts aligned to 16 KB, and stored so in the APK. Only 64-bit processors have such pages, so the 32-bit ARM library is
# checked to be there, not for its alignment. Run after `./gradlew :mls:assembleRelease :mls:pages16kDebugAndroidTest`.
set -eu
: "${ANDROID_HOME:?}"
build=$(cd "$(dirname "$0")" && pwd)/build
aar=$build/outputs/aar/mls-release.aar
apk=$(find "$build/outputs/apk/androidTest" -name '*.apk' | head -n 1)
ndk=$(find "$ANDROID_HOME/ndk" -mindepth 1 -maxdepth 1 | sort -V | tail -n 1)
tools=$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 | sort -V | tail -n 1)
readelf=$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unzip -q "$aar" 'jni/*' -d "$work/aar"
# The APK holds JNA's library too.
unzip -q "$apk" 'lib/*' -d "$work/apk"

for abi in arm64-v8a armeabi-v7a x86_64; do
  [ -f "$work/aar/jni/$abi/libgom_mls.so" ] || { echo "no library for $abi" >&2; exit 1; }
done

for so in "$work"/aar/jni/arm64-v8a/*.so "$work"/aar/jni/x86_64/*.so "$work"/apk/lib/arm64-v8a/*.so "$work"/apk/lib/x86_64/*.so; do
  name=${so#"$work"/}
  echo "$name"
  "$readelf" -lW "$so" | awk '$1 == "LOAD" { print "  LOAD align " $NF; n++; if ($NF != "0x4000" && $NF != "0x10000") bad = 1 } END { exit bad || !n }' \
    || { echo "not aligned for 16 KB pages: $name" >&2; exit 1; }
done

"$tools/zipalign" -c -P 16 -v 4 "$apk" | grep -E '\.so|Verification'
