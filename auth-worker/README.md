# Resu auth worker

Telegram Mini App sign-in for the mini app. Validates Telegram WebApp `initData`,
issues short-lived RS256 JWTs that Crossmint accepts as **Custom tokens** (Bring
Your Own Auth), and prepares the user's Crossmint smart wallets (EVM + Solana)
server-side. Email / One-time codes / D1 / Resend are gone.

- Cloudflare Worker (plain ESM, no build step, no database).
- Endpoints:
  - `POST /auth/v1/telegram` `{ initData }` → `{ jwt, expiresAt, user: { id, username, firstName } }`
  - `POST /auth/v1/wallets/ensure` `{ initData, deviceSigner: { publicKey: { x, y }, name } }` →
    `{ wallets: { evm, solana } }`, each wallet `{ chainType, address, locator, status, funding? }`
    where `status` is `"active"` (signer registered, wallet usable) or `"needs_funding"` (wallet exists and can
    receive funds, but its network fee is not covered yet: `funding: { asset, amount }` tells the user what to
    send to `address`). Calling `ensure` again after the top-up activates the wallet.
  - `GET /.well-known/jwks.json` (also `/auth/v1/jwks.json`) — public key for Crossmint
  - `GET /health` → `{ ok: true }`
- `initData` is validated with `HMAC-SHA256(key = HMAC_SHA256("WebAppData", bot_token), data_check_string)`,
  timing-safe compare with `hash`; `auth_date` older than `INITDATA_MAX_AGE_SECONDS` → `401 init_data_expired`.
- Access JWT: `iss` = Crossmint project ID, `sub` = `tg_<telegram user id>`, `aud` = `crossmint.com`, TTL 1 h.
- Wallet setup (per chain, in parallel):
  1. Server signer address is derived from `CROSSMINT_SERVER_SIGNER_SECRET` with the same HKDF as the Crossmint SDK
     (`hkdf(sha256, secret, "crossmint", "<projectId>:<env>:<chainType>-<curve>", 32)`).
  2. Wallet `userId:tg_<id>:<chainType>:smart` is fetched; if missing, created via
     `POST /api/2025-06-09/wallets` with `adminSigner = { type: "server", address }` (recovery/admin signer held by
     this worker — a user who re-logins from a new device gets the new device signer added automatically) and the
     client's device signer as `delegatedSigners[0]`.
  3. Device signer `device:<base64(0x04||x||y)>` is registered (`POST .../signers`); EVM body includes
     `chain: "base", deployImmediately: true`, Solana sends only `{ signer }`.
  4. While the registration is pending/awaiting-approval, the worker approves it with the server signer
     (EVM: EIP-191 `personal_sign`; Solana: ed25519; base58 message), then polls until status is
     `success` / `active` (2 s interval, 40 s deadline → `504 wallet_setup_timeout`, `retryable: true`).
- Errors: `401 invalid_init_data | init_data_expired`, `400 bad_request | invalid_device_signer`,
  `502 crossmint_auth_error | crossmint_unavailable | crossmint_error | wallet_setup_failed`,
  `504 wallet_setup_timeout`.
- `needs_funding` (not an error): Crossmint rejected signer registration/approval with 422 "Insufficient <ASSET>
  balance to cover transaction fees" — the wallet cannot pay its own transaction fee. On Solana in production the
  default fee payer is the executing wallet (paid in USDC); a fresh wallet has 0 USDC, so device-signer
  registration (always an on-chain transaction on Solana) fails. The worker returns 200 with
  `status: "needs_funding"` and `funding: { asset, amount }`; the asset is parsed from Crossmint's message
  (fallback USDC on Solana, ETH on EVM), the amount defaults to `0.05` and can be overridden with
  `WALLET_FUNDING_AMOUNT` / `WALLET_FUNDING_AMOUNT_EVM` / `WALLET_FUNDING_AMOUNT_SOLANA` (and
  `WALLET_FUNDING_ASSET` / `WALLET_FUNDING_ASSET_EVM` / `WALLET_FUNDING_ASSET_SOLANA` as asset fallbacks).
  After the user tops up the wallet, the next `ensure` call completes registration/approval and returns
  `status: "active"`. The other chain is unaffected (EVM stays active while Solana needs funding).

## Local tests

```sh
node test.mjs        # mocks the Crossmint Wallets API; needs the repo's node_modules (@noble/*, bs58, viem)
```

## One-time setup (manual)

Prerequisites: `wrangler` CLI logged in (`npx wrangler login`), the Crossmint project (production), a Telegram bot
from @BotFather, the Crossmint server API key and server signer secret from the Crossmint Console.

1. **Generate the JWT keypair**

   ```sh
   cd auth-worker
   node scripts/gen-jwt-keys.mjs               # prints JWT_PRIVATE_KEY, JWT_PUBLIC_KEY
   ```

