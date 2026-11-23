#!/bin/sh
set -eu

platform=${ANDROID_JAR:?Set ANDROID_JAR to the Android platform jar}
tools=${ANDROID_BUILD_TOOLS:?Set ANDROID_BUILD_TOOLS to the SDK build-tools directory}
cd "$(dirname "$0")"
mkdir -p build
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/classes" "$work/dex"

"$tools/aapt2" compile --dir res -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml -A assets \
    -o "$work/unsigned.apk" "$work/resources.zip"
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" src/MainActivity.java
jar cf "$work/classes.jar" -C "$work/classes" .
"$tools/d8" --lib "$platform" --min-api 24 --output "$work/dex" "$work/classes.jar"
zip -q -j "$work/unsigned.apk" "$work/dex/classes.dex"
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$work/aligned.apk"

if [ ! -f build/local-signing.p12 ]; then
    keytool -genkeypair -keystore build/local-signing.p12 -storetype PKCS12 \
        -storepass android -keypass android -alias videolibrary \
        -dname 'CN=Video Library Local Build' -keyalg RSA -keysize 2048 -validity 10000
fi
"$tools/apksigner" sign --ks build/local-signing.p12 --ks-pass pass:android \
    --out build/video-library.apk "$work/aligned.apk"
"$tools/apksigner" verify --verbose build/video-library.apk
