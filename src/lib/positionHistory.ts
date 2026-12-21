
export type PositionSnapshot = {
	t: number;
	pool: string;
	unit: string;
	values: number[];
	usd?: number[];
};

const KEY = "resu_position_history";
export const CHANGED = "resu-positions";
const GAP_MS = 60 * 60 * 1000;
const LIMIT = 2000;

type Store = Record<string, PositionSnapshot[]>;

function load(): Store {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Store;
	} catch {
		return {};
	}
}

export function recordPositions(address: string, snap: PositionSnapshot): void {
	const store = load();
	const list = store[address] ?? [];
	const last = [...list].reverse().find((s) => s.pool === snap.pool);
	const same =
		last &&
		last.values.every((v, i) => Math.abs(v - (snap.values[i] ?? 0)) < 1e-9) &&
		(!snap.usd || !!last.usd);
	if (last && snap.t - last.t < GAP_MS && same) return;
	if (!last && snap.values.every((v) => v === 0)) return;

	list.push(snap);
	store[address] = list.slice(-LIMIT);
	try {
		localStorage.setItem(KEY, JSON.stringify(store));
		window.dispatchEvent(new Event(CHANGED));
	} catch {
	}
}

export function readPositions(addresses: string[]): PositionSnapshot[] {
	const store = load();
	return addresses.flatMap((a) => store[a] ?? []).sort((a, b) => a.t - b.t);
}
