# Limits - what the protocol does NOT do

This file matters more than the others. If it's honest here, the rest can be
trusted.

← [Deployments](06-deployments.md) · [Back to index](../README.md)

---

## We don't protect against a price fall

The most common misunderstanding, and the most expensive one.

Resu orders losses **inside** the pool. It decides who pays first when the pool
loses something. The asset's price **outside** it is untouched.

If the underlying asset falls against the dollar, **all three tiers lose in
dollars** - Senior included. A dollar-denominated pool (tsUSDe, a stablecoin
asset) does not have this problem; a volatile asset (a stock, ETH, an LST) does.

Senior is protected from a drawdown **relative to the asset**, not from the asset
itself going down.

## Junior can lose everything

Not "dip by some amount" - go to zero, fully and first.

At a 20/20/60 split it is enough for the pool to lose a fifth and nothing is left
of Junior, while Senior notices nothing. At a thinner split (e.g. 10/30/60) Junior
is wiped even faster. The higher yield is the price for exactly this.

## Protection isn't infinite

On the **fee pools** (TON, Solana) there is a loss ceiling - a loss beyond it is
**not absorbed at all**; the declaration is rejected and the loss stays on
depositors. We insure an ordinary catastrophe, not the end of the world.

On the **coupon pools** there is no explicit ceiling by design (shares are derived
from live value), but protection still ends where the Junior + Middle buffer ends.
Below the buffer depth, Senior starts to lose too.

## We insure a declared event, not a bad day (fee pools)

On TON and Solana a contract cannot read a price. A loss there is a **declared
insured event**, proven on-chain (e.g. a double-signature of the oracle's guardian
set) - a narrow, provable class of failures. If an admin key is stolen and signs
one false price, that is **not** a declared double-signature and is **not**
covered. We chose narrow-but-ironclad over broad-but-disputable.

## We don't know the right price

The fees and coupons are taken from hack statistics and the asset's own history. A
market for on-chain risk tiers did not exist before; there is nothing to compare
against. The market will name the real price, and it will almost certainly turn
out different from the one we set.

## A tier's yield depends on the pool's composition

Junior's headline yield is computed for a specific split and a specific base rate.
If few Seniors arrive, the same percentages give different numbers. It is not a
promised rate - it is a dependency on who else showed up.

## The protocol earns nothing (yet)

There is not a single fee in the contracts in the protocol's favour. All
protection flows between depositors. This is temporary and deliberate: an extra
fee now would skew the answer to the question it was all launched for - will
anyone buy Senior. Revenue plans are in [Economics & token](04-economics-and-token.md).

## What isn't finished

- **Not yet audited.** The product is built and live, but a full security audit is
  the first use of the raise. Treat everything as pre-audit.
- **Solana is on devnet.** The fee model runs on Solana devnet; mainnet is pending
  the audit.
- **Upgradeability.** Where an upgrade authority still exists, it must be revoked
  irreversibly before taking meaningful outside money. Each pool's **mandate** is
  already immutable; the surrounding code is being hardened toward the same.
- **Capital isn't locked under sold protection.** The exit window slows a
  depositor's departure but doesn't forbid it; locking capital under active
  obligations is ahead.

## Baskets exit in kind, not in cash

A [one-click profile or index basket](08-baskets-and-zap.md) gives back the
underlying **tier tokens** when you redeem, pro-rata - not cash and not the asset
you put in. From there you still withdraw each vault on its own exit window, or
sell the tokens on a secondary market. The basket makes entry one click; it does
not shorten the vault's exit window or guarantee a buyer for the tier tokens.

## A zap is a market trade with slippage

Paying with USDC routes a swap through an external aggregator
([LI.FI](08-baskets-and-zap.md)) into the pool's real asset. Two things follow.
First, the tokenized stocks cannot be minted by retail - a zap buys them on a DEX,
so a large zap moves the price against you on a thin order book; the quoted
minimum-received is your only protection there. Second, the zap depends on that
external service and the DEX liquidity existing - if either is unavailable, you
can still deposit the pool's asset directly. The vault itself never swaps and
takes on none of this risk.

## Why we write all this

Because Senior is protected by arithmetic, not by our word - and the only way to
verify that is to know where the arithmetic ends. Each pool's mandate is set at
deployment and never changes. That is the entire promise, in full. The rest are
limits, and it is better to learn them here than with your own money.

---

← [Deployments](06-deployments.md) · [Back to index](../README.md)
