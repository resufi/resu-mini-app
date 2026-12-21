export type AddressChain = "ton" | "solana" | "evm";

type Book = Partial<Record<AddressChain, string>>;

const KEY = "resu_last_addresses";

function load(): Book {
	try {
		const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
		if (!raw || typeof raw !== "object") return {};
		const out: Book = {};
		for (const chain of ["ton", "solana", "evm"] as const) {
			const v = (raw as Record<string, unknown>)[chain];
			if (typeof v === "string" && v) out[chain] = v;
		}
		return out;
	} catch {
		return {};
	}
}

function save(book: Book) {
	try {
		localStorage.setItem(KEY, JSON.stringify(book));
	} catch {
	}
}

/**
 * Remember the last wallet address connected on this device for a chain.
 * Balances, positions and points only need a public address, so an address
 * remembered from an earlier connection keeps the Account page complete while
 * a wallet reconnects in the background - or when it cannot reconnect at all.
 * Explicit disconnects clear it.
 */
export function rememberAddress(chain: AddressChain, address: string | null): void {
	const book = load();
	if (address) {
		if (book[chain] === address) return;
		book[chain] = address;
	} else {
		if (!(chain in book)) return;
		delete book[chain];
	}
	save(book);
}

export function lastAddress(chain: AddressChain): string | null {
	return load()[chain] ?? null;
}
