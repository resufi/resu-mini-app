import type { ChainId } from "./chains.ts";
import { evmRpc, encode, word } from "./evm.ts";

const SIG = {
	sharePrice: "0x87269729", // sharePrice()
	totalValueUsd: "0x7f05a730", // totalValueUsd()
	totalSupply: "0x18160ddd", // totalSupply()
	deposit: "0xe2bbb158", // deposit(uint256 assetAmount, uint256 minShares)
	redeem: "0xdb006a75", // redeem(uint256)
	balanceOf: "0x70a08231", // balanceOf(address)
	allowance: "0xdd62ed3e", // allowance(address,address)
	approve: "0x095ea7b3", // approve(address,uint256)
	ensureVaultApproval: "0xb44b8245", // ensureVaultApproval()
} as const;

export type Profile = "conservative" | "balanced" | "aggressive";

export type Basket = {
	chain: ChainId;

	address: string;
	profile: Profile;

	label: string;

	asset: string;
	assetSymbol: string;
	assetDecimals: number;

	blendPct: readonly [number, number, number];
};

const envAddr = (key: string): string => {
	const v = (import.meta.env as Record<string, string | undefined>)[key];
	return typeof v === "string" ? v : "";
};

const BLENDS: Record<Profile, readonly [number, number, number]> = {
	conservative: [10, 20, 70],
	balanced: [20, 30, 50],
	aggressive: [50, 30, 20],
};

function profilesOver(
	chain: ChainId,
	ticker: string,
	asset: string,
	assetSymbol: string,
	assetDecimals: number,
	addrs: Record<Profile, string>,
): Basket[] {
	return (Object.keys(BLENDS) as Profile[]).map((profile) => ({
		chain,
		address: addrs[profile],
		profile,
		label: `${profile[0].toUpperCase()}${profile.slice(1)} · ${ticker}`,
		asset,
		assetSymbol,
		assetDecimals,
		blendPct: BLENDS[profile],
	}));
}

export const BASKETS: Basket[] = [

	...profilesOver("base", "NVDA", "0xb20000000000000000000078ee7ce2fE4908108C", "NVDA", 8, {
		conservative: envAddr("VITE_BASKET_BASE_NVDA_CONSERVATIVE") || "0x1ff1d6c5dc7bbf526eba94830715fd53eeada742",
		balanced: envAddr("VITE_BASKET_BASE_NVDA_BALANCED") || "0xb3a3da638a8c8b22029b5cbc4692ae1ebf74d2e8",
		aggressive: envAddr("VITE_BASKET_BASE_NVDA_AGGRESSIVE") || "0x781986abc2750c8d09df1a993eba4aaad2a05b5c",
	}),

	...profilesOver("base", "MSFT", "0xB200000000000000000000Ab99cFa739E253872B", "MSFT", 8, {
		conservative: envAddr("VITE_BASKET_BASE_MSFT_CONSERVATIVE") || "0xa5624c9304c35a03c1a145f5cba3c78253878c03",
		balanced: envAddr("VITE_BASKET_BASE_MSFT_BALANCED") || "0x4da2828f8fa7d3381daa4c3e626249a4f284750f",
		aggressive: envAddr("VITE_BASKET_BASE_MSFT_AGGRESSIVE") || "0xb9e2fa6e6cfcb2ade087b6574ee30a2516501c53",
	}),

	...profilesOver("arbitrum", "WETH", "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", "WETH", 18, {
		conservative: envAddr("VITE_BASKET_ARB_WETH_CONSERVATIVE"),
		balanced: envAddr("VITE_BASKET_ARB_WETH_BALANCED"),
		aggressive: envAddr("VITE_BASKET_ARB_WETH_AGGRESSIVE"),
	}),
];

export function basketsOfChain(chain: ChainId): Basket[] {
	return BASKETS.filter((b) => b.chain === chain && b.address !== "");
}

export function chainHasBaskets(chain: ChainId): boolean {
	return basketsOfChain(chain).length > 0;
}

let nextId = 1;

async function ethCall(chain: ChainId, to: string, data: string): Promise<bigint[]> {
	const res = await fetch(evmRpc(chain), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: nextId++,
			method: "eth_call",
			params: [{ to, data }, "latest"],
		}),
	});
	if (!res.ok) throw new Error(`EVM RPC ${res.status}`);
	const json = (await res.json()) as { result?: string; error?: { message: string } };
	if (json.error) throw new Error(json.error.message);
	const body = (json.result ?? "0x").replace(/^0x/, "");
	const out: bigint[] = [];
	for (let i = 0; i + 64 <= body.length; i += 64) out.push(BigInt("0x" + body.slice(i, i + 64)));
	return out;
}

export type BasketState = {
	sharePrice: bigint;

	totalValueUsd: bigint;
	totalSupply: bigint;
};

export async function readBasket(b: Basket): Promise<BasketState> {
	const [sharePrice] = await ethCall(b.chain, b.address, SIG.sharePrice);
	const [totalValueUsd] = await ethCall(b.chain, b.address, SIG.totalValueUsd);
	const [totalSupply] = await ethCall(b.chain, b.address, SIG.totalSupply);
	return { sharePrice, totalValueUsd, totalSupply };
}

export type BasketWalletState = {
	shares: bigint;

	assetBalance: bigint;

	allowance: bigint;
};

