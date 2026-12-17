# LemonHost deployment

The website runs on Node.js 20 or newer with no npm dependencies or build step.

## Server configuration

- Category: **Discord Free Hosting**, which offers Node.js applications.
- Software: **node.js generic**.
- Runtime: Node.js 20 or newer; Node.js 22 is suitable.
- Startup command: `npm start` (or `node server.js`). If the panel asks for an
  entry file, use `server.js`.
- Listen address: `0.0.0.0`, the application default.
- Listen port: the server's primary network allocation. The application reads
  `PORT`, then `SERVER_PORT`, then defaults to `8081`. If the host supplies
  `SERVER_PORT`, leave `PORT` unset; otherwise set `PORT` to the primary
  allocation's numeric port.

LemonHost requires a linked Discord account before enabling server creation.
Account management also requires a current login session.

## Upload

`artifacts/yatv-website.tar.gz` contains only the website runtime files and this
setup guide. Upload it through the server file manager and extract it into the
server root. `package.json` and `server.js` must be at that root, alongside
`public/` and `src/`.

The archive excludes APKs, capture tools, browser sessions, cookies, and other
local investigation files. The original artifacts stay in the local workspace.

## Start and verify

1. Set the Node.js runtime, startup command, and allocation port above.
2. Start the server. Its console should print `YATV is running at
   http://localhost:PORT`, with the assigned numeric port.
3. Open `http://SERVER_ADDRESS:PORT` using the public address from the panel.
4. Check the match schedule, Live TV, and **ARABIC CHANNELS → country →
   channels**. Open a channel to verify playback from the hosted server.

The upstream API and media hosts must be reachable from the hosting node.
The website retains its normal Firebase host discovery and browser HLS player.
No API hostname override is needed for the standard configuration.

## Verified deployment

The website is running at <http://38.135.179.15:10173> on server `Hello`
(`serv_wqwzcoenx5dbdm5nwmmbkndhti`), using Node.js 22 and `server.js` as its
entry point. The host supplies `SERVER_PORT=10173`; no fixed port override is
needed.

Verified on 9 December 2026: the public website, events, categories, and
channel details returned HTTP 200. Browser checks opened all 20 Arabic country
categories and Algeria's 23 channels, returned to the country list, and played
the HD channel stream at 1280×720 with advancing video time and no JavaScript
errors.

The sports playlist is available at
<http://38.135.179.15:10173/api/playlist.m3u>. It rebuilds the channel list on
every request. Playlist channel links fetch a fresh stream URL when selected
in a media player, using `/api/channel/:id/stream.m3u8`.

An earlier server failed before Node.js started on a different allocation.
The [startup investigation](lemonhost-startup-issue.md) describes that earlier
server; it does not describe the running deployment above.
