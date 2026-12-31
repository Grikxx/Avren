#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tools="${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}"
android="${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}"
out="${AVREN_ANDROID_OUT:-../../release/android}"
version=$(node -p "require('../desktop/package.json').version")
grep -q "android:versionName=\"$version\"" AndroidManifest.xml || { echo 'Check Android versionName.'; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
test -s ../../apps/web/out/index.html || { echo 'Run npm run build before packaging.'; exit 1; }
node ../../scripts/native-tools.mjs android
mkdir -p "$out" "$work/classes" "$work/dex"
cp -R res "$work/res"
"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$android" --manifest AndroidManifest.xml -o "$work/base.apk" "$work/resources.zip"
node > "$work/Hosts.java" <<'JS'
const {api, web} = require("../../apps/web/lib/origins.json");
for (const host of [api, web]) {
  if (new URL(host).origin !== host || !host.startsWith("https://")) throw Error("Invalid release origin");
}
console.log(`package app.avren.music;
final class Hosts {
  static final String API = ${JSON.stringify(api)};
  static final String WEB = ${JSON.stringify(web)};
}`);
JS
javac --release 11 -classpath "$android" -d "$work/classes" MainActivity.java PlayerHost.java PlaybackService.java PlaybackMonitor.java AudioBody.java DeviceAudio.java SpotifyLocal.java MetaProxy.java "$work/Hosts.java"
jar cf "$work/classes.jar" -C "$work/classes" .
"$tools/d8" --min-api 26 --lib "$android" --output "$work/dex" "$work/classes.jar"
# aapt skips asset directories beginning with an underscore, including _next.
mkdir -p "$work/assets"
cp -R ../../apps/web/out/. "$work/assets/"
cp ../desktop/spotify-preload.cjs "$work/assets/"
rm -f "$work/assets/sw.js"
cp ../../release/tools/{yt-dlp,THIRD_PARTY.txt} "$work/assets/"
unzip -qo ../../release/tools/python.aar 'jni/*/libpython*.so' 'jni/*/libqjs.so' -d "$work"
mv "$work/jni" "$work/lib"
jar uf "$work/base.apk" -C "$work/dex" classes.dex -C "$work" assets -C "$work" lib
"$tools/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
if [[ -z "${AVREN_KEYSTORE:-}" ]]; then
  export AVREN_KEYSTORE="$out/dev.keystore" AVREN_STORE_PASS=android
  if [[ ! -f "$AVREN_KEYSTORE" ]]; then
    keytool -genkeypair -keystore "$AVREN_KEYSTORE" -alias avren -storepass:env AVREN_STORE_PASS -keyalg RSA -keysize 3072 -validity 3650 -dname "CN=Avren local testing"
  fi
  file="$out/Avren-${version}-dev.apk"
else
  file="$out/Avren-${version}.apk"
fi
"$tools/apksigner" sign --ks "$AVREN_KEYSTORE" --ks-pass env:AVREN_STORE_PASS --out "$file" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$file"
echo "$file"
