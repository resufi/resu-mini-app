import type { Pool } from "./pools.ts";

/**
 * Live base yield for a pool's underlying asset, as a decimal fraction
 * (0.052 = 5.2%).
 *
 * "Base" means before the vault's protection fee: what the strategy itself
 * earns. The waterfall then moves a slice of that yield between tiers, so the
 * number a depositor sees per tier is derived from this one in Waterfall.tsx.
 *
 * Feeds are third-party and may go away. A null answer is a valid state -
 * the UI says the feed is unavailable rather than inventing a rate.
 */

type CacheEntry = { value: number | null; at: number };

const TTL_MS = 5 * 60 * 1000;

/** A failed read is retried sooner than a good one - the feed may come back. */
const FAIL_TTL_MS = 60 * 1000;

const cache = new Map<string, CacheEntry>();

async function getJson(url: string): Promise<unknown> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), 10_000);
	try {
		const res = await fetch(url, { signal: ctrl.signal });
		if (!res.ok) throw new Error(`Yield feed answered ${res.status}`);
		return await res.json();
	} finally {
		clearTimeout(timer);
	}
}

/** Reject obviously broken numbers instead of rendering them. */
function sane(value: number): number | null {
	return Number.isFinite(value) && value > -0.5 && value < 2 ? value : null;
}

/**
 * Tonstakers reports the staking APY in percent. tsTON appreciates against
 * TON at roughly that rate, so it is the pool's base yield as-is.
 */
async function tonstakers(): Promise<number | null> {
	const body = (await getJson(
		"https://api.tonstakers.com/cache/v1/blockchain/staking",
	)) as { data?: { staking_data?: { currentApy?: number } } };
	const pct = body.data?.staking_data?.currentApy;
	return typeof pct === "number" ? sane(pct / 100) : null;
}

/**
 * P0 (Project Ø) publishes every marginfi bank's live supply APY, already as
 * a decimal fraction. Pick the exact bank the vault lends into - a symbol
 * match would be ambiguous, there are several USDC banks.
 */
async function p0(bank: string): Promise<number | null> {
	const body = (await getJson("https://api.0.xyz/v0/bankMetrics")) as {
		banks?: { bank?: string; depositApy?: string | number }[];
	};
	const row = body.banks?.find((b) => b.bank === bank);
	const apy = Number(row?.depositApy);
	return Number.isFinite(apy) ? sane(apy) : null;
}

/**
 * tsUSDe is TON's staked USDe: it accrues the same yield as Ethena's sUSDe.
 * Ethena's own API is closed to browser reads, so take sUSDe's rate from
 * DeFiLlama's chart series for it - the last point is the current APY, in
 * percent.
 */
const SUSDE_CHART =
	"https://yields.llama.fi/chart/66985a81-9c51-46ca-9977-42b4fe7bc6df";

async function ethena(): Promise<number | null> {
	const body = (await getJson(SUSDE_CHART)) as {
		data?: { timestamp?: string; apy?: number }[];
	};
	const rows = body.data;
	const last = rows?.[rows.length - 1];
	const pct = last?.apy;
	if (typeof pct !== "number") return null;
	// The series updates hourly; a week-old tail means the feed has stalled.
	const at = Date.parse(last?.timestamp ?? "");
	if (Number.isFinite(at) && Date.now() - at > 7 * 24 * 60 * 60 * 1000) {
		return null;
	}
	return sane(pct / 100);
}

export async function readBaseApy(pool: Pool): Promise<number | null> {
	const source = pool.yieldSource;
	if (!source) return null;

	const key = source.kind === "p0" ? `p0:${source.bank}` : source.kind;
	const hit = cache.get(key);
	const ttl = hit?.value === null ? FAIL_TTL_MS : TTL_MS;
	if (hit && Date.now() - hit.at < ttl) return hit.value;

	let value: number | null;
	try {
		value =
			source.kind === "tonstakers"
				? await tonstakers()
				: source.kind === "p0"
					? await p0(source.bank)
					: await ethena();
	} catch {
		value = null;
	}
	cache.set(key, { value, at: Date.now() });
	return value;
}
