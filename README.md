# Resu — Telegram Mini App

The protocol interface: staking where you pick your place in the loss queue.
It works both as a mini app inside Telegram and as a regular page in the browser —
see [docs/TELEGRAM.md](docs/TELEGRAM.md).

## Running

```
npm install
npm run dev        # http://localhost:5173
```

The network is selected via `VITE_NETWORK` in `.env` (`testnet` by default) — so
mainnet addresses don't show up by accident during local development.

While `src/deployments/<network>.json` has no addresses, the interface shows the
deployment instructions and **does not pretend to work** on made-up data.

## Checks

```
npm run verify-deploy  # compare what's deployed with what's intended
npm run check      # everything at once
npm run typecheck  # tsc
npm run selftest   # pure logic, in Node
npm run smoke      # launch the app in a browser-like environment
npm run build
```

`selftest.ts` verifies that the message the interface builds is bit-for-bit
identical to what the contracts accept. A mistake in a single bit of the Either
flag or in the field order means a lost deposit — and it fails silently: the
transaction succeeds, but there are no shares.

`smoke.mjs` bundles the app into a single IIFE and runs it in jsdom, where
**Node globals are deliberately absent**. This is a separate check because
selftest runs in Node, where `Buffer` exists — and we once missed the app
crashing in the browser on the very first `@ton/core` import.

We verify the test with a negative control: if you remove `import './polyfills'`
from `main.tsx`, it fails with that very `Buffer is not defined`.

## Publishing to GitHub Pages

Build and publish are configured in `.github/workflows/pages.yml` — on a push
to `main`, the same checks as locally are run, and only then the deploy.

One-time repository setting: **Settings → Pages → Source: GitHub Actions**.

Two things that break on Pages if you don't know about them:

**The path.** Pages serves the site at `/<repository>/`, not from the domain
root. Without `base`, all script links point to the root and the page opens
blank. The workflow supplies the value from the repository name; it isn't
hardcoded in the source.

**The TonConnect manifest.** Its link is built from `BASE_URL`, not from the
site root — otherwise the wallet gets a 404 and replies "invalid manifest".
After publishing, set `url` in `public/tonconnect-manifest.json` to the real
address like `https://<account>.github.io/<repository>/`, otherwise the wallets
will complain about a mismatch.

**Repository secrets.** All `VITE_*` variables must be in
Settings → Secrets → Actions and listed in the workflow. A missing one doesn't
break the build — the app silently falls back to default behaviour, and you
only notice it on the live site. That's exactly how we lost the TonConnect
manifest.

That's why `npm run check-env` compares three lists: what the code reads, what
the workflow passes, what `.env.example` documents. It also runs in CI before
publishing.

**About the toncenter key.** `VITE_TONCENTER_API_KEY` comes from a repository
secret, but in a static build any `VITE_*` variable **ends up in the public
bundle** and is visible to everyone. It's a rate-limit key, not a money key,
but anyone can exhaust it. For a public site, a dedicated proxy or node is the
right answer; keeping the secret in the repository is a temporary solution.

## Wallet connection: the manifest must be public

The wallet **downloads** the manifest itself, from its own device. So
`http://localhost:5173/tonconnect-manifest.json` won't do: the wallet can't see
it and replies "invalid manifest" — even if the file opens fine in the
developer's browser.

For local development, put `public/tonconnect-manifest.json` on any public https
and set the link in `.env`:

```
VITE_TONCONNECT_MANIFEST_URL=https://raw.githubusercontent.com/<...>/manifest.json
```

This is how syde does it: the manifest lives as a separate file in a public
repository. A tunnel (`cloudflared tunnel --url http://localhost:5173`) or a
gist will also work.

In production you can omit the variable — the origin is already public there,
and the default path will be used.

## RPC and rate limits

We use a **fixed toncenter**, not the `ton-access` balancer. The reason isn't
theoretical: ton-access spreads requests across nodes, some of which lag behind
— and a freshly deployed contract simply doesn't exist on them, so the interface
showed `exit_code: -13` on a completely live protocol.

Requests go **one at a time**, not in a burst. Measurements on toncenter without
a key:

| Mode | Result |
|---|---|
| burst (5 reads at once) | 3 `429` rejections |
| queue at 350 ms | 2 rejections |
| queue at 1100 ms | no rejections, 5.2 s |

A toncenter key (`VITE_TONCENTER_API_KEY`, free from `@tonapibot`) lifts the
limit, and the pause drops to 120 ms. **Without a key the interface is notably
slow:** a full pass with a connected wallet takes about 28 seconds versus about
2 s with a key.

What we did to make this tolerable:

- **Retry on 429** with a growing delay. Without it, a single rejection took down
  the whole refresh, leaving the previous numbers on screen — including a zero
  balance read before the wallet was connected. There was no way to tell that
  from "you really have zero".
- **Cache of derived addresses.** The position address and the jetton wallet
  address are computed from addresses and never change — re-reading them every
  time meant four extra requests. After the first load: 9 requests instead of 13.
- **Two-stage loading.** The pool is shown right away (about 6 seconds), wallet
  data loads after. Until the balance is read, the interface shows `…`, not zero.
- **The pause is counted from the end** of the previous refresh, not on a
  schedule: otherwise refreshes would overlap.

Capacity (`lossHeadroom`) is computed **on the client** from data already read,
not by a separate request. That doesn't just save a call: a separate read could
land between two changes, and the capacity on screen wouldn't match the tranches
shown.

## Node globals

`@ton/core` and `@ton/ton` access the global `Buffer` directly. The polyfill
lives in `src/polyfills.ts` and is imported **first** in `main.tsx`.

As a module in the source, not a build plugin: a plugin injects the polyfill
only during `vite build`, while in dev mode the graph stays without it — the
build passes, but `npm run dev` crashes. The module enters the graph the same
way in both modes, so the smoke test covers both.

## How this connects to the contracts

| What the interface does | Where it sends | What it reads |
|---|---|---|
| Deposit | own jetton wallet → vault | `trancheState`, `vaultState` |
| Withdrawal request | position contract | `positionData` |
| Claim | position contract | `positionAddress` |
| Capacity display | — | `lossHeadroomNow` |

**`forwardTonAmount` is required.** Without it, the jetton wallet won't send the
vault a notification, the jettons will sit on its balance, and there will be no
shares. This is a TEP-74 property, not our bug — so zero is not acceptable here
under any circumstances.

## What is shown and why

The tranche rate is expressed **relative to the base yield**, not as an absolute
APY. The staking jetton grows regardless of the protocol, and promising a
specific percentage would be lying: senior sees "−2% vs base", junior sees "the
rest".

The loss waterfall is drawn **in real capital proportions**. If junior is thin,
that should be visible, because then senior's protection is weaker.

## Files

```
src/lib/config.ts     tranche addresses and metadata
src/lib/units.ts      decimal places
src/lib/format.ts     amounts, percentages, periods
src/lib/chain.ts      reading get-methods
src/lib/payloads.ts   building messages
src/hooks/useProtocol.ts   loading and refreshing state
src/components/       cards, waterfall, deposit, positions
```
