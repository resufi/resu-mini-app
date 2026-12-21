
type Point = [t: number, price: number];

const KEY = "resu_share_price";
const GAP = 10 * 60_000;
const CAP = 2000;

function load(): Record<string, Point[]> {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Point[]>;
	} catch {
		return {};
	}
}

export function readSharePrices(pool: string): Point[] {
	return load()[pool] ?? [];
}

export function recordSharePrice(pool: string, price: number) {
	if (!Number.isFinite(price) || price <= 0) return;
	const all = load();
	const list = all[pool] ?? [];
	const now = Date.now();
	const last = list[list.length - 1];
	if (last && now - last[0] < GAP) list[list.length - 1] = [now, price];
	else list.push([now, price]);
	all[pool] = list.slice(-CAP);
	try {
		localStorage.setItem(KEY, JSON.stringify(all));
	} catch {
	}
}

export function annualised(points: Point[], from: number): [number, number][] {
	const pts = points.filter((p) => p[0] >= from);
	const first = pts[0];
	if (!first) return [];
	return pts
		.filter((p) => p[0] - first[0] >= 864e5)
		.map((p) => [p[0], (p[1] / first[1] - 1) * ((365 * 864e5) / (p[0] - first[0]))]);
}
