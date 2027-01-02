# Running it on a server

Atonashi needs Node 20 or newer and nothing else: no database, no disk, no key.

```bash
npm ci
npm start        # the page and the rooms at http://localhost:3000
```

or with Docker:

```bash
docker build -t atonashi .
docker run --rm -p 3000:3000 atonashi
```

Browsers allow saving into a folder, the camera and the microphone only over HTTPS (or on `localhost`), so put a proxy with a certificate in front of it, or give it one with `TLS_KEY_PATH` and `TLS_CERT_PATH`.

Rooms are in memory. A restart ends the waiting ones; devices that are already connected stay connected.

`/healthz` says whether the server lives, `/readyz` whether it takes visitors.

## Behind a proxy

The proxy has to pass WebSockets, and should write no access log: it would hold every visitor's IP address and the time.

```nginx
server {
  listen 443 ssl http2;
  server_name example.com;
  ssl_certificate     /etc/letsencrypt/live/example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/example.com/privkey.pem;
  access_log off;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
  }
}
```

With Caddy, `reverse_proxy 127.0.0.1:3000` is enough.

Set `TRUST_PROXY=1` then. The limits below count by address, and without it every visitor has the proxy's. The number says how many proxies stand in front: with `N`, the server takes the Nth address from the right of `X-Forwarded-For`, which a visitor cannot forge. If that one belongs to Cloudflare, the visitor is read from `CF-Connecting-IP`. Too low a number makes visitors share a limit; too high a number lets them choose their address. Set it only if nobody can reach the port directly.

## Settings

All of them are environment variables, and all are optional.

| Name | Default | |
|---|---|---|
| `PORT`, `HOST` | `3000`, `0.0.0.0` | |
| `TLS_KEY_PATH`, `TLS_CERT_PATH` | | Both together: the server speaks HTTPS itself |
| `TRUST_PROXY` | `0` | Proxies in front, see above |
| `ENFORCE_SAME_ORIGIN` | `1` | Only pages from this server may open its sockets |
| `ALLOWED_ORIGINS` | | Only these pages may, separated by commas, in place of the line above |
| `RELAY` | `on` | `off` turns Atonashi's relay off |
| `RELAY_MESSAGES_PER_DAY` | no limit | Messages the relay passes in a UTC day |
| `ICE_SERVERS_JSON` | | STUN and TURN servers for the page, as a JSON list |
| `ICE_TRANSPORT_POLICY` | `all` | `relay` allows connections through a TURN server only |
| `TURN_URLS_JSON`, `TURN_AUTH_SECRET` | | A TURN server of yours with passwords that expire, see below |
| `TURN_TTL_SECONDS` | `600` | For how long each of them works |
| `MAX_CONNECTIONS`, `MAX_CONNECTIONS_PER_IP` | `2048`, `64` | Open sockets |
| `MAX_ROOMS` | `4096` | |
| `MAX_MESSAGES_PER_WINDOW`, `MAX_MESSAGES_PER_IP_PER_WINDOW` | `240`, `1200` | Messages in `MESSAGE_RATE_WINDOW_MS` (`10000`) |
| `MAX_ROOM_OPS_PER_IP_PER_WINDOW` | `120` | Attempts at rooms in `ROOM_OPS_WINDOW_MS` (`60000`), then a pause of `ROOM_OPS_COOLDOWN_MS` (`30000`) |
| `MAX_OWNER_OPS_PER_IP_PER_WINDOW` | `120` | The same for what only a room's owner may do (`OWNER_OPS_…`) |
| `JOIN_DENY_DELAY_MS` | `120` | How late a refusal comes |
| `SHUTDOWN_GRACE_MS` | `3000` | How long a stop waits for open requests |
| `VERBOSE` | | `1` prints one line at the start. The server says nothing else |

## A TURN server of your own

Two devices that cannot reach each other use Atonashi's relay. If you would rather use TURN, coturn with `use-auth-secret` fits:

```bash
TURN_URLS_JSON='["turn:turn.example.net:3478?transport=udp","turns:turn.example.net:5349?transport=tcp"]' \
TURN_AUTH_SECRET='at least 16 characters' \
npm start
```

Each visitor then gets a password that lasts ten minutes. Anybody who opens the page can have one, so limit in coturn what it is worth (`total-quota`, `user-quota`, `max-bps`).

`deploy/` has both together:

```bash
cp deploy/turn.env.example deploy/.env     # then set TURN_AUTH_SECRET
docker compose --env-file deploy/.env -f deploy/docker-compose.turn.yml up --build
```

## The public site

https://atonashi.pages.dev runs on Cloudflare's free plan. Pages delivers the files and passes five paths (`/signal`, `/relay`, `/healthz`, `/readyz`, `/runtime-config`) to a Worker. One Durable Object there holds all rooms, and each relay session has a small one of its own.

Once:

```bash
npm ci --prefix cloudflare          # Wrangler needs Node 22.19 or newer
npx --prefix cloudflare wrangler login
npx --prefix cloudflare wrangler pages project create atonashi --production-branch main
```

Each time, after the commit is pushed:

```bash
npm --prefix cloudflare run deploy
node scripts/verify-live.cjs https://atonashi.pages.dev
STAGING_BASE_URL=https://atonashi.pages.dev npm run e2e:staging-smoke
```

The build takes the files from the last commit, so nothing unfinished can go out. For a minute after a deploy Cloudflare may still answer 404 for a new file. A new version of the Worker ends waiting rooms, which their pages make again, and may take five minutes to reach the object that holds them.

What the free plan allows in a day, in December 2026: 100,000 requests to the Worker (a visit makes about three), 100,000 to Durable Objects, and 13,000 GB-s of running time, of which the object with the rooms needs up to 10,800. That is why the relay stops at 50,000 messages. Past a limit nobody can connect until 00:00 UTC, and the page still loads.

### Old addresses

The app has moved twice. `ephera.pages.dev` is a Pages project of its own that holds the files of its last version and a `_redirects` file with each page's new address; commit `ffa011b` has what it was made from. `ephera.onrender.com` is this server on Render's free plan (`render.yaml`), which only sends visitors on. `keep-awake.yml` opens it every ten minutes during the day in India, so that it answers at once.
