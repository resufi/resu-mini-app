import { Address } from "@ton/core";
import { env } from "./env.ts";

export type AddressPoints = {
	rank: number;
	address: string;
	points: number;
	byToken: Record<string, number>;
};

export type PointsResult = {
	generatedAt: string | null;
	unit: string;
	totalPoints: number;
	holders: number;
	leaderboard: AddressPoints[];
};

const MICRO = 1_000_000;
const toPoints = (micro: string): number => Number(micro) / MICRO;

const TON_RAW = /^-?\d+:[0-9a-f]{64}$/;
const TON_FRIENDLY = /^[A-Za-z0-9_\-+/=]{48}$/;

/** Canonical form for matching address points: TON → raw `wc:hex`, others lowercase. */
export function canonPointAddress(a: string): string {
	const t = a.trim();
	if (TON_RAW.test(t)) return t.toLowerCase();
	if (TON_FRIENDLY.test(t)) {
		try {
			const raw = Address.parse(t).toRawString().toLowerCase();
			if (TON_RAW.test(raw)) return raw;
		} catch {
			// not a TON address
		}
	}
	return t.toLowerCase();
}

function apiBase(): string | null {
	const v = env("VITE_POINTS_API");
	return v ? v.replace(/\/+$/, "") : null;
}

type ApiLeaderboard = {
	entries: { rank: number; address: string; pointsMicro: string }[];
	total: number;
	asOf?: string;
};

type ApiPoints = {
	address: string;
	pointsMicro: string;
	rank: number;
	asOf?: string;
	pools?: { poolId: string; pointsMicro: string }[];
};

const POINTS_FETCH_TIMEOUT_MS = 12_000;

const fetchJsonWithTimeout = (url: string): Promise<Response> =>
	fetch(url, { cache: "no-store", signal: AbortSignal.timeout(POINTS_FETCH_TIMEOUT_MS) });

async function fetchApiPoints(base: string, addresses: string[]): Promise<PointsResult | null> {
	try {
		// Each request is independent: a slow or failed per-address /points call
		// must not hide the leaderboard, and no call may hang the panel forever.
		const [lbSettled, ...meSettled] = await Promise.allSettled([
			fetchJsonWithTimeout(`${base}/leaderboard?limit=100`),
			...addresses.map((address) =>
				fetchJsonWithTimeout(`${base}/points?address=${encodeURIComponent(address)}`),
			),
		]);
		if (lbSettled.status !== "fulfilled" || !lbSettled.value.ok) return null;
		const lb = (await lbSettled.value.json()) as ApiLeaderboard;
		const leaderboard: AddressPoints[] = (lb.entries ?? []).map((e) => ({
			rank: e.rank,
			address: canonPointAddress(e.address),
			points: toPoints(e.pointsMicro),
			byToken: {},
		}));
		let generatedAt = lb.asOf ?? null;
		let total = lb.total;
		for (const settled of meSettled) {
			if (settled.status !== "fulfilled" || !settled.value.ok) continue;
			let me: ApiPoints;
			try {
				me = (await settled.value.json()) as ApiPoints;
			} catch {
				continue;
			}
			const canon = canonPointAddress(me.address);
			const idx = leaderboard.findIndex((e) => e.address === canon);
			const byToken: Record<string, number> = {};
			for (const p of me.pools ?? []) byToken[p.poolId] = toPoints(p.pointsMicro);
			const pts = toPoints(me.pointsMicro);
			if (idx >= 0) {
				leaderboard[idx] = { ...leaderboard[idx], points: pts, byToken };
			} else if (pts > 0) {
				leaderboard.push({ rank: me.rank, address: canon, points: pts, byToken });
				if (leaderboard.length > total) total = leaderboard.length;
			}
			generatedAt = me.asOf ?? generatedAt;
		}
		return {
			generatedAt,
			unit: "points",
			totalPoints: leaderboard.reduce((s, e) => s + e.points, 0),
			holders: total,
			leaderboard,
		};
	} catch {
		return null;
	}
}

async function fetchStaticPoints(): Promise<PointsResult | null> {
	try {
		const url = `${import.meta.env.BASE_URL}points.json`.replace(/\/{2,}/g, "/");
		const res = await fetch(url, { cache: "no-cache" });
		if (!res.ok) return null;
		return (await res.json()) as PointsResult;
	} catch {
		return null;
	}
}

export async function fetchPoints(
	address?: string | string[] | null,
): Promise<PointsResult | null> {
	const list = (Array.isArray(address) ? address : address ? [address] : [])
		.filter((a): a is string => !!a)
		.filter((a, i, arr) => arr.findIndex((b) => canonPointAddress(b) === canonPointAddress(a)) === i);
	const base = apiBase();
	if (base) return fetchApiPoints(base, list);
	return fetchStaticPoints();
}

export function entryOf(result: PointsResult, address: string | null): AddressPoints | null {
	if (!address) return null;
	const a = canonPointAddress(address);
	return result.leaderboard.find((e) => canonPointAddress(e.address) === a) ?? null;
}

/** Entries for every connected address, skipping addresses with no entry. */
export function entriesOf(
	result: PointsResult | null,
	addresses: (string | null | undefined)[],
): AddressPoints[] {
	if (!result) return [];
	const out: AddressPoints[] = [];
	for (const address of addresses) {
		const e = entryOf(result, address ?? null);
		if (e) out.push(e);
	}
	return out;
}

/** Combined points across all connected addresses, or null when not loaded. */
export function totalPointsOf(
	result: PointsResult | null,
	addresses: (string | null | undefined)[],
): number | null {
	if (!result) return null;
	return entriesOf(result, addresses).reduce((s, e) => s + e.points, 0);
}

export const fmtPoints = (p: number): string =>
	p >= 1000 ? Math.round(p).toLocaleString("en-US") : p.toFixed(1);
