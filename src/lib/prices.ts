
const IDS = {
	TON: "the-open-network",
	tsUSDe: "ethena-staked-usde",
	JitoSOL: "jito-staked-sol",
} as const;

export type Prices = Partial<Record<keyof typeof IDS, number>>;

const TTL_MS = 5 * 60 * 1000;
const KEY = "resu_prices";
let cache: { at: number; value: Prices } | null = (() => {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "null") as { at: number; value: Prices } | null;
	} catch {
		return null;
	}
})();

export const lastPrices = (): Prices => cache?.value ?? {};
let inflight: Promise<Prices> | null = null;

export function fetchPrices(): Promise<Prices> {
	if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.value);
	if (inflight) return inflight;

	const ids = Object.values(IDS).join(",");
	inflight = fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd`)
		.then((r) => (r.ok ? (r.json() as Promise<Record<string, { usd?: number }>>) : {}))
		.then((body) => {
			const value: Prices = {};
			for (const [sym, id] of Object.entries(IDS)) {
				const usd = (body as Record<string, { usd?: number }>)[id]?.usd;
				if (typeof usd === "number") value[sym as keyof typeof IDS] = usd;
			}
			cache = { at: Date.now(), value };
			try {
				localStorage.setItem(KEY, JSON.stringify(cache));
			} catch {
			}
			return value;
		})
		.catch(() => cache?.value ?? {})
		.finally(() => {
			inflight = null;
		});
	return inflight;
}
