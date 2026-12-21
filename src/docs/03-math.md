# Math

One document for all the pool economics: how yield and loss are split, where the
tier rates come from, and why a small Senior fee becomes a large Junior yield.

← [How it works](02-how-it-works.md) · [Back to index](../README.md) · Next: [Economics & token →](04-economics-and-token.md)

**Notation.** `j`, `m`, `s` are the Junior / Middle / Senior shares of the pool
by value, with `j + m + s = 1`. `g` = the asset's price move over a period.
`c_s`, `c_m` = Senior and Middle coupons. `f_s` = Senior's protection fee.
`y` = base staking yield.

---

## 0. Two models

Resu has two economic modes, depending on whether the asset **earns on its own**.

| | **Fee model** | **Coupon model** |
|---|---|---|
| Assets | yield-bearing: tsTON, tsUSDe, JitoSOL | price-observed: HLP, SPY, MSFT, NVDA, WETH, aprMON |
| Income | the asset's staking yield (≈4–8%/yr) | the asset's price movement (oracle) |
| Senior's sign | **pays** a fee (−) | **earns** a coupon (+) |
| Who pays whom | Senior pays Junior for protection | Junior funds Senior/Middle coupons |
| Junior return | staking + Senior's fee | leverage on price, minus coupons |

The key difference is the sign: in the fee model the asset grows by itself, so
Senior **gives up** a slice of that growth to Junior for protection. In the coupon
model the asset produces nothing, so Senior **receives** a fixed coupon, and
Junior funds it out of its leverage on the price.

---

## 1. The waterfall (both models)

At any moment the pool value `NAV` is split from the top down:

```
Senior takes first:   min(NAV, claim_S)
Middle takes next:    min(NAV − Senior, claim_M)
Junior takes rest:    NAV − Senior − Middle          (can be 0)
```

where `claim_S`, `claim_M` are the accrued claims of Senior and Middle (principal
plus accrued coupon in the coupon model). A loss fills from the **bottom up**:
Junior is zeroed first, then Middle, and only then is Senior touched.

**Senior's protection.** Senior loses nothing while

```
pool drawdown  <  (j + m)      ← the whole Junior+Middle buffer
```

So the buffer must exceed the asset's worst historical drawdown - that is how the
weights are chosen (see §4).

---

## 2. Fee model - how a 2% fee becomes 10%+

### 2.1 Mechanism

The staking yield `y` accrues on the **whole** pool. Then it is redistributed:

- Each tier first earns its own `y` on its own share.
- Senior additionally pays a **protection fee** at rate `f_s` on its capital. That
  fee flows down (mostly to Junior, a thin slice to Middle).

### 2.2 Junior's return

The fee Senior pays is `f_s × s` (on its whole capital). It is split between Junior
and Middle; Middle takes a thin slice, Junior takes the rest.

```
junior_net  ≈  y  +  f_s × (s / j)  −  (thin Middle slice)
                     └───────────┘
                  LEVERAGE = Senior size / Junior size
```

**That is the whole secret:** Senior pays a modest `f_s`, but on its **large** pile
(`s`); Junior receives it on its **small** pile (`j`). The multiplier `s / j`
turns 2% into ~6%.

### 2.3 Worked example (TON tsTON pool)

Pool of 10,000, weights **20 / 20 / 60** → Junior 2,000, Middle 2,000, Senior 6,000.
Staking `y = 4.5%`, Senior fee `f_s = 2%`.

```
Senior fee = 2% × 6,000 = 120
  → Junior +116.4   Middle +3.6   (sum = 120, nothing printed)

           staking    fee          total
 Senior     +4.5%     −2.0%        +2.5%     (4.5%×6000 − 120 = 150 → 2.5%)
 Middle     +4.5%     +0.2%        +4.7%     (90 + 3.6 = 93.6 → 4.68%)
 Junior     +4.5%     +5.8%       +10.3%     (90 + 116.4 = 206.4 → 10.32%)
```