2. **Set the worker secrets** (never into wrangler.toml, never print them in chat)

   ```sh
   printf '%s' '<JWT_PRIVATE_KEY>'            | npx wrangler secret put JWT_PRIVATE_KEY
   printf '%s' '<JWT_PUBLIC_KEY>'             | npx wrangler secret put JWT_PUBLIC_KEY
   printf '%s' '<bot-token>'                  | npx wrangler secret put TELEGRAM_BOT_TOKEN
   printf '%s' '<sk_...>'                     | npx wrangler secret put CROSSMINT_SERVER_API_KEY
   printf '%s' '<64-hex or xmsk1_+64-hex>'    | npx wrangler secret put CROSSMINT_SERVER_SIGNER_SECRET
   ```

   - `TELEGRAM_BOT_TOKEN` — the token of the bot the Mini App is opened from (the same bot configured in BotFather
     for the Mini App and in the frontend).
   - `CROSSMINT_SERVER_API_KEY` — Crossmint Console → API Keys, server-side key (`sk_...`).
   - `CROSSMINT_SERVER_SIGNER_SECRET` — the server signer secret for this project/environment (64 hex chars, or with
     the `xmsk1_` prefix). It holds the recovery signer of every wallet created by this worker; keep it safe.

   Remove stale email-era secrets and binding:

   ```sh
   npx wrangler secret delete OTP_PEPPER        # if present
   npx wrangler secret delete RESEND_API_KEY    # if present
   ```

   (`AUTH_FROM_EMAIL`, `REFRESH_TTL_SECONDS`, `AUTH_DEV_ECHO` and the `[[d1_databases]]` binding are already removed
   from `wrangler.toml`; the old D1 database `resu-auth` can be deleted from the Cloudflare dashboard.)

3. **Deploy the worker and attach the custom domain**

   ```sh
   npx wrangler deploy
   ```

   Then Workers → `resu-auth` → Settings → Domains & Routes → custom domain `auth.resu.finance` (or uncomment
   `routes` in `wrangler.toml`).

   Check: `curl https://auth.resu.finance/health` → `{"ok":true}` and
   `curl https://auth.resu.finance/.well-known/jwks.json` → `{"keys":[{...}]}`.

4. **Tell Crossmint to trust the JWKS and accept the server key**

   Crossmint Console → Developers → API Keys → JWT authentication → **Custom tokens** → JWKS URL
   `https://auth.resu.finance/.well-known/jwks.json`. Make sure the server API key has wallet + signer permissions.
   Keep the old email-era custom-token settings in place (the JWT format is unchanged: same `iss`, `aud`, `kid`) —
   only `sub` changes format for new users.

5. **Frontend build variable**

   `VITE_AUTH_API_URL=https://auth.resu.finance` — already set in `.env` / `.env.local` and the Pages workflow.

## Local dev

```sh
node scripts/gen-jwt-keys.mjs --write     # writes .dev.vars (chmod 600, gitignored)
# edit .dev.vars: set TELEGRAM_BOT_TOKEN, CROSSMINT_SERVER_API_KEY, CROSSMINT_SERVER_SIGNER_SECRET
npx wrangler dev                          # http://localhost:8787
```

Note: `initData` can only be obtained inside Telegram; for local browser work the mini app stays logged out.

## Environment variables

| Name | Kind | Meaning |
| --- | --- | --- |
| `CROSSMINT_PROJECT_ID` | var | JWT `iss` — `a68e5d90-65b4-494b-9b09-4d5bb3b8122d` |
| `CROSSMINT_ENVIRONMENT` | var | `production` (default) or `staging` — selects API base + HKDF info |
| `JWT_KID` | var | key id in JWT header + JWKS |
| `ALLOWED_ORIGINS` | var | comma-separated CORS origins |
| `ACCESS_TTL_SECONDS` | var | access JWT lifetime, default 3600 |
| `INITDATA_MAX_AGE_SECONDS` | var | max age of `auth_date` in initData, default 86400 |
| `WALLET_FUNDING_AMOUNT` | var (optional) | suggested top-up amount shown to the user when a wallet needs funding, default `0.05` (per-chain overrides `_EVM` / `_SOLANA`) |
| `WALLET_FUNDING_ASSET` | var (optional) | fallback fee asset when Crossmint's error message does not name it, default USDC (Solana) / ETH (EVM) (per-chain overrides `_EVM` / `_SOLANA`) |
| `JWT_PRIVATE_KEY` | secret | base64 PKCS#8 DER (RSA 2048) |
| `JWT_PUBLIC_KEY` | secret | base64 SPKI DER |
| `TELEGRAM_BOT_TOKEN` | secret | Telegram bot token for initData HMAC |
| `CROSSMINT_SERVER_API_KEY` | secret | Crossmint server API key (`sk_...`) |
| `CROSSMINT_SERVER_SIGNER_SECRET` | secret | server signer secret (64 hex or `xmsk1_` + 64 hex) |
