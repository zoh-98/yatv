# External player handoff and stream capture

The separate YTV PRO player uses HTTP for stream details, while the original
YATV client uses HTTPS. Live Node checks now return stream data over HTTP with
the existing decoder. The phone's captured HTTP event request corroborates the
external-player path. The earlier HTTPS 403 investigation remains below as
historical evidence; neither API success nor static player analysis establishes
successful media playback on this host.

## Findings for the supplied APK

APK SHA-256:
`0cbc222443477b45edbfd4d15033868d910d3758cae38c22204771677ec2de1b`.

- `PlayerActivity.M()` reads the incoming intent. Type `1` supplies a channel
  ID to `PlayerViewModel`; type `2` supplies an event ID. Type `3` already has
  a direct URI and optional `ua` extra, which it wraps in a stream record.
- `PlayerViewModel` uses `E8.f`, whose observed service declarations are
  `GET channel/{id}` and `GET event/{id}`. The normal channel/event flow still
  depends on stream details from the API.
- `PlayerActivity.N(Stream)` receives the selected stream's URL, headers,
  User-Agent, and optional DRM configuration. For `urlType == 2`, it calls
  the native `C.wma(...)` method with app configuration and a GMT timestamp,
  then passes its output and the supplied URL into `o5.f.b(...)`.
- The resulting URL is stored in raw DEX field `PlayerActivity.J`, and the
  effective User-Agent in field `L`. The app then creates an ExoPlayer media
  source. Capturing after this method returns therefore includes the app's
  URL processing and User-Agent fallback.

## YTV PRO external-player handoff

The supplied `ytv-player-pro.xapk` is a separate build from the earlier YATV
APK. Its base APK SHA-256 is
`f3301529f6147a703317ecf32c744585f94bee6775300e497f2d95ecdcef0a34`;
package `com.ytv.pronew`, version `15.0` (versionCode `18`). XAPK SHA-256:
`3eb4fe995c55cd9e4d9fcbc15f29d4bd8589eb1a370301ebef4557521b331f2d`.
Static DEX inspection establishes the handoff and player flow:

- When the configuration's player type is `2`, YATV delegates `id` (a long)
  and `type` (an int) to the configured external player's splash activity.
  The player forwards those extras to
  `dev.google.ytvclib.ui.main.PlayerActivity`.
- Type `1` requests `GET channel/{id}`; type `2` requests `GET event/{id}`.
  The player's API interceptor sets `Accept: application/json`, its response
  interceptor decodes successful bodies with native `C.dec(body, t)`, and the
  service requests are declared in `xb.f`.
- Its bundled Retrofit template is `http://def.yacinelive.com/api/`. Firebase
  Remote Config entry `defaults` can replace the host while preserving the
  configured URL scheme. The XAPK's Firebase project is `ycntv-7a08e` and its
  player app ID is `1:692330584196:android:df021404468b881f04cad1`.
- Returned stream records contain a URL, `url_type`, headers, User-Agent, and
  optional DRM. The player only calls native `C.wma(...)` to append a suffix
  for type `2`; its string-combination helper is simple concatenation. Other
  types that reach player preparation keep the supplied URL. URL modes `4`
  and `5` route to YouTube and a WebActivity respectively. Empty User-Agent
  falls back to the player's bundled desktop Chrome value.
- This player APK's native library differs from YATV's native library. The
  identical response decoder has not been established by disassembling the
  player library. However, the successful live player-API bodies below decode
  with the existing Node decoder, which verifies compatibility for those
  responses.
- URL type `6` routes through a WebView: it splits `URL$$match`, defaults the
  match to `m3u8`, detects matching media requests, and passes the detected
  request URL and headers to the player preparation method. This is the path to
  use for capturing a WebView-discovered final media URL rather than merely
  the original WebView page URL.

The target was inspected statically; it was not run on Android. The findings
below are live HTTP requests made from Node using the player's Firebase
identity/configuration, not an Android-player runtime capture. At `2026-12-09`
the current YATV Firebase default host was `def90.ycnapi.com`:

| Probe | HTTP | HTTPS |
| --- | --- | --- |
| `/api/config/player` | 200; response decrypted | 200; response decrypted |
| `/api/channel/1424` | 200; response decrypted | 403; Cloudflare HTML |
| `/api/event/2863227528` | 200; response decrypted | 403; Cloudflare HTML |

