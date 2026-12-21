import type { Pool } from "./pools.ts";

export type YieldPoint = { t: number; apy: number };

const LLAMA_SERIES: Record<string, string> = {
	ethena: "66985a81-9c51-46ca-9977-42b4fe7bc6df",
	p0: "696684da-0982-4270-b7b7-bd9cd9c65687",
};

const cache = new Map<string, Promise<YieldPoint[] | null>>();

export function hasYieldHistory(pool: Pool): boolean {
	return Boolean(pool.yieldSource && LLAMA_SERIES[pool.yieldSource.kind]);
}

export function readYieldHistory(pool: Pool): Promise<YieldPoint[] | null> {
	const id = pool.yieldSource && LLAMA_SERIES[pool.yieldSource.kind];
	if (!id) return Promise.resolve(null);

	let hit = cache.get(id);
	if (!hit) {
		hit = fetch(`https://yields.llama.fi/chart/${id}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((body: { data?: { timestamp?: string; apy?: number }[] } | null) => {
				const rows = body?.data ?? [];
				const points = rows
					.map((r) => ({ t: Date.parse(r.timestamp ?? ""), apy: Number(r.apy) / 100 }))
					.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.apy));
				return points.length ? points : null;
			})
			.catch(() => {
				cache.delete(id);
				return null;
			});
		cache.set(id, hit);
	}
	return hit;
}
