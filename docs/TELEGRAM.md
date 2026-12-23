# Telegram Mini App

How this project lives inside Telegram and what needs to be set up for it to work there.

## What is already done in the code

**Telegram script.** `index.html` includes `telegram.org/js/telegram-web-app.js`.
It can't be bundled: Telegram serves its own version for the client, and there's
nothing to replace it with. The script loads synchronously before the app —
otherwise `window.Telegram.WebApp` doesn't exist at the moment of the first
render.

**Initialization.** `src/hooks/useTelegram.ts` calls `ready()` and `expand()` on
startup, disables swipe-to-close (`disableVerticalSwipes`, Bot API 7.7), and
paints the header, background and bottom bar with our `--bg`. Without this, a
person with Telegram's dark theme sees a black frame around the light page.

**Sizes.** Telegram doesn't give the page a real `100vh`: the keyboard and header
change the height on the fly. The hook writes `--tg-viewport`,
`--tg-viewport-stable` and four `--tg-safe-*` variables to the root, updating
them on `viewportChanged`, `safeAreaChanged` and `contentSafeAreaChanged`
events. The splash screen stretches to `--tg-viewport`, and page padding adds
the safe-area. In the browser the variables have fallback values (`100dvh`,
zeros), so the code is the same everywhere.

**Return from the wallet.** `VITE_TWA_RETURN_URL` goes into TonConnect's
`actionsConfiguration.twaReturnUrl`. Without it, after confirming a transaction
the user stays in the wallet and can't tell whether it worked.

**Haptics.** Feedback on network switch and transaction outcome — success and
rejection feel different.

## What to set up externally

1. **Bot and mini app in @BotFather**
   - `/newbot` — if you don't have a bot yet;
   - `/newapp` — pick the bot, set a name, a short name (it becomes part of the
     address), a picture and the **URL of the published app**;
   - the mini app address will look like `https://t.me/<bot>/<app>`.

2. **Build variables**
   - `VITE_TWA_RETURN_URL=https://t.me/<bot>/<app>`
   - `VITE_SITE_URL` — the public address of the build, if links need it.

   Locally — in `.env`, in CI — in repository secrets (see `.github/workflows/pages.yml`).

3. **The TonConnect manifest** must be served over public https and contain the
   same `url` as the app address. It currently lives in a separate repository and
   is set via `VITE_TONCONNECT_MANIFEST_URL`; checked by `npm run check-manifest`.

## Viewing the Telegram look locally

Without a bot or a tunnel: `?tg=1` feeds the app a fake
`window.Telegram.WebApp`, and the whole Telegram code branch turns on —
safe-area, viewport height from Telegram, haptics in the console.

```
npm run dev
```

- `http://localhost:5173/?tg=1` or `?tg=ios` — iPhone-like insets: 47px at the
  top for the notch, 34px at the bottom for the gesture bar, plus 46px for
  Telegram's header;
- `?tg=android` — 24px at the top, nothing at the bottom;
- `?tg=desktop` — zero insets;
- no parameter — the regular browser version.

The mock lives in `src/lib/telegramMock.ts` and is wrapped in `import.meta.env.DEV`,
so it doesn't get into the production build: verified by the absence of the
string `tg mock` in `dist`.

What the mock can't show: real closing gestures, phone keyboard behaviour,
vibration and returning from the wallet. It's only the look and layout —
everything else needs a tunnel.

## Local tunnel

Telegram opens the mini app from its own device, so it can't see `localhost` —
you need public https:

```
npx cloudflared tunnel --url http://localhost:5173
```

Vite 6 checks the `Host` header and by default only allows `localhost`,
replying "Blocked request. This host is not allowed". Domains of popular tunnels
are allowed in `vite.config.ts` (`server.allowedHosts`); for another service,
add its domain there too.

If port 5173 is taken by another project, Vite silently picks 5174 — and the
tunnel must point to the port it printed, otherwise a different app shows up
outside.

## Checking

`npm run dev` opens in a browser too — the Telegram part turns itself off when
`platform === "unknown"`.

Inside Telegram it's worth checking: full-screen expansion, no swipe-down close,
header colour, keyboard behaviour in the amount field, and returning from the
wallet after signing.

## What's missing here

`initData` is not verified: verifying the signature is the server's job using
the bot secret, and the project has no backend. While the app knows nothing
about the user's identity and personalizes nothing for them, it isn't needed —
but as soon as a server appears, `initData` signature verification becomes
mandatory there.
