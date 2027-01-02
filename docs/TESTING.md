# Testing

Nothing about two browsers talking to each other can be trusted until two browsers have done it. So most of the tests open real ones.

```bash
npm ci
npm test               # the parts by themselves, and the server
npm run e2e:fast       # two browsers, the short list
npm run verify         # everything above and the whole list
```

| Command | What it does | On GitHub |
|---|---|---|
| `npm run scan` | Fails if a line of code could store something, send a file's name through the server, or put a room into an address | every push |
| `npm test` | Unit tests of `client/`, and the server with its limits, wrong messages and nonsense in every field | every push |
| `npm run e2e:fast` | The short list of scenarios in Chrome | every push |
| `npm run e2e` | All of them: join, send, lose the connection, go on, call, draw, several devices, a hostile device | `main`, nightly |
| `npm run e2e:mobile` | The layout from 320 pixels up, in both themes and both languages, and what a page may ask of the network | every push |
| `npm run e2e:offline` | The server is stopped, and the two connect by QR codes | every push, in Chrome |
| `npm --prefix cloudflare test` | The public site's servers beside the Node one, answer by answer | every push |
| `npm run gates:relay-local` | Two browsers that reach each other only through a TURN server, in Docker | `main`, nightly |
| `npm run test:server:stress-heavy` | The server's tests with more sockets, more attempts and more random messages, from a seed that can be used again | nightly |
| `npm run e2e:cross-browser` | Chromium, Firefox and WebKit in every pairing | here only |
| `npm run e2e:perf`, `npm run e2e:soak` | 100 MB while the memory is watched; a connection that idles, and many in a row | here only |
| `npm run verify:live -- <address>` | Whether a site serves exactly what is in this repository | several times a day |

The other engines need `npx playwright install firefox webkit` once. An engine that is missing is skipped and reported. `CROSS_BROWSER_REQUIRE=firefox,webkit` and `OFFLINE_REQUIRE=chromium,firefox,webkit` make that a failure.

Each test file begins with what it checks.

## Before a version goes out

1. Everything in the table, once, on the commit that goes out. The perf and soak runs, when something in the engine changed.
2. The language check on what the browsers showed:
   ```bash
   E2E_TEXT_PROBE=texts.json npm run e2e
   node scripts/lang-check.cjs texts.json hi
   ```
3. After a change to the landing page, `npm run build` in `client/landing`, committed together with its source. `npm run check:prerender` there says whether the two fit.
4. After a change to the logo or a first screen, `npm run build:app-images`.
5. A heap snapshot before and after a large transfer, when the engine changed: in Chrome, under Memory, no `TransferSession` may be left.

## Against a running site

```bash
STAGING_BASE_URL=https://staging.example.com npm run e2e:staging-smoke    # a minute
E2E_APP_BASE_URL=https://staging.example.com npm run e2e:remote          # the long list
```

The long list opens hundreds of rooms. It is for a server of your own and not for the public site.

## When a browser test fails

- It says which scenario failed, what it waited for and what both pages knew at that moment.
- Chromium drops every request that is waiting when a network interface comes or goes, which a container being started is enough for. Where that happens, give the tests a network of their own: `unshare --map-current-user --keep-caps -n`, with `lo` up and one `dummy` interface with an address and the default route.
- The sound of a page moves with the sound device of the computer. If that hangs, every test that listens hears nothing. `paplay` with a second of silence tells. A PulseAudio of its own, with `module-null-sink` and `PULSE_SERVER` set to its socket, makes the tests independent of it.
- GitHub turns scheduled workflows off after 60 days without a commit. `gh workflow enable ci.yml` turns them on again.
