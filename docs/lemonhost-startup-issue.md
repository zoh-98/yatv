# LemonHost container startup issue

The website was uploaded and extracted successfully on 9 December 2026.
All 14 uploaded runtime and documentation files matched their local SHA-256
hashes. The application has not started on this host.

## Current configuration

- Server: `server 1`
- Panel: <https://app.lemonhost.me/server/serv_nfalnre4vraxzhvg5dhg63vzv4/>
- Server UUID: `6940b6c4-9cac-417c-9ea6-e8ce6f6eb9af`
- Node: `FREE_CA_1`
- Software: `node.js generic`
- Docker image: `ghcr.io/ptero-eggs/yolks:nodejs_22`
- Entry file: `server.js`
- `USER_UPLOAD=1`, `AUTO_UPDATE=0`
- Primary allocation: `38.135.179.15:10079`
- Application port: supplied by `SERVER_PORT` unless `PORT` is explicitly set
- Application listen address: `0.0.0.0`

## Observations

Both the selected Node.js 22 image and the server's original Node.js 25 image
were pulled successfully, then failed before printing any Node.js, npm, or
application output. The daemon reported exit code `128` and
`Out of memory: false`. Node.js 22 was restored and the server was stopped
after the diagnostic attempts.

While the panel reported the Node.js server offline, requests to
`http://38.135.179.15:10079/` returned a LemonHost welcome page with an
`nginx/1.30.6` server header. `/api/categories` returned a PHP information page
instead of the application's JSON response. This suggests an allocation or
port-binding issue, but the exposed console logs do not establish the exact
container error.

The account has only one allocation, and its Network page offers no control
to add or replace it. No server reinstall, deletion, new plan purchase, or
support message was performed.

## Support message draft

My Node.js server on FREE_CA_1 cannot start. Its UUID is
6940b6c4-9cac-417c-9ea6-e8ce6f6eb9af and its allocation is
38.135.179.15:10079. Both the Node.js 22 and Node.js 25 images pull, then the
container immediately exits with code 128 before Node.js starts. The console
reports that it is not an out-of-memory failure. Error event:
4bfe4e4b-3b93-4563-ac85-55408155328f.

The allocated port serves an nginx/PHP default site even when this server is
offline. Please check the Wings/Docker error for the event above and confirm
that this allocation is free and belongs to this container. If there is a
binding conflict, please replace or repair the allocation while preserving
the uploaded files. The application entry point is server.js and it listens
on the host-provided SERVER_PORT.