export async function readBasketWallet(b: Basket, owner: string): Promise<BasketWalletState> {
	const [shares] = await ethCall(b.chain, b.address, encode(SIG.balanceOf, owner));
	const [assetBalance] = await ethCall(b.chain, b.asset, encode(SIG.balanceOf, owner));
	const [allowance] = await ethCall(b.chain, b.asset, encode(SIG.allowance, owner, b.address));
	return { shares, assetBalance, allowance };
}

export function encodeApprove(b: Basket, amount: bigint): { to: string; data: string } {
	return { to: b.asset, data: encode(SIG.approve, b.address, amount) };
}

/** `minShares` guards the mint against an oracle move between quote and
 * inclusion; the contract prices off a live feed, so 0 skips only that check. */
export function encodeDeposit(
	b: Basket,
	amount: bigint,
	minShares = 0n,
): { to: string; data: string } {
	return { to: b.address, data: SIG.deposit + word(amount) + word(minShares) };
}

// The basket's vault enforces `mandate.minDepositUsd` on every tranche it
// funds, so the smallest ticket that can clear is the vault's floor divided by
// the profile's *smallest* weight ($5 at 20% => $25 per ticket).
const VAULT_SIG = {
	vault: "0xfbfa77cf", // vault()
	mandate: "0x39b1b96d", // mandate()
	weightsBps: "0x45baae3a", // weightsBps(uint256)
	priceFeed: "0x741bef1a", // priceFeed()
	latestRoundData: "0xfeaf968c", // latestRoundData()
	feedDecimals: "0x313ce567", // decimals()
} as const;

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

export type BasketMinimum = {
	/** Whole asset units needed for the smallest tranche to clear the vault floor. */
	amount: bigint;
	/** That amount expressed in USD (1e18). */
	usd: bigint;
	/** The vault's per-tranche floor, in USD (1e18) - the immutable mandate value. */
	floorUsd: bigint;
};

/** Reads the on-chain floor: vault mandate.minDepositUsd, the profile weights
 * and the vault's own price feed. Returns zeros when the vault is unreadable
 * (e.g. not deployed yet) so callers can skip the gate. */
export async function readBasketMinimum(b: Basket): Promise<BasketMinimum> {
	const zero = { amount: 0n, usd: 0n, floorUsd: 0n };

	const [vaultWord] = await ethCall(b.chain, b.address, VAULT_SIG.vault);
	if (vaultWord === undefined || vaultWord === 0n) return zero;
	const vault = "0x" + vaultWord.toString(16).padStart(40, "0");

	const [mandate, w0, w1, w2, feedWord] = await Promise.all([
		ethCall(b.chain, vault, VAULT_SIG.mandate),
		// The blend is fixed on the basket; the vault just receives the slices.
		ethCall(b.chain, b.address, encode(VAULT_SIG.weightsBps, 0n)),
		ethCall(b.chain, b.address, encode(VAULT_SIG.weightsBps, 1n)),
		ethCall(b.chain, b.address, encode(VAULT_SIG.weightsBps, 2n)),
		ethCall(b.chain, vault, VAULT_SIG.priceFeed),
	]);

	const minDepositUsd = mandate[3] ?? 0n;
	// Every tranche gets `amount * weight / 10000`, and each must clear the
	// floor, so the binding constraint is the smallest funded weight.
	const minWeight = [w0[0] ?? 0n, w1[0] ?? 0n, w2[0] ?? 0n]
		.filter((x) => x > 0n)
		.reduce((m, x) => (x < m ? x : m), 10_000n);
	const feed = "0x" + (feedWord?.[0] ?? 0n).toString(16).padStart(40, "0");
	if (minDepositUsd === 0n || minWeight === 10_000n || feed === "0x" + "0".repeat(40)) return zero;

	const [round, [feedDec]] = await Promise.all([
		ethCall(b.chain, feed, VAULT_SIG.latestRoundData),
		ethCall(b.chain, feed, VAULT_SIG.feedDecimals),
	]);
	const usdPerAsset = round[1] ?? 0n; // answer
	const dec = feedDec ?? 0n;
	if (usdPerAsset <= 0n || dec > 36n) return zero;

	const priceWad = (usdPerAsset * 10n ** 18n) / 10n ** dec;
	if (priceWad === 0n) return zero;

	const usd = ceilDiv(minDepositUsd * 10_000n, minWeight);
	const exact = ceilDiv(usd * 10n ** BigInt(b.assetDecimals), priceWad);
	// 1% cushion: the split floors each portion and the oracle can tick between
	// this read and the wallet's own simulation.
	const amount = exact + exact / 100n + 1n;
	return { amount, usd, floorUsd: minDepositUsd };
}

/** The basket pulls the asset from you, then the vault pulls it from the
 * basket - and that second approval starts at zero, so the first deposit into
 * a fresh basket needs this one-time, permissionless setup call. */
export async function readBasketVaultReady(
	b: Basket,
): Promise<{ vault: string; ready: boolean }> {
	const [vaultWord] = await ethCall(b.chain, b.address, VAULT_SIG.vault);
	if (vaultWord === undefined || vaultWord === 0n) return { vault: "", ready: false };
	const vault = "0x" + vaultWord.toString(16).padStart(40, "0");
	const [allow] = await ethCall(b.chain, b.asset, encode(SIG.allowance, b.address, vault));
	return { vault, ready: allow > 0n };
}

export function encodeEnsureVaultApproval(b: Basket): { to: string; data: string } {
	return { to: b.address, data: SIG.ensureVaultApproval };
}

export function encodeRedeem(b: Basket, shares: bigint): { to: string; data: string } {
	return { to: b.address, data: SIG.redeem + word(shares) };
}
