# Deployments

Contract addresses, per chain. Everything is on mainnet and readable by anyone,
except Solana (currently devnet).

← [Chains](05-chains.md) · [Back to index](../README.md) · Next: [Limits →](07-limits.md)

> **Source of truth.** These addresses are the current deployment. The canonical,
> always-current list lives in each contract repo's `deployments/` folder and in
> the frontend config (`frontend/src/lib/*.ts`). Tier tokens are ordered
> **Junior / Middle / Senior**. Addresses can repeat across chains - the same
> deterministic deployer produces the same address on each chain; they are
> distinct contracts on distinct networks.

---

## Base - tokenized stocks (coupon model)

**MSFT** · weights 20 / 20 / 60 · coupons Senior 6% / Middle 10%

| Role | Address |
|---|---|
| Vault | `0xbdE9A67503AbF98cE4ac27383fD73487A2e00158` |
| Asset (MSFTc, B20, 8 dec) | `0xB200000000000000000000Ab99cFa739E253872B` |
| Junior (jrMSFT) | `0xE73c37DCCdF52e9f63B73c06ea1CA86be3F8D2D4` |
| Middle (mlMSFT) | `0x0649f53E182ba062bf7560193b7480250cd807CF` |
| Senior (srMSFT) | `0xb878f4349Cb25702472fF55732a31455f3DB3345` |

**NVDA** · weights 30 / 30 / 40 · coupons Senior 7% / Middle 12%

| Role | Address |
|---|---|
| Vault | `0x2D5cf1c6337443AAAa349119A2FAA9e719f566E3` |
| Asset (NVDAc, B20, 8 dec) | `0xb20000000000000000000078ee7ce2fE4908108C` |
| Junior (jrNVDA) | `0x868d3A8E1a55fb953Ca7b443D334fde60f33dFEB` |
| Middle (mlNVDA) | `0xBa381a91B5eDA6b4E81c5dF9ec7625600398c2E6` |
| Senior (srNVDA) | `0xa62Ce45DB8C157CB972b98f466A16a8A6dE87Af3` |

### Base - one-click profiles & index (convenience wrappers)

See [Baskets & zap](08-baskets-and-zap.md). Each profile wraps one vault; the
index holds Senior across both stocks. Blends are Junior / Middle / Senior.

**NVDA profiles** (SingleAssetBasket over the NVDA vault)

| Profile | Blend | Address |
|---|---|---|
| Conservative | 10 / 20 / 70 | `0x1ff1d6c5dc7bbf526eba94830715fd53eeada742` |
| Balanced | 20 / 30 / 50 | `0xb3a3da638a8c8b22029b5cbc4692ae1ebf74d2e8` |
| Aggressive | 50 / 30 / 20 | `0x781986abc2750c8d09df1a993eba4aaad2a05b5c` |

**MSFT profiles** (SingleAssetBasket over the MSFT vault)

| Profile | Blend | Address |
|---|---|---|
| Conservative | 10 / 20 / 70 | `0xa5624c9304c35a03c1a145f5cba3c78253878c03` |
| Balanced | 20 / 30 / 50 | `0x4da2828f8fa7d3381daa4c3e626249a4f284750f` |
| Aggressive | 50 / 30 / 20 | `0xb9e2fa6e6cfcb2ade087b6574ee30a2516501c53` |

**Shield Index** (IndexBasket · Senior across MSFT + NVDA · `rSHLD`)

| Role | Address |
|---|---|
| Index | `0xf7C26f2f281B48B6FBD148C0394f0528Ca304914` |

### Base - cbBTC (coupon model)

**cbBTC** · weights 30 / 30 / 40 · coupons Senior 6% / Middle 11%

| Role | Address |
|---|---|
| Vault | `0xE1e4cFD53EF63309a8503826b820Fc33aeEE2cdA` |
| Asset (cbBTC, 8 dec) | `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf` |
| Price feed (BTC/USD, Chainlink, 8 dec) | `0x07DA0E54543a844a80ABE69c8A12F22B3aA59f9D` |
| Junior (jrBTC) | `0xF8482a0284218742502FB57655436470D58Baa21` |
| Middle (mlBTC) | `0xDb4cC08a965AC942999735436d4EdC4e0e7B0fB4` |
| Senior (srBTC) | `0x997830A507102Bc37952b21F7f1FEe5D1915451b` |

## Arbitrum One - WETH (coupon model)

weights 35 / 35 / 30 · coupons Senior 6% / Middle 10%

