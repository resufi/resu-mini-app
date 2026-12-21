# Overview

An explanation for someone seeing Resu for the first time. No jargon, with
numbers you can check.

← [Back to index](../README.md) · Next: [How it works →](02-how-it-works.md)

---

## One idea

In staking and in most on-chain vaults, everyone loses the same.

You put money in a pool, the pool loses 10% - you lose 10%. Your neighbour, who
accepts any risk for yield, also loses 10%. And the retiree, who cares more about
preserving than earning, also loses 10%.

**No one was asked.** One risk profile for everyone, because no one offered
another.

Resu changes exactly one thing: **you choose where you stand in the loss queue.**

## Three seats in a queue

The pool splits into three tiers. The only difference between them is the order
in which they take a loss.

| | when it loses | what it gets in return |
|---|---|---|
| **Junior** | first, and down to zero | the highest yield |
| **Middle** | second, once Junior is burned | the middle one |
| **Senior** | last, almost never | the lowest, but protected |

Junior is not an "aggressive strategy" - it literally stands under the whole sum.
Senior is protected not by a promise but by arithmetic: to reach its money, a
loss must first eat both tiers below it.

## Example: a $10,000 pool

Split it as Junior 2,000, Middle 2,000, Senior 6,000.

**The pool loses $500.**

```
ordinary pool              Resu
──────────────             ─────────────────
Junior  −5%                Junior  −25%   ← took all 500
Middle  −5%                Middle    0%
Senior  −5%                Senior    0%
```

The loss did not smear across everyone. It rose from the bottom and stopped as
soon as there was someone to take it.

**The pool loses $2,500.**

```
Junior  −100%   burned entirely, nothing left of the 2,000
Middle   −25%   took the remaining 500
Senior     0%   did not notice
```

**The pool loses $10,000.** Then everyone loses, fully - the protocol works no
miracles.

## Why Junior agrees to this

Because it gets paid for it, whether or not a loss happens. There are two ways it
gets paid, depending on the asset:

- **Staking assets** (e.g. tsTON, JitoSOL) grow on their own. Senior hands a
  slice of its yield down to Junior for taking the first loss. Junior earns the
  staking yield **plus** that fee, amplified by how much larger Senior is.
- **Price assets** (e.g. a tokenized stock, ETH) only move in price. Senior and
  Middle take a fixed coupon and sit protected; Junior takes the whole price
  move, **leveraged**, and funds those coupons.

Either way, Senior trades upside for safety and Junior is paid to backstop it.
The exact arithmetic is in [Math](03-math.md).

## Where the money comes from

From one honest place: the asset itself. A staking token appreciates on its own;
a price asset moves with its market. Resu does **not** create yield - it
**redistributes risk** and, with it, part of that yield, from whoever wants to
sleep soundly to whoever is willing to backstop.

No protocol-issued yield, no points-as-APY, no inflation funding returns. See
[Economics & token](04-economics-and-token.md).

## Where it runs

Live on **7 chains**, EVM and non-EVM:

| | chains | model | example assets |
|---|---|---|---|
| **Price assets** | Base, Arbitrum, Robinhood, Hyperliquid, Monad | coupon | tokenized stocks (MSFT, NVDA), WETH, SPY, HLP, aprMON |
| **Staking assets** | TON, Solana | fee | tsTON, tsUSDe, JitoSOL |

Details in [Chains](05-chains.md); addresses in [Deployments](06-deployments.md).

## What we don't promise

This matters more than everything above - the full version is in
[Limits](07-limits.md). In short:

- **We don't protect the market price.** Resu orders losses **inside** the pool.
  If the asset itself falls against the dollar, all three tiers lose in dollars.
- **Junior can lose everything** - not "dip", go to zero, first.
- **There is a ceiling** on some pools: a loss beyond it is not absorbed and
  stays on depositors.
- **The protocol earns nothing yet** - by design, so the market prices
  protection first.

---

← [Back to index](../README.md) · Next: [How it works →](02-how-it-works.md)
