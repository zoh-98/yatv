# YATV API client

Small dependency-free Node.js client for the API used by the supplied YATV APK.
It uses the HTTP API; it does not read or extract application data from the APK.

## Install and use

Requires Node.js 20 or newer.

## Website

Start the website with:

```sh
npm start
```

Open <http://localhost:8081>. The server listens on `0.0.0.0`, so other devices
on the same network can use `http://YOUR_COMPUTER_IP:8081`. Set `PORT` or `HOST`
to change the listening address. The host-provided `SERVER_PORT` is used when
`PORT` is unset. Use `npm run dev` for server restart on edits.

See [LemonHost deployment](docs/lemonhost.md) for the Node.js hosting setup
and upload instructions.

The responsive site includes the match schedule, live/upcoming/finished
filters, channel categories, channel search, and a personal lineup saved in
the browser. Parent categories such as **ARABIC CHANNELS** open a country
selector; choosing a country loads its channels, with a back button to return
to the country list. Category navigation follows the API's `child_count` field,
so nested groups use the same flow. The Node server calls `YatvClient` for each API request, including
its Firebase Remote Config lookup. Browser requests use the same origin;
the APK and client implementation are not served as static assets.

### Sports M3U playlist

Open `/api/playlist.m3u` to download `yatv-sports.m3u`, or paste the full URL
into VLC or an IPTV player's playlist settings. On the hosted site this is
<http://38.135.179.15:10173/api/playlist.m3u>.

Every request fetches the current category and channel lists. The playlist
includes the beIN SPORTS quality groups, ALKASS, and sports channels found in
mixed country and regional groups. General entertainment channels and hidden
channels are excluded. Entries keep their channel names, logos, and category
groups; each beIN quality group remains available separately.

Entries point to `/api/channel/:id/stream.m3u8`, which fetches fresh channel
details and redirects to the first available HTTP(S) stream whenever the
player opens a channel. Both endpoints disable caching, so downloaded
playlists can resolve current signed stream URLs without storing expired
tokens. Streams still depend on upstream availability and the player's codec
and media-header support.

If catalog retrieval fails, the playlist endpoint returns a JSON error with
HTTP 502 (or the upstream 403/404), rather than a partial playlist.

The player supports native browser video and HLS through an on-demand hls.js
1.7.5 script from jsDelivr. The page fonts use Google Fonts with local system
fallbacks. Stream detail and player-config
requests now use HTTP, matching the separately supplied YTV PRO player's API
base; schedules and channel lists keep the original YATV HTTPS scheme.
Fresh Node checks returned 200 and decrypted detail responses over HTTP while
HTTPS returned Cloudflare 403 for the tested channel/event IDs. This can vary by
endpoint and time: an HTTP `/events` control request returned 403 while an HTTPS
schedule request returned 200. The subsequent check using HTTPS for schedules
and HTTP for details returned 200 for both. Browser playback may require
HLS playback support and the stream host to allow cross-origin media requests.
The player forces HLS through hls.js/MSE where supported; native-HLS detection
alone failed on the tested Chromium build even though its MSE player could decode
the same live stream. Verified in headless Chromium: the channel HD stream played
at 1280×720 and the event SD stream at 640×360, with advancing video time.

The earlier YATV APK was run in a rooted emulator with diagnostic logging; that
capture used HTTPS and its channel/event detail requests received Cloudflare
403 responses. Replaying its captured headers over HTTPS did not resolve that
result. Static inspection of the separate YTV PRO XAPK explains the handoff to
its player, and live Node requests using the existing decoder now confirm that
the tested HTTP event-detail response contains signed HD, SD, and Low stream
URLs. This did not execute the YTV PRO player or verify that the media
manifests/segments play on this host. The
[player capture guide](docs/player-capture.md) separates the Android capture
from the XAPK's static flow and live HTTP checks. It also describes
`capture-player.js` for the original YATV internal-player path.

For capture on a phone without root, use the signed
[YATV Capture APK](artifacts/yatv-no-pinning-fixed.apk). It trusts user-installed
proxy CAs and disables the bundled OkHttp certificate-pin check. See the
[installation and capture instructions](docs/capture-apk.md); its signature
differs from the original APK, so switching from the original requires a fresh
installation. The corrected build can update the earlier capture build directly.

## Client usage

For a standalone phone/network check, copy only `check-stream.mjs` to a device
with Node.js 20 or newer. No npm packages are needed:

```sh
node check-stream.mjs 1424
node check-stream.mjs event 2863227537
```

The script discovers the host through Firebase before each API request, checks
the schedule over HTTPS as a control, and fetches channel/event details over
HTTP. It prints decrypted details to standard output; HTTP status, response type,
and Cloudflare request IDs go to standard error. Set `YATV_API_URL` to use one
fixed API base URL for both requests and skip Firebase discovery.

```js
import { YatvClient } from './src/index.js';

const yatv = new YatvClient();
const events = await yatv.events();
const streams = await yatv.event('2863227537');
console.log(JSON.stringify({ events, streams }, null, 2));
```

Run the tests with `npm test`. By default, every API method call retrieves the
current API hostname from the app's Firebase Remote Config `defaults` entry.
Pass `baseUrl` or set `YATV_API_URL` to deliberately use a fixed API base URL.
That explicit URL controls both app and player endpoints, including its scheme.
To keep hostname discovery with a custom template, also pass `remoteConfig: true`.
`createYatvClient()` is also available as a synchronous alias for `new
YatvClient()`. `fetchImpl`, `timeoutMs`, `now`, `headers`, and the response
`decrypt` function are injectable for tests or deployment-specific behavior.

## API methods

All observed service methods are GET requests:

| Method | Endpoint |
| --- | --- |
| `categories()` | `/categories` |
| `category(id)` | `/categories/{id}` |
| `categoryChannels(id)` | `/categories/{id}/channels` |
| `events()` | `/events` |
| `search(query)` | `/search?query=...` |
| `coupon(code)` | `/coupon?code=...` |
| `config(code)` | `/config?code=...` |
| `channel(id)` / `channelStreams(id)` | `/channel/{id}` |
| `event(id)` / `eventStreams(id)` | `/event/{id}` |
| `streamToken(streamName)` | `/tw_key?stream_name=...` |
| `playerConfig()` | `/config/player` |

Methods return the parsed API JSON as-is, including any server response wrapper.
No authentication header was observed in the API service contract. The app
uses Firebase Remote Config entry `defaults` as an API hostname override on
every request. Firebase Installations credentials are reused until their token
expires, while the Remote Config URL lookup is performed for each API call.
The APK's Firebase web API key is a public client configuration value, not a
server secret. You can replace the Firebase settings with `firebaseConfig` when
using a different app build.

## Response decoding

The APK's OkHttp response interceptor decrypts successful, non-empty response
bodies before its JSON parser sees them. The `t` response header supplies the
key; when absent, the APK uses the first ten characters of the current
millisecond timestamp. The native library performs a base64 decode followed by
a repeating UTF-8-key XOR operation, using the fixed prefix
`c!xZj+N9&G@Ev@vw` before the supplied key. This client mirrors that flow in
`decryptPayload` and returns an object parsed from the resulting JSON.

The hostname embedded in the APK is stale and no longer resolves. The current
Remote Config override was fetched successfully, and a live `/events` request
to that configured host succeeded during client verification. Endpoint names,
parameters, and model fields were recovered from the APK; live response data
can of course change over time.