| Role | Address |
|---|---|
| Vault | `0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6` |
| Asset (WETH, 18 dec) | `0x82aF49447D8a07e3bd95BD0d56f35241523fBab1` |
| Junior (jrETH) | `0xB5bb6A23096566c00652CBb3b8Ab8683Bfe3cBbe` |
| Middle (mlETH) | `0xbb62765f8f3cB9bd06a12636aF2cF7B7BF02350f` |
| Senior (srETH) | `0xD3e5E6fa025D11b0F22b65DA16FA1d3F192B1752` |

## Robinhood Chain - tokenized SPY (coupon model)

coupons Senior 6% / Middle 10%

| Role | Address |
|---|---|
| Vault | `0xa639fB9C115E0C7f71119137e69080B6472526F9` |
| Asset (SPY, 18 dec, Stylus) | `0x117cc2133c37B721F49dE2A7a74833232B3B4C0C` |
| Junior (jrSPY) | `0x162507d813030eB5845e349787a8F040f1cc2F63` |
| Middle (mlSPY) | `0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6` |
| Senior (srSPY) | `0xB5bb6A23096566c00652CBb3b8Ab8683Bfe3cBbe` |

### Robinhood - SPY one-transaction zap

Helper contract so a deposit into any SPY tranche is one signature + one transaction, with or without an existing SPY balance.

| Role | Address |
|---|---|
| RobinhoodZap | `0x4C22696659D85F56d51CB79708fd0C19F8502Ad3` |
| USDG (stable, 6 dec) | `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` |
| LI.FI diamond (swap target) | `0xB477751B76CF82d00a686A1232f5fCD772414Af3` |

- `depositWithPermit(tranche, amount, deadline, v, r, s)` - user already holds SPY: EIP-2612 permit + deposit in one tx.
- `zapWithAuthorization(tranche, amountIn, minOut, swapData, validAfter, validBefore, nonce, v, r, s)` - user pays USDG: EIP-3009 authorization + LI.FI swap USDG→SPY + deposit in one tx; leftover USDG refunded.
- `depositSpy` / `zap` - same flows with a pre-existing allowance.

## Hyperliquid (HyperEVM) - HLP (coupon model, precompile-read)

coupons Senior 6% / Middle 10%

| Role | Address |
|---|---|
| Vault | `0xa71B73207fB0B76d37413E7F3420AeFAaf22b264` |
| Asset (USDC wrapper) | `0xb88339CB7199b77E23DB6E890353E22632Ba630f` |
| HLP vault | `0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303` |
| Junior (jrHLP) | `0xe9A391a5417Cd6fFd4396b2049790E3C8DeD0CC4` |
| Middle (mlHLP) | `0xAF908F4BA0C5722326475aCD6911B1a483A42dB5` |
| Senior (srHLP) | `0xdD0C964aE11d84e01133B0Ac3E9B12Dd6aF2055B` |

## Monad - aprMON (coupon model over an LST)

Price feed: `MON/USD (Chainlink) × aprMON→MON rate (ERC-4626)`.

| Role | Address |
|---|---|
| Vault | `0x80669f196620597AC5740416CB85754761Ccb786` |
| Asset (aprMON, aPriori LST, 18 dec) | `0x0c65A0BC65a5D819235B71F554D210D3F80E0852` |
| Rate feed (MON/USD × aprMON/MON) | `0x4db603a32a2d47b12b37b990f338b792ec265f8a` |
| Junior (jraprMON) | `0xa639fB9C115E0C7f71119137e69080B6472526F9` |
| Middle (mlaprMON) | `0x162507d813030eB5845e349787a8F040f1cc2F63` |
| Senior (sraprMON) | `0xE078943a7C021b5d9ADCD94F2bC3A52C8fa26FE6` |

## TON - tsTON & tsUSDe (fee model)

weights 20 / 20 / 60 · Senior fee 2%

| Pool | Vault address |
|---|---|
| tsTON (Tonstakers) | `EQCYM6Xhwy-xbfzJtkUrKVjPH2iSjJzkyeq2l9lWFXaqOMTa` |
| tsUSDe (Ethena) | `EQC-EijLoFEAy-pMuvxjlRtQ4yqmKO62ZnptY0J3VvAgVwdE` |

Tier jettons (jrrsGRAM / mlrsGRAM / srrsGRAM, etc.) are derived from the pool; see
`resu-sc-ton/deployments/`.

## Solana - JitoSOL (fee model)

Currently on **devnet**. Program id and pool addresses are in
`resu-sc-solana/deployments/devnet.json`. Mainnet deployment is pending an audit.

---

← [Chains](05-chains.md) · [Back to index](../README.md) · Next: [Limits →](07-limits.md)
