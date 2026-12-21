# Baskets, index baskets & zap

Convenience layers on top of the pools. None of them change the core: a basket
holds ordinary tier tokens, and a zap is a client-side swap. The vaults stay
swap-free and the mandate stays immutable.

← [How it works](02-how-it-works.md) · [Back to index](../README.md)

---

## Why these exist

The pools give you three tier tokens and ask you to choose one and size it. That
is the honest primitive, but most people want one decision, not three. These
layers wrap the primitive without touching it:

- **One-click profiles** - a fixed blend of the three tiers of **one** asset.
- **Index baskets** - **one** tier spread across **several** assets.
- **Zap** - start from USDC instead of the pool's own asset.

Each is optional and additive. If a basket is not deployed on a chain, the app
simply hides it; the pools work exactly as before.

## One-click profiles (SingleAssetBasket)

A profile wraps a single vault and holds a fixed blend of its Junior / Middle /
Senior tiers, handing back one token. "Conservative" leans on Senior,
"Aggressive" on Junior.

| Profile | Blend (Junior / Middle / Senior) |
|---|---|
| Conservative | 10 / 20 / 70 |
| Balanced | 20 / 30 / 50 |
| Aggressive | 50 / 30 / 20 |

- **Deposit** is one asset in. The basket routes it into each tier by the fixed
  weights and mints its own share, priced off the live tier values - so a later
  depositor neither dilutes nor is diluted by price moves since launch.
- **Exit is redemption in kind.** Burning a profile share returns a pro-rata
  slice of every tier token the basket holds. Those are ordinary tokens: exit
  each vault on its own window, or sell them. The basket does **not** queue
  withdrawals through the vault (a vault allows one open exit ticket per holder
  and tier, and a pooled wrapper is a single holder) - redemption in kind
  sidesteps that and is instant.
- **The blend is immutable**, exactly as a vault mandate is. A different blend is
  a different product.

## Index baskets (IndexBasket)

Where a profile blends the three tiers of one asset, an index holds **one tier
across several assets**. The canonical use is Senior across MSFT and NVDA on
Base - protected yield spread over more than a single name, so no one company
sinks the position.

- **Deposit is per leg.** The legs hold different assets, so you bring an amount
  of each (zero to skip a leg); each is routed into its vault's chosen tier and
  index shares are minted against the value actually added.
- **Exit is redemption in kind**, for the same reason as a profile.
- **One chain only.** A contract cannot hold tokens from another chain, so every
  leg's vault lives on the same chain as the index.
- **The leg set is immutable.** Adding or dropping an asset is a new index.
  Rebalancing to fixed target weights would need a DEX and is left to a later
  layer; here the mix follows deposits and price.

## Zap - paying with USDC

A pool's asset is rarely USDC - it's a tokenized stock (NVDAc, MSFTc) or WETH. A
zap lets you start from USDC: the app swaps USDC into the underlying, then runs
the ordinary deposit.

- The swap is routed through **[LI.FI](https://li.fi)**, which aggregates Base
  liquidity and routes the tokenized-stock tokens. It needs no API key.
- **The contracts never swap.** The vault and the basket only ever see the
  underlying asset; all swap logic is client-side. This keeps the core free of
  any DEX trust or liquidity assumption.
- **You deposit what the swap actually returns.** Because a swap has slippage,
  the app reads the real balance received and deposits that - never the quote.
  The quote shows an estimate and a guaranteed minimum after slippage.
- **Mint is not available to retail.** The tokenized stocks can only be minted /
  redeemed by KYC-approved authorized participants; everyone else trades them on
  a DEX. So a zap is a market trade, subject to the token's on-chain liquidity -
  on thin books a large zap moves the price. The minimum-received figure is your
  protection against that.

## What stays true

- No layer here can change a vault's mandate or its accounting.
- A basket share is backed one-for-one by the tier tokens it holds; its value is
  derived from their live prices.
- Every exit is redemption in kind - you always end up holding the real tier
  tokens, which you can withdraw or sell yourself.

See [Limits](07-limits.md) for the honest boundaries, including what a zap's
slippage and a basket's in-kind exit mean for you.

---

← [How it works](02-how-it-works.md) · [Back to index](../README.md)
