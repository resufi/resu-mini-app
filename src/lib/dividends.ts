/**
 * Annual dividend yield of the underlying stock/ETF behind a tokenized-stock
 * pool, as a fraction (0.0128 = 1.28%).
 *
 * Static on purpose: the figures are the issuer's current annual dividend rate
 * per share divided by the share price, rounded to 2 decimals, as of the date
 * below (SPY $9.35/yr on ~$728; MSFT $3.92/yr on ~$450; NVDA $1.00/yr on ~$186).
 * Update this table when the underlying changes its dividend or the price
 * moves materially. Tokens without a dividend (crypto, staking, stables) are
 * absent by design.
 */
export const DIVIDEND_YIELDS: Record<string, number> = {
	SPY: 0.0128,
	MSFT: 0.0087,
	NVDA: 0.0054,
};

export const DIVIDEND_YIELD_AS_OF = "Dec 2026";