Leverage check: `f_s × s/j = 2% × 6000/2000 = 2% × 3 = 6%`. Minus the Middle slice
(3.6 / 2000 = 0.18%) → **+5.8 pts** on top of 4.5% → **10.3%**. ✓

The pool sums to zero: `−120 for Senior = +116.4 Junior + 3.6 Middle`. This is a
transfer from Senior to Junior, **not yield from thin air**: Senior chooses 2.5%
instead of 4.5% to buy protection; Junior sells it and lives on the fee.

### 2.4 Real 2025 data (tsTON)

Computed by the contracts on historical tsTON data (staking `y = +6.18%`, same
20/20/60 split): **Junior +12.36% · Middle +6.37% · Senior +4.06%.** There was no
insured loss event during the year, so the waterfall never fired.

### 2.5 Other weights

`junior_boost ≈ f_s × s/j`. The thicker Senior is relative to Junior, the stronger
the leverage:

| Weights (j/m/s) | s/j | boost at f_s=2% | Junior at y=4.5% |
|---|---|---|---|
| 20 / 20 / 60 | 3.0 | ≈ +5.8% | **~10.3%** |
| 10 / 30 / 60 | 6.0 | ≈ +11.6% | **~16.1%** |
| 10 / 20 / 70 | 7.0 | ≈ +14% | **~18%+** |
| 30 / 30 / 40 | 1.33 | ≈ +2.7% | **~7%** |

A thin Junior under a thick Senior means a very high Junior rate - **and very thin
protection** for Middle, and faster wipeout for Junior. The trade-off is set by
the asset's drawdown (§4).

---

## 3. Coupon model - leverage on price

The asset produces nothing itself; its value is read from an oracle (Chainlink /
HyperCore). Senior and Middle take **fixed coupons** `c_s`, `c_m`; Junior takes the
rest - i.e. the whole price move on the whole pool, minus the coupons paid.

### 3.1 Junior's return

Let the price move by `g` over the period (e.g. +10%). Then:

```
NAV      = P × (1 + g)
Senior   = s × P × (1 + c_s)
Middle   = m × P × (1 + c_m)
Junior   = NAV − Senior − Middle

junior_return = [ (1+g) − s(1+c_s) − m(1+c_m) ] / j  −  1
```

The derivative with respect to price is `d(junior_return)/dg = 1 / j`, so
**Junior's leverage = 1/j**. At `j = 20%` that is **5× on the price**. But there is
a barrier: Junior must first cover Senior's and Middle's coupons out of its own
capital.

```
barrier (price rise for Junior to break even) = s·c_s + m·c_m
```

(the total coupons as a share of the whole pool; set `junior_return = 0` and it
reduces to `g* = s·c_s + m·c_m`).

### 3.2 Worked example (NVDA pool, weights 30/30/40, c_s=7%, c_m=12%)

```
Barrier: g* = s·c_s + m·c_m = 0.4·7% + 0.3·12% = 2.8% + 3.6% = +6.4%
Junior leverage = 1/j = 1/0.3 = 3.33×
Carry (cost when flat) = (s·c_s + m·c_m)/j = 6.4%/0.3 = 21.3%

 NVDA +30%   → Junior = 3.33·30 − 21.3 = +78.7% ≈ +79% ; Senior +7% ; Middle +12%
 NVDA  0%    → Junior = −21.3%                           ; Senior +7% ; Middle +12%
 NVDA −20%   → Junior = 3.33·(−20) − 21.3 = −88%         ; Senior +7% ; Middle +12%
```

Senior and Middle keep their fixed coupon in every case; Junior swings wildly and
**funds** those coupons. Senior is safe until NVDA falls past the buffer (j+m =
60%); Middle until NVDA falls past Junior (30%).

### 3.3 What Senior and Middle get

Senior: `+c_s` for any `g`, **while the buffer holds** (drawdown < j+m). If the
drawdown goes deeper than the buffer, Senior starts to under-receive (see §1).
Middle: `+c_m`, loses after Junior is zeroed.

---

## 4. Calibrating a new token