Using the player's Firebase identity and YATV's Node client, a probe of
`event/2863227528` succeeded over HTTP and failed over HTTPS. A separate probe
using the client's default YATV Firebase identity fetched the caller's exact
endpoint `http://def90.ycnapi.com/api/event/2863227537`; it returned 200 and the
existing decoder parsed three stream records (HD, SD, Low). All were
`url_type: 3`, with signed media URLs, `Referer` and `User-Agent` headers, and
no DRM. A headless Chromium check found the `1424` channel's `.m3u8` response and
`.pdf` transport-stream segments were cross-origin-readable with `Access-Control-Allow-Origin: *`.
With the old website's direct `<video src="…m3u8">` approach, Chromium reported
`NotSupportedError` and `MEDIA_ERR_SRC_NOT_SUPPORTED`, despite advertising
native HLS support. Loading the same channel through hls.js and Media Source
Extensions yielded decoded HLS segments and advancing video time. This
establishes successful playback in this browser environment for that tested
channel. The corrected website path also played the event SD stream at 640×360
through its actual player UI. This does not establish playback of every returned
stream or every client's codec support. Stream URLs expire and are not repeated
here.

At one check, schedule request `/api/events` over HTTP returned 403 while
the event detail request returned 200. The final check used the original app's
HTTPS scheme for schedules and the external player's HTTP scheme for details;
both returned 200, with 16 schedule entries and three event streams. The client
keeps separate app/player templates, retrieves Firebase's current host before
each request, and respects a caller-supplied base URL for both. The Cloudflare
rule remains unverified.

For a standalone live event-detail check, run:

```sh
node check-stream.mjs event 2863227537
```

The script discovers the API URL from Firebase before each API call and prints
the decrypted body. To check a channel, use `node check-stream.mjs channel 1424`
or the original shorthand `node check-stream.mjs 1424`. Set `YATV_API_URL` to
pin a particular API base URL; fixed URL mode skips Firebase discovery.

The website gets stream details through its same-origin backend. The media
server provides permissive CORS headers on the tested manifest and segments, so
the browser can fetch them without setting the API's Android-specific Referer
and User-Agent. The corrected website player routes HLS through hls.js/MSE
rather than relying on Chromium's native-HLS support. Actual playback can still
vary by browser codec support and by individual streams.

This explains why filtering a phone capture only to the YATV package can miss
stream-detail requests: they belong to `com.ytv.pronew` after the handoff.
Include the external-player package in the capture. Its HTTP API calls do not
require TLS decryption. The supplied YATV Capture APK changes only
`ver3.ycntivi.off`; it does not alter the separate player's HTTPS certificate
trust.

The [portable investigation result](ytv-player-pro-result.json) records target
hashes, static Evidence IDs, the protocol comparison, and final backend checks
without including expiring stream tokens.

## Earlier YATV emulator capture

The YATV internal-player findings are static observations. The original YATV
APK was also run on a rooted Android 10 emulator on 2026-12-09, using a
diagnostic copy with logging inserted at its existing request, response,
decryption, and player call sites. That run captured real detail requests over
HTTPS; Cloudflare blocked them before they supplied stream data. No working
stream or final playback URL was obtained in that capture. The user's successful
phone playback remains a separate observation that this emulator run did not
reproduce.

`prepared: true` in the Frida hook means the preparation method returned,
rather than confirming that video actually started. The URL is the media-source
input; redirects and later segment requests may differ.

## Observed Android requests and Node comparison

The emulator's saved Firebase configuration and the Node client's fresh Firebase
lookup both selected `def90.ycnapi.com`. The capture shows the app replacing
its embedded `deft.yacinelive.com` hostname with this current hostname before
network I/O. Its final channel request was:

```http
GET /api/channel/1424
Host: def90.ycnapi.com
Accept: application/json
Connection: Keep-Alive
Accept-Encoding: gzip
User-Agent: okhttp/4.12.0
```

The header lines are the app's OkHttp request object immediately before the
network call. They are not a packet capture: HTTP/2 can normalize or omit
connection-specific headers on the wire. No Authorization or Cookie header
was present in this request object.

