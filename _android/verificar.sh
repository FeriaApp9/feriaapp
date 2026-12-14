#!/usr/bin/env bash
# Requiere Android SDK Build Tools en PATH y Python 3.
set -euo pipefail
apk=${1:?Indicá la ruta del APK firmado}
here=$(cd "$(dirname "$0")" && pwd)
zipalign -c 4 "$apk"
signers=$(apksigner verify --verbose --print-certs "$apk")
printf '%s\n' "$signers" | grep -q '^Number of signers: 1$'
sha=$(printf '%s\n' "$signers" | awk '/^Signer #1 certificate SHA-256 digest:/ {print $NF}')
info=$(aapt dump badging "$apk")
pkg=$(printf '%s\n' "$info" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")
python3 - "$here/dominio/.well-known/assetlinks.json" "$pkg" "$sha" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as f:
    statements = json.load(f)
for s in statements:
    dest = s["target"]
    if (dest["namespace"] == "android_app"
            and dest["package_name"] == sys.argv[2]
            and "delegate_permission/common.handle_all_urls" in s["relation"]
            and sys.argv[3] in [fp.replace(":", "").lower() for fp in dest["sha256_cert_fingerprints"]]):
        break
else:
    sys.exit("La firma o el identificador no coincide con la asociación de la beta.")
PY
grep -F "launchable-activity: name='io.github.feriaapp9.feriaapp.FeriaActivity'" <<<"$info" >/dev/null
manifest=$(aapt dump xmltree "$apk" AndroidManifest.xml)
grep -F '"com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity"' <<<"$manifest" >/dev/null || {
    echo 'Falta la actividad que Android Browser Helper necesita para abrir los ajustes del sitio.' >&2
    exit 1
}
resources=$(aapt2 dump resources "$apk")
grep -F '"https://feriaapp9.github.io/feriaapp/cloud.html"' <<<"$resources" >/dev/null
printf 'APK verificado (%s). Firma, alineación, actividad y URL correctas.\n' "$pkg"