The rule: **`j + m` (the buffer) must exceed the asset's worst multi-year
drawdown**, so Senior survives an entry at the top. From that, each pool's weights:

| Asset | Worst ~2-yr drawdown | Buffer `j+m` | Weights `j/m/s` |
|---|---|---|---|
| SPY | ~−19% | 40% | 20 / 20 / 60 |
| MSFT | ~−20% | 40% | 20 / 20 / 60 |
| NVDA | ~−40 to −60% | 60% | 30 / 30 / 40 |
| WETH | ~−68% | 70% | 35 / 35 / 30 |

Three dials set at deployment, then frozen:

1. **Buffer** `j+m` - above the asset's worst drawdown, so Senior stays whole.
2. **Coupon or fee** - the price of protection, from the asset's return and hack
   statistics.
3. **The split** `j/m/s` - more weight on Senior means more leverage (and yield)
   for Junior.

Plug in any token's volatility and yield, and every tier's return follows.

---

## 5. All pools at a glance

### Fee model (staking assets)

| Pool | Chain | Asset | j/m/s | Staking y | Senior fee f_s | Senior net | Junior net |
|---|---|---|---|---|---|---|---|
| tsTON | TON | tsTON | 20/20/60 | ~4.5% | 2% | ~2.5% | ~10.3% |
| tsUSDe | TON | tsUSDe | 20/20/60 | ~y | 2% | y−2% | y + 2%·(s/j) |
| JitoSOL | Solana | JitoSOL | 20/20/60 | ~y | 2% | y−2% | y + 2%·(s/j) |

Junior for each fee pool = `y + f_s·(s/j) − Middle slice`. At 20/20/60 the
multiplier `s/j = 3`, so a 2% fee → ~+5.8 pts for Junior.

### Coupon model (price assets, coupon funded by leverage)

| Pool | Chain | Asset | j/m/s | c_s (Senior) | c_m (Middle) | Junior leverage 1/j | Price barrier |
|---|---|---|---|---|---|---|---|
| HLP | Hyperliquid | HLP (USDC) | 20/20/60 | 6% | 10% | 5.0× | +5.6% |
| SPY | Robinhood | SPY | 20/20/60 | 6% | 10% | 5.0× | +5.6% |
| MSFT | Base | MSFTc | 20/20/60 | 6% | 10% | 5.0× | +5.6% |
| NVDA | Base | NVDAc | 30/30/40 | 7% | 12% | 3.3× | +6.4% |
| WETH | Arbitrum | WETH | 35/35/30 | 6% | 10% | 2.9× | +5.3% |
| aprMON | Monad | aprMON | - | - | - | - | - |

> Coupon and fee rates are **mandate parameters**, immutable after deployment. The
> numbers above are the current calibration; changing a rate means a new pool. The
> Monad aprMON pool is a coupon pool over a staked LST - its price feed is
> `MON/USD × aprMON-rate`, so the staking yield flows into NAV on top of the MON
> price move (see [Chains](05-chains.md)).

Price barrier = `s·c_s + m·c_m` (total coupons as a share of the whole pool):
SPY/HLP/MSFT `0.6·6% + 0.2·10% = +5.6%`; NVDA `0.4·7% + 0.3·12% = +6.4%`;
WETH `0.3·6% + 0.35·10% = +5.3%`. Junior leverage = `1/j`.

---

## 6. In one sentence

- **Fee model:** Junior gets 10%+ from Senior's 2% because the fee is computed on
  Senior's **large** capital and lands on Junior's **small** capital. The
  multiplier is the size ratio `s/j` (×3 at 20/20/60, so 2% → ~6%). It's a
  transfer from Senior to Junior; the pool sums to zero; nothing is printed.
- **Coupon model:** Junior earns not from a coupon but from **leverage 1/j on the
  price**; it funds Senior's and Middle's coupons itself, so it has a price
  barrier above which its return grows as ×(1/j).

---

← [How it works](02-how-it-works.md) · [Back to index](../README.md) · Next: [Economics & token →](04-economics-and-token.md)