| Request | Android app | Node with captured app headers |
| --- | --- | --- |
| `/api/config?code=` | 200; native decryption produced JSON | Not included in this comparison |
| `/api/categories` | 200; native decryption produced JSON | Not included in this comparison |
| `/api/events` | Not triggered in this capture | 200; decoded successfully |
| `/api/channel/1424` | 403; Cloudflare HTML | 403; Cloudflare HTML |
| `/api/event/2863227528` | 403; Cloudflare HTML | 403; Cloudflare HTML |

The captured Android configuration and categories payloads also decode
byte-for-byte to the same strings through the Node `decryptPayload` function.
This verifies the implemented base64/XOR decoding against this app's native
decoder for these two live successful responses.

The Android channel response had `server: cloudflare`,
`content-type: text/html; charset=UTF-8`, and Ray ID
`a671efc87cf505a0-IAD`. A fresh Node run using the captured request headers
returned Ray ID `a671f33e2cea87ac-IAD` for the same channel, and
`a671f33e8d3987ac-IAD` for the event. The blocked Node response title was
`Attention Required! | Cloudflare`.

These observations establish that this host's Android app also encounters the
detail-endpoint block. They do not identify Cloudflare's rule or establish why
the phone succeeds. A difference in network egress, device state, app build,
or request context remains possible. Copying the observed headers does not
resolve the block, and a 403 HTML page supplies no stream URL to decrypt or
transform. No player-selection or media-source-input event occurred in the
captured detail-request attempts.

Local investigation artifacts are under `/tmp/opencode/yatv-runtime/`:

- `android-capture.jsonl`: actual app request/response and decryption records;
  repeated chain indices represent interceptor stages, not separate requests.
- `node-captured-headers-results.json`: replayed header set and Node response
  headers/bodies, with Firebase discovery performed before each API call.
- `node-channel-1424.log`: standalone `check-stream.mjs` live result.
- `diagnostic-src/yatv/diagnostic/Capture.java`, `patch-diagnostic.py`, and
  `build-diagnostic.py`: logging helper and reproducible diagnostic-copy build.
- `original-app-data.tar`: emulator app-data backup taken before instrumentation.

A portable summary without raw configuration bodies is saved alongside this
guide in [`android-runtime-result.json`](android-runtime-result.json).

Raw captures are local files with mode `0600`; configuration bodies can include
operational values. The logging copy preserves the original manifest,
resources, native libraries, and assets, changes `classes.dex` and
`classes2.dex`, and adds a helper `classes3.dex`. It was loaded only on the
task's rooted emulator. This is a modified-code execution observation, not
a successful Frida attachment to an unmodified process.

The emulator's virtual clock drifts under software instruction counting. Use
the captured server `date` header for comparison with host-side Node requests;
`timestampMs` is the guest clock. Early diagnostic error-body records contain
only the first HTML line because the initial probe used Okio's line reader.
The final probe reads a bounded UTF-8 buffer copy and includes the complete
4,545-character Cloudflare page. It leaves the app's response buffer intact.

The task emulator booted successfully with one virtual CPU and software
instruction counting; hardware acceleration is unavailable on this host:

```sh
ANDROID_I_WANT_MY_TCG=yes emulator -avd zuhbook-test -port 5580 \
  -no-window -no-audio -no-boot-anim -no-snapshot -accel off \
  -gpu swiftshader -feature -Vulkan -memory 2048 -cores 1 \
  -skin 320x568 -no-sim -qemu -icount shift=3,align=off,sleep=on
```

The installed APK was confirmed as version `3.1`, versionCode `4`, using
`x86_64`. Matching Frida client/server version `17.23.2` could communicate
with the device, but attachment timed out even after disabling server
preloading and temporarily setting SELinux permissive. SELinux was returned
to enforcing before the diagnostic APK capture. No SDK image replacement or
AVD data wipe was performed.

After capture, the original installed APK and saved compiled-code directory
were restored. The installed APK's SHA-256 matched the supplied original,
SELinux was enforcing, and the task-started emulator was stopped. The local
`restoration-result.json` and `restore-emulator.log` record the restoration.

## Capture with Frida

