# How it works

The mechanism: three tiers, one loss waterfall, and two economic models.

← [Overview](01-overview.md) · [Back to index](../README.md) · Next: [Math →](03-math.md)

---

## Tiers are tokens

For a deposit you receive a **tier token** - one per tier, per pool:

- **Junior** - loses first, earns the most.
- **Middle** - loses second.
- **Senior** - loses last, protected.

Each is an ordinary token (an ERC-20 on EVM chains, an SPL mint on Solana, a
jetton on TON). You can hold it, trade it, or build on it, and withdraw through
the pool. The number of your tokens is fixed; their **price** moves. (A rebase
would break DEXes and shrink your wallet balance on a loss with no transaction -
so, like wstETH, the count stays and the price changes.)

## The loss waterfall

At any moment the pool's value (**NAV**) is split from the top down:

```
Senior takes first:   min(NAV, Senior's claim)
Middle takes next:    min(NAV − Senior, Middle's claim)
Junior takes rest:    NAV − Senior − Middle          (can be 0)
```

A **loss** fills the other way - from the bottom up:

```
Junior is zeroed first  →  then Middle  →  only then is Senior touched.
```

So **Senior loses nothing while the drawdown is smaller than the buffer below
it** (Junior + Middle). That buffer is sized to exceed the asset's worst
historical drawdown - see [calibration](03-math.md#calibrating-a-new-token).

A loss is applied to the tiers' **value**, not to the number of tokens: the tier's
price drops, nobody's balance is rewritten, and applying a loss costs one
operation no matter how many depositors there are.

## Two economic models

Resu runs in one of two modes per pool, depending on whether the asset **earns
on its own**.

| | **Fee model** | **Coupon model** |
|---|---|---|
| Asset | yield-bearing (LSTs): tsTON, tsUSDe, JitoSOL | price-observed: stocks, ETH, SPY, HLP, aprMON |
| Income source | the asset's own staking yield | the asset's price movement (via oracle) |
| Senior's sign | **pays** a fee (−) | **earns** a coupon (+) |
| Who pays whom | Senior pays Junior for protection | Junior funds Senior's & Middle's coupons |
| Junior's return | staking yield + Senior's fee, amplified | leveraged price move, minus the coupons |

The only real difference is the **sign on Senior**:

- **Fee model.** The asset appreciates by itself, so Senior **gives up** a slice
  of its yield to Junior as the price of protection. Junior sells that protection
  and lives on the fee.
- **Coupon model.** The asset produces nothing on its own, so Senior **receives**
  a fixed coupon instead, and Junior finances it out of the leverage it gets on
  the price. (A bondholder doesn't pay - it earns a coupon; the leveraged equity
  holder pays it. That is exactly the relationship here.)

Both models share the same waterfall, the same tokens, and the same immutable
mandate - only the cash flow is reversed.

## The exit window

A withdrawal is not instant. A request matures after a fixed delay (3 days on
TON/Solana; shorter on the EVM pools), and the value you receive is computed at
the moment the money is **paid**, not when you requested it. This means a loss
during the window falls on the one exiting too - so you can't watch a disaster
coming and jump the queue.

## Immutable by design

Each pool's **mandate** - its tier weights, fees/coupons, loss ceiling, and exit
window - is set at deployment and **never changes**. A different risk profile is a
**different pool**, not an edit to this one. That is what lets Senior be protected
by arithmetic rather than by a manager who could change the rules.

## One decision instead of three

The three tier tokens are the honest primitive, but you don't have to assemble
them yourself. Optional wrappers blend them into a single token - a **one-click
profile** (a fixed mix of one asset's tiers) or an **index basket** (one tier
across several assets) - and a **zap** lets you start from USDC. They sit on top
of the pools and change none of the above. See
[Baskets & zap](08-baskets-and-zap.md).

---

← [Overview](01-overview.md) · [Back to index](../README.md) · Next: [Math →](03-math.md)
