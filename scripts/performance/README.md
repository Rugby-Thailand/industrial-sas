# Timing script

`pnpm perf:timing` times the signed-in app as a phone user in Thailand sees it,
and prints the median (p50) and p95 for each scenario. Every performance PR
reports its before and after numbers from this script.

## Profile

Each run uses a fresh browser context with:

- **Device:** Playwright's `Galaxy A55` (mobile viewport, touch and user agent),
  Thai locale and the Bangkok time zone. `--desktop` turns this off.
- **CPU:** 4× slowdown through CDP. `--no-cpu-throttle` turns it off.
- **Network:** 4G through CDP `Network.emulateNetworkConditions`: 9 Mbps down,
  1.5 Mbps up and 60 ms added latency. `--no-network-throttle` turns it off.
  This throttle may not shape WebSocket messages, so Convex traffic can see
  only the real network's latency.

## Scenarios

| Scenario     | What it times                                                          | Ready when                                         |
| ------------ | ---------------------------------------------------------------------- | -------------------------------------------------- |
| `home`       | Cold open of the PWA start URL `/th/dashboard`                         | A quick-menu tile link is visible (no skeletons)   |
| `catalogue`  | Cold open of `/th/finished-goods`                                      | The first page of rows has settled                 |
| `back`       | Home → tap the visible Finished Goods link → browser Back, one context | Home's quick-menu tiles are visible again          |
| `scan`       | Cold open of Job scan `/th/finished-goods/scan`                        | The location list has an enabled choice            |
| `signed-out` | Signed-out `/` until the sign-in form                                  | Clerk's sign-in form has a visible input or button |

Hidden, `inert`, `aria-hidden` and `aria-busy` content never counts as ready.
The `back` scenario taps a _visible_ link; if only hidden links match, such as
one in a closed drawer, the run fails with `error/missing-control`.

## Sign in once

Signed-in scenarios reuse Playwright storage state saved under the ignored
`.cache/perf/storage-<host>.json`. It holds session cookies: never share it.

```sh
# Local: signs in the seeded test user headlessly (same check as pnpm dev:login).
pnpm dev            # wait for "[dev] Ready", then in another terminal:
pnpm dev:seed
pnpm perf:timing --login

# Production: opens a browser; sign in with the performance test account.
pnpm perf:timing --login --base-url https://app.thaipropertyai.com
```

When the saved session has expired, a run stops with "The saved sign-in … has
expired". Run `--login` again.

## Run

```sh
pnpm perf:timing                                    # local dev, 10 runs
pnpm perf:timing --base-url https://app.thaipropertyai.com --runs 10
pnpm perf:timing --scenarios home,back --runs 5
```

Scenarios interleave run by run, so drift on the machine spreads evenly.
Against a loopback URL, one extra warm-up round runs first and is discarded so
the dev server can compile each route. Production runs have no warm-up: a cold
server is part of what users see.

The script prints a markdown table and writes the full report, including each
run, to `.cache/perf/results/<date>-<host>.json`. The report records the local
git SHA (and whether the tree was dirty), base URL, profile, Chromium version
and date. Against production, the SHA is that of this checkout, not of the
deployment. The script exits non-zero if any run failed.

## Compare before and after

1. Run against production (or a preview deployment) before the change and keep
   the JSON report.
2. After the deployment, run again with the same flags, from the same machine
   and network, with nothing heavy running.
3. Put both tables in the PR. Treat differences smaller than the gap between
   p50 and p95 as noise; take more runs before claiming them.

Local dev numbers are useful only to check that a scenario works: dev builds
are unminified and compile on demand.

## Which numbers matter

- **Ready p50 / p95:** time from the tap or navigation to real data on screen.
  This is the number users feel.
- **TTFB:** the document's `responseStart`, including redirects (for example
  Clerk's handshake). The plan's target is ≤150 ms. `back` has no document.
- **Docs:** document requests. More than one means a redirect chain.
- **RSC / Prefetch:** requests with the `RSC` header, split by
  `Next-Router-Prefetch`. Each one is a server function call that costs money.
- **WS frames sent:** messages the page sent on the Convex sync socket before
  ready, mostly query subscriptions. Fewer means fewer Convex round trips.

## Helpers and tests

Pure helpers (option parsing, percentiles, request classification,
visible-control selection, the table) live in `lib.mjs` and are tested in
`lib.test.mjs`:

```sh
pnpm exec vitest run scripts/performance/lib.test.mjs
```
