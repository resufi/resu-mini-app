
type Split = number[];
type Store = {
	tvl: Record<string, Split>;
	mine: Record<string, Split>;
};

const KEY = "resu_balance_cache";

function load(): Store {
	try {
		const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Store>;
		return { tvl: s.tvl ?? {}, mine: s.mine ?? {} };
	} catch {
		return { tvl: {}, mine: {} };
	}
}

let store = load();

function save() {
	try {
		localStorage.setItem(KEY, JSON.stringify(store));
	} catch {
	}
}

export const cachedTvl = (pool: string): Split | undefined => store.tvl[pool];
export const cachedMine = (owner: string, pool: string): Split | undefined =>
	store.mine[`${owner}|${pool}`];

export function keepTvl(pool: string, split: Split) {
	if (store.tvl[pool]?.join() === split.join()) return;
	store = { ...store, tvl: { ...store.tvl, [pool]: split } };
	save();
}

export function keepMine(owner: string, pool: string, split: Split) {
	const k = `${owner}|${pool}`;
	if (store.mine[k]?.join() === split.join()) return;
	store = { ...store, mine: { ...store.mine, [k]: split } };
	save();
}
