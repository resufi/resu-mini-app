import type { Mandate } from "./config.ts";
import type { TrancheState } from "./chain.ts";
import type { PoolKind } from "./pools.ts";

/**
 * What a tranche earns per year under the current mix, mirroring
 * accrue_protection() in the vault (fee model): the senior fee is taken from
 * senior assets and passed down (to mezz first, then junior); the mezz fee is
 * charged only while a junior tranche exists. No protected tranche means no
 * fee at all, so senior simply earns the base yield.
 *
 * Returns null when the tranche has no deposits - nobody earns there yet.
 */
export function trancheApy(
	id: number,
	m: Mandate,
	tranches: TrancheState[],
	baseApy: number,
): number | null {
	const hasJ = tranches[0].totalShares > 0n;
	const hasM = tranches[1].totalShares > 0n;
	const protectedExists = hasJ || hasM;

	const seniorFee = m.seniorFeeBps / 10000;
	const mezzFee = m.mezzFeeBps / 10000;
	const toMezz = m.seniorFeeToMezzBps / 10000;

	const S = Number(tranches[2].totalAssets);
	const M = Number(tranches[1].totalAssets);
	const J = Number(tranches[0].totalAssets);

	if (id === 2) return protectedExists ? baseApy - seniorFee : baseApy;

	if (id === 1) {
		if (!hasM || M <= 0) return null;
		// With no junior tranche the whole senior fee lands on mezz.
		const fromSenior = seniorFee * (hasJ ? toMezz : 1) * (S / M);
		// The mezz fee is only charged while junior exists to protect.
		return baseApy + fromSenior - (hasJ ? mezzFee : 0);
	}

	if (!hasJ || J <= 0) return null;
	// With no mezz tranche its share of the senior fee goes to junior.
	const fromSenior = seniorFee * (hasM ? 1 - toMezz : 1) * (S / J);
	const fromMezz = hasM ? mezzFee * (M / J) : 0;
	return baseApy + fromSenior + fromMezz;
}

/**
 * Annual rate a tier pays right now, as a fraction (0.06 = 6%).
 * Coupon pools: Protected and Balanced pay a fixed rate; Aggressive takes the
 * residual, so it has no fixed rate and returns null. Fee pools: the
 * estimated APY at the current mix. Null when there is no rate to show.
 */
export function tierRate(
	id: number,
	m: Mandate,
	kind: PoolKind,
	tranches: TrancheState[],
	total: bigint,
	baseApy: number | null,
): number | null {
	if (kind === "coupon") {
		if (id === 2) return (m.seniorRateBps ?? 0) / 10000;
		if (id === 1) return (m.mezzRateBps ?? 0) / 10000;
		return null;
	}
	if (baseApy === null) return null;
	if (total === 0n) return baseApy;
	return trancheApy(id, m, tranches, baseApy);
}

export type Earnings = { day: number; week: number; month: number };

/** Split a yearly USD amount into a day (÷365), a week (÷52) and a month (÷12). */
export function splitEarnings(usd: number, rate: number | null): Earnings | null {
	if (rate === null || !Number.isFinite(usd)) return null;
	const year = usd * rate;
	return { day: year / 365, week: year / 52, month: year / 12 };
}

/** Signed USD with two decimals: "+$0.16", "-$1.20". */
export function fmtSignedUsd(n: number): string {
	const abs = Math.abs(n);
	const body =
		abs === 0
			? "0.00"
			: abs < 0.01
				? abs.toFixed(4)
				: abs.toLocaleString("en-US", {
						minimumFractionDigits: 2,
						maximumFractionDigits: 2,
					});
	return `${n < 0 ? "−" : "+"}$${body}`;
}
