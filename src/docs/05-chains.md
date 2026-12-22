# Chains

The 7 chains, their assets, and which model each uses. The economics are the same
everywhere - three tiers, loss bottom-up - but **how the protocol learns about a
loss** differs, and that difference drives the model.

← [Economics & token](04-economics-and-token.md) · [Back to index](../README.md) · Next: [Deployments →](06-deployments.md)

---

## The 7 chains

| Chain | Type | Asset | Model | Senior |
|---|---|---|---|---|
| **Base** | EVM | Coinbase tokenized stocks (MSFT, NVDA), cbBTC | coupon | earns a coupon |
| **Arbitrum** | EVM | WETH | coupon | earns a coupon |
| **Robinhood** | EVM | tokenized SPY (S&P 500) | coupon | earns a coupon |
| **Hyperliquid** | EVM (HyperEVM) | HLP (the market-maker vault) | coupon | earns a coupon |
| **Monad** | EVM | aprMON (staked MON LST) | coupon | earns a coupon |
| **Solana** | non-EVM | JitoSOL | fee | pays a fee |
| **TON** | non-EVM | tsTON, tsUSDe | fee | pays a fee |

## Price-observed (coupon model)

On the EVM chains a contract can **read the asset's live value on-chain**, so the
tier split is computed, not declared:

- **Base** - Coinbase's tokenized US stocks (the B20 standard). The `OracleVault`
  reads the stock's NAV from Chainlink and splits it into Senior/Middle/Junior
  ERC-20 tokens. Senior earns a fixed coupon; Junior takes leveraged price. This
  is our flagship: a brand-new asset class, graded for risk. Also **cbBTC** (wrapped Bitcoin, Chainlink BTC/USD).
- **Arbitrum** - WETH, priced from Chainlink ETH/USD.
- **Robinhood** - tokenized SPY (S&P 500), priced from Chainlink.
- **Hyperliquid** - **HLP**, the exchange's market-maker vault. Its value is read
  directly via **HyperCore precompiles** - synchronously, same block, no oracle.
  Shares are re-derived from the pool's value on every read (value-derivation),
  which avoids the event-write-off unfairness entirely.
- **Monad** - **aprMON**, aPriori's ERC-4626 LST over MON. There is no direct
  aprMON/USD feed, so the price comes from a custom adapter:
  `aprMON/USD = MON/USD (Chainlink) × (aprMON→MON rate from ERC-4626)`. This way
  aprMON's accrued staking yield flows into pool NAV **on top of** MON's price
  move - a coupon pool over a yield-bearing LST.

In the coupon model there is **no loss ceiling by design**: shares are derived
from the pool's value, so there is nothing to cap.

## Loss-declared (fee model)

On TON and Solana a contract **cannot see** that the asset has fallen - there is
no synchronous on-chain price. So these are **yield-bearing** pools:

- **TON** - tsTON (Tonstakers) and tsUSDe (Ethena). The base asset appreciates on
  its own; Senior pays a protection fee down to Junior.
- **Solana** - JitoSOL. Same fee model. *(Currently deployed on devnet.)*

A loss on these chains is a **declared insured event** proven on-chain (e.g. a
double-signature of the oracle's guardian set), not a price fall - so the fee pools
protect against a **declared event**, not against the asset getting cheaper.

## Tier tokens per chain

A tier token is a real token on every chain:

| Chain family | Tier token standard |
|---|---|
| EVM (Base, Arbitrum, Robinhood, Hyperliquid, Monad) | ERC-20 |
| Solana | SPL mint |
| TON | jetton |

Because they are standard tokens, they can be transferred or sold **without
waiting for the exit window**, and listed by any wallet, DEX, or money market.

## Exit takes time everywhere

A withdrawal request matures after a delay (3 days on TON/Solana; shorter on the
EVM pools), and the value is computed at the moment the money is **received**, not
requested - so a loss during the window falls on the one exiting too.

---

← [Economics & token](04-economics-and-token.md) · [Back to index](../README.md) · Next: [Deployments →](06-deployments.md)
