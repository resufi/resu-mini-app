# Economics & token

Where the money comes from, how the protocol makes revenue, and the $RESU token.

← [Math](03-math.md) · [Back to index](../README.md) · Next: [Chains →](05-chains.md)

---

## Where the money comes from

From the asset itself - Resu does not create yield, it redistributes risk.

- **Staking assets** (tsTON, JitoSOL): the token appreciates on its own because
  staking stands behind it. That growth reaches every tier automatically; the
  protocol only re-splits part of it from Senior to Junior as the price of
  protection.
- **Price assets** (stocks, ETH): the token only moves in price. The protocol
  splits that move - Senior and Middle take a fixed coupon and are protected,
  Junior takes the leveraged residual.

No protocol-issued yield, no points-as-APY, no inflation funding returns. The full
arithmetic is in [Math](03-math.md).

## How the protocol makes money

Today, **nothing** - by design. There is not a single fee in the contracts in the
protocol's favour; all protection flows between depositors. This is deliberate:
first the market must price protection, and an extra fee would skew that answer.

Planned revenue, once usage and a fair price are real - a cut of the **protection
spread**, in both pool types:

| | How the cut is taken |
|---|---|
| **Fee pools** | We keep a slice of what Senior pays for protection - e.g. ~0.5% out of a 2% fee (25%). The rest flows to Junior. |
| **Coupon pools** | We shave a slice off the coupon - e.g. Senior nets ~6.5% instead of 7%. The spread is ours. |

Same cut either way, scaling with **protected TVL**, not with tokens printed. A
second, B2B line comes later: **protection-as-a-service**, where other protocols
pay a coupon to underwrite their risk through the Junior tier.

## The $RESU token

The token is how value reaches investors and users.

- **Value.** The revenue lines above (the protection spread, and later
  protection-as-a-service) accrue to **$RESU** through buybacks and real yield.
  Its value tracks **protected TVL**, so holding it is direct exposure to protocol
  revenue - not inflation.
- **Investors** receive a share of the token. Their return is direct: the token
  captures the fees the protocol makes, and rises with protected TVL.
- **Users** earn the same token through **activity points** - the more they
  deposit into pools, the more points, the more token.

### Planned distribution

| Allocation | Share | How |
|---|---|---|
| Users & community | 40% | Earned through activity points (deposits into pools). |
| Investors | 20% | Stake whose value grows with protocol revenue and TVL. |
| Team | 20% | Vested over time. |
| Treasury & ecosystem | 20% | Liquidity, grants, growth. |

> Percentages are the planned split, to be finalized before a raise.

## A note on honesty

We don't yet know the right price of protection. A market for on-chain risk tiers
did not exist; there is nothing to compare against. The fees and coupons are taken
from hack statistics and the asset's own history. The market will name the real
price - and it will almost certainly differ from the one we set. The mandate of a
live pool is immutable, so a new calibration is always a new pool.

---

← [Math](03-math.md) · [Back to index](../README.md) · Next: [Chains →](05-chains.md)
