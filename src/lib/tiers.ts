export type Tier = {
	id: string;
	name: string;
	/** Deposited value, in USD, at which this tier starts. */
	at: number;
	boost: number;
};

export const POINTS_PER_USD_DAY = 1;

export const STARTER = "Newcomer";

export const TIERS: Tier[] = [
	{ id: "novice", boost: 1, name: "Novice", at: 100 },
	{ id: "adept", boost: 1.25, name: "Adept", at: 1_000 },
	{ id: "expert", boost: 1.5, name: "Expert", at: 5_000 },
	{ id: "master", boost: 2, name: "Master", at: 20_000 },
	{ id: "legend", boost: 3, name: "Legend", at: 50_000 },
];

export type TierProgress = {
	tier: Tier | null;
	/** The tier above, or null at the top of the ladder. */
	next: Tier | null;
	/** Still needed to reach `next`, in USD. Zero at the top. */
	toNext: number;
	/** Position inside the current step, 0 to 1. One at the top. */
	ratio: number;
};

export function tierAt(deposited: number): TierProgress {
	const value = Number.isFinite(deposited) && deposited > 0 ? deposited : 0;

	let index = -1;
	for (let i = TIERS.length - 1; i >= 0; i--) {
		if (value >= TIERS[i].at) {
			index = i;
			break;
		}
	}

	const tier = TIERS[index] ?? null;
	const next = TIERS[index + 1] ?? null;
	if (!next) return { tier, next: null, toNext: 0, ratio: 1 };

	const from = tier?.at ?? 0;
	const span = next.at - from;
	const done = value - from;
	return {
		tier,
		next,
		toNext: Math.max(0, next.at - value),
		ratio: span > 0 ? Math.min(1, Math.max(0, done / span)) : 0,
	};
}