For a phone without root, the separate
[signed capture APK](capture-apk.md) trusts user-installed proxy certificates
and disables the bundled OkHttp pin check. It captures HTTPS through your proxy
tool; the successful API response bodies retain their application encoding.

`capture-player.js` is a Frida JavaScript hook for the supplied APK. It runs
inside the Android process. Running `node capture-player.js` will not attach
to the app.

This route requires a rooted Android device or a rooted emulator running a
matching `frida-server`, plus Frida tools on the computer. An ordinary Termux
Node.js process cannot read another app's player objects. Installing only
Frida tools does not supply device-side instrumentation.

With USB debugging enabled, the app open, and that Frida connection ready:

```sh
frida -U -N ver3.ycntivi.off -l capture-player.js -o player-capture.log
```

After the hook prints `Ready`, go back and reopen the channel, or select a
different stream quality. It prints `yatv-player-selection` records when a
stream is selected and `yatv-player-stream` records when the internal player
prepares it:

| JSON field | Meaning |
| --- | --- |
| `stream.url` | URL supplied to the player before its processing |
| `stream.urlType` | App URL-processing mode |
| `stream.headers` | Stream-specific HTTP headers |
| `stream.drm` | DRM metadata already supplied to the player, when present |
| `playback.url` | URL after the app's processing |
| `playback.userAgent` | Effective User-Agent, including the app's fallback |
| `prepared` | Whether the original preparation method returned successfully |

The selection hook also captures supplied metadata for URL modes that route
to a WebView or another activity. Their eventual media URLs are outside this
hook's coverage; `playback` is present only on internal-player preparation
records.

Each hook invokes its original method once and preserves its return or
exception. Captured URLs can contain expiring tokens; headers can also be
required for playback. A captured DRM configuration still requires the
corresponding player and license flow. This capture does not fix the Node
client's HTTP 403 or prove that browser playback is supported.

The method, signature, and raw fields were checked against the APK. Syntax and
capture behavior were checked locally with simulated Frida objects, including
URL transformation, stream selection, header capture, and original-exception propagation. The
hook has not been run against a live Android process here. A different app
build can have different class, method, or field names.

## Evidence and reproduction

Retained REA Evidence is saved in
`/tmp/opencode/yatv-detail-investigation-evidence.json`:

- `ev_49a3466af61856a0c051249a5d1b7a30126d664594dfe8ea85d416ed20dd3651`:
  decompiled `PlayerActivity.N(Stream)`.
- `ev_49d8b4ced7b71167d3f1de405442a540ce31075c727c2e4cecdcf677fe0c813b`:
  stream fields and getter signatures.
- `ev_32e75ae20ed08bebeb87a14afbd93609bb006c4d0e3511f8ce5d889bcab4a6ee`:
  static reference from the player to native `C.wma(...)`.
- `ev_ed63af17359db44c992aac6d4056aa491ecdaaf639ede101e0c1b582354d054a`:
  `E8.f` service inventory.

The external-player methods were inspected with REA; service declarations,
the HTTP template, resource values, and exact URL branching were also checked
in Apktool smali/resources. The portable result links the corresponding
Evidence records. The complete REA bundle is
`/tmp/opencode/ytv-player-pro-analysis-evidence.json` (37 Evidence records).

Live request summaries and decrypted response captures are retained locally
under `/tmp/opencode/ytv-player-pro-inspection/`; captures containing signed,
expiring stream URLs are mode `0600`. The API response provides the stream
URLs, but no Android runtime selection/playback or HLS manifest/segment fetch
was captured. Unchanged playback URL for `url_type: 3` is a static code finding,
not a runtime playback observation.

The JADX provider could not restart during the earlier investigation. Existing
REA Evidence was reused, and additional raw DEX observations were obtained
with the installed Android SDK's `apkanalyzer dex code --class CLASS yatv.apk`.
Those SDK outputs are ordinary tool observations, rather than new REA Evidence.
Raw DEX files in `/tmp/opencode/yatv-player-trace/` verify the field names `J`
and `L`, the intent flow in `PlayerActivity.M()`, and the player view-model
wiring. The decompiler's display names `f29136J` and `f29138L` are aliases;
the hook uses the raw names through reflection to avoid field/method collisions.
