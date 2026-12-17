# Capture APK without root

The corrected signed APK is
[`artifacts/yatv-no-pinning-fixed.apk`](../artifacts/yatv-no-pinning-fixed.apk)
(8,816,077 bytes). Its launcher label is **YATV Capture**, its package remains
`ver3.ycntivi.off`, and it retains version `3.1` / versionCode `4`.

The earlier `yatv-no-pinning.apk` has a resource packaging error that causes an
immediate launch crash. Use the corrected file above.

## Install and capture

1. If the earlier **YATV Capture** build is installed, install this corrected
   APK over it as an update. Both capture builds use the same signing key, so
   uninstalling is unnecessary. If the official YATV app is installed, uninstall
   it first: its signing certificate differs, and uninstalling clears its local
   data.
2. Install `yatv-no-pinning-fixed.apk` using Android's package installer.
3. Install the capture tool's CA certificate through Android Settings as a
   **CA certificate** in the user certificate store. It does not need to be a
   system certificate, and root is not required.
4. Enable HTTPS decryption in the capture tool. Start its local VPN capture,
   or configure the phone's Wi-Fi proxy for a computer running the proxy.
   Select **YATV Capture** if the tool filters traffic by application.
5. Open YATV Capture and reopen the channel or event to capture its requests.

The patch enables proxy inspection of HTTPS. Successful API response bodies
still have YATV's application-level base64/XOR encoding; use the captured `t`
header and the existing `decryptPayload(body, t)` function to decode them.
Cloudflare can still return HTTP 403; this build does not change that rule.

When YATV hands playback to **YTV PRO** (`com.ytv.pronew`), the external player
makes its own `channel/{id}` and `event/{id}` requests over HTTP. Include that
package in the capture tool's app filter; changing YATV's trust configuration
does not change the external player. HTTP detail responses need no TLS
decryption and use the same response decoder in the live checks. See the
[external-player findings](player-capture.md#ytv-pro-external-player-handoff).

## Changes and checks

- Added an application network security configuration that trusts both system
  and user-installed CAs, with `overridePins="true"` for user CAs.
- Replaced the bundled OkHttp certificate-pin check
  `D9.f.a(String, i9.a)` with an immediate return.
- Set the launcher label to `YATV Capture` and signed it with a local RSA key.
- Preserved all 1,029 original resource files, all 5,261 original resource IDs,
  the primary DEX, native libraries for all four bundled ABIs, assets, and other
  existing ZIP-entry contents apart from signatures.
  The patched entries are the manifest, resource table, secondary DEX, and
  added trust configuration; signing metadata is regenerated.
- The APK contains no Frida gadget and no earlier diagnostic JSONL logger.

The original client constructs its default OkHttp certificate pinner with an
empty pin set. Its normal Android trust configuration excludes user CAs at
target SDK 34. The user-CA configuration is therefore the relevant change for
ordinary proxy certificates; the pin-check patch also makes the bundled
OkHttp check unconditional.

Android SDK `apksigner verify --verbose --print-certs` verifies the v1, v2,
and v3 signatures. ZIP alignment passed. SDK inspection of the final signed
APK confirms the manifest reference, both CA sources, and the `return-void`
pin-check body. On Android 10 / API 29 / x86_64, the corrected APK successfully
updated the earlier capture build, completed a cold launch, and reached
`dev.google.yacinetv.ui.main.MainActivity`. The process remained running and
the crash buffer was empty after launch. The installed APK's device hash and
an actual HTTPS proxy capture were not verified in this run.

Resource checks require all 1,030 referenced files to exist and all original
IDs to retain their names. The old build referenced 919 missing resource files;
its launch was reproduced on Android 10 with a `Resources$NotFoundException`
for `res/drawable/abc_vector_test.xml`. The corrected build appends the capture
XML to the original table, preserving its existing resource paths and IDs.
All 5,261 original resource values and configurations also match the original
APK's SDK resource dump. The portable
[verification report](../artifacts/yatv-no-pinning-fixed-validation.json)
records the artifact hash, launch result, and remaining limits.

APK SHA-256:

```text
f56f9b159d9686797fd7ea4c2b8b44baae713f463fff5fc0a8b445e72dd7831e
```

Local signing certificate SHA-256:

```text
9ec4b962ccbac1bd76afb043c45412d742e77e0e12de41a4d9ef595f2f56510b
```

Build metadata and checksum are in
[`yatv-no-pinning-fixed.json`](../artifacts/yatv-no-pinning-fixed.json) and
[`yatv-no-pinning-fixed.apk.sha256`](../artifacts/yatv-no-pinning-fixed.apk.sha256).

## Rebuild

The build script accepts only the original supplied APK's SHA-256. It decodes a
fresh copy, applies the two capture changes, rebuilds, aligns, signs, and checks
the output. Signing keys remain in the supplied private key directory.

```sh
python3 scripts/build-capture-apk.py \
  --input "$PWD/yatv.apk" \
  --output "$PWD/artifacts/yatv-no-pinning-rebuilt.apk" \
  --apktool /tmp/opencode/yatv-runtime/apktool_3.0.3.jar \
  --sdk /data/home/zuh/.cache/zuhbook-android-sdk \
  --java-home /data/home/zuh/.local/share/java-21 \
  --key-dir /tmp/opencode/yatv-no-pinning/signing
```

Apktool `3.0.3`, Android SDK build tools `35.0.0`, Java 21, and Python 3.11+
were used. The build refuses to overwrite an existing output APK.
