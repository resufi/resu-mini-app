import type { ChainId } from "./chains.ts";
import { evmRpc, encode, word } from "./evm.ts";

const SIG = {
	sharePrice: "0x87269729", // sharePrice()
	totalValueUsd: "0x7f05a730", // totalValueUsd()
	totalSupply: "0x18160ddd", // totalSupply()
	deposit: "0x5dc55f2f", // deposit(uint256[] amounts, uint256 minShares)
	redeem: "0xdb006a75", // redeem(uint256)
	balanceOf: "0x70a08231", // balanceOf(address)
	allowance: "0xdd62ed3e", // allowance(address,address)
	approve: "0x095ea7b3", // approve(address,uint256)
	ensureApprovals: "0x2e842c31", // ensureApprovals()
} as const;

export type IndexLeg = {
	asset: string;
	assetSymbol: string;
	assetDecimals: number;

	tranche: "Senior" | "Middle" | "Junior";
};

export type IndexBasket = {
	chain: ChainId;

	address: string;

	label: string;

	symbol: string;
	legs: IndexLeg[];
};

const envAddr = (key: string): string => {
	const v = (import.meta.env as Record<string, string | undefined>)[key];
	return typeof v === "string" ? v : "";
};

export const INDEXES: IndexBasket[] = [

	{
		chain: "base",
		address: envAddr("VITE_INDEX_BASE_SHIELD") || "0xf7C26f2f281B48B6FBD148C0394f0528Ca304914",
		label: "Shield Index · MSFT + NVDA",
		symbol: "rSHLD",
		legs: [
			{
				asset: "0xB200000000000000000000Ab99cFa739E253872B",
				assetSymbol: "MSFT",
				assetDecimals: 8,
				tranche: "Senior",
			},
			{
				asset: "0xb20000000000000000000078ee7ce2fE4908108C",
				assetSymbol: "NVDA",
				assetDecimals: 8,
				tranche: "Senior",
			},
		],
	},
];

export function indexesOfChain(chain: ChainId): IndexBasket[] {
	return INDEXES.filter((x) => x.chain === chain && x.address !== "");
}

export function chainHasIndexes(chain: ChainId): boolean {
	return indexesOfChain(chain).length > 0;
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

export type IndexState = {
	sharePrice: bigint;

	totalValueUsd: bigint;
	totalSupply: bigint;
};

export async function readIndex(x: IndexBasket): Promise<IndexState> {
	const [sharePrice] = await ethCall(x.chain, x.address, SIG.sharePrice);
	const [totalValueUsd] = await ethCall(x.chain, x.address, SIG.totalValueUsd);
	const [totalSupply] = await ethCall(x.chain, x.address, SIG.totalSupply);
	return { sharePrice, totalValueUsd, totalSupply };
}

export type IndexWalletState = {
	shares: bigint;

	legs: { assetBalance: bigint; allowance: bigint }[];
};

export async function readIndexWallet(x: IndexBasket, owner: string): Promise<IndexWalletState> {
	const [shares] = await ethCall(x.chain, x.address, encode(SIG.balanceOf, owner));
	const legs = await Promise.all(
		x.legs.map(async (leg) => {
			const [assetBalance] = await ethCall(x.chain, leg.asset, encode(SIG.balanceOf, owner));
			const [allowance] = await ethCall(x.chain, leg.asset, encode(SIG.allowance, owner, x.address));
			return { assetBalance, allowance };
		}),
	);
	return { shares, legs };
}

export function encodeApproveLeg(
	x: IndexBasket,
	legIndex: number,
	amount: bigint,
): { to: string; data: string } {
	return { to: x.legs[legIndex].asset, data: encode(SIG.approve, x.address, amount) };
}

/** `minShares` guards the mint against an oracle move between quote and
 * inclusion; the contract prices off a live feed, so 0 skips only that check. */
export function encodeDeposit(
	x: IndexBasket,
	amounts: bigint[],
	minShares = 0n,
): { to: string; data: string } {
	const head = word(64); // offset of the amounts array (two head words)
	const len = word(amounts.length);
	const body = amounts.map(word).join("");
	return { to: x.address, data: SIG.deposit + head + word(minShares) + len + body };
}

// Each funded leg is routed through its vault's deposit, which enforces
// `mandate.minDepositUsd` per call, so every leg has its own floor.
const LEG_SIG = {
	legInfo: "0x4da69805", // legInfo(uint256) -> (vault, tranche, asset, trancheToken)
	mandate: "0x39b1b96d", // mandate()
	priceFeed: "0x741bef1a", // priceFeed()
	latestRoundData: "0xfeaf968c", // latestRoundData()
	feedDecimals: "0x313ce567", // decimals()
} as const;

const ceilDiv = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** Minimum asset amount per leg (same length as `x.legs`); 0 means "no gate". */
export async function readIndexMinimum(x: IndexBasket): Promise<bigint[]> {
	return Promise.all(
		x.legs.map(async (leg, i) => {
			const info = await ethCall(x.chain, x.address, encode(LEG_SIG.legInfo, BigInt(i)));
			const vaultWord = info[0] ?? 0n;
			if (vaultWord === 0n) return 0n;
			const vault = "0x" + vaultWord.toString(16).padStart(40, "0");

			const [mandate, feedWord] = await Promise.all([
				ethCall(x.chain, vault, LEG_SIG.mandate),
				ethCall(x.chain, vault, LEG_SIG.priceFeed),
			]);
			const minDepositUsd = mandate[3] ?? 0n;
			const feed = "0x" + (feedWord?.[0] ?? 0n).toString(16).padStart(40, "0");
			if (minDepositUsd === 0n || feed === "0x" + "0".repeat(40)) return 0n;

			const [round, [feedDec]] = await Promise.all([
				ethCall(x.chain, feed, LEG_SIG.latestRoundData),
				ethCall(x.chain, feed, LEG_SIG.feedDecimals),
			]);
			const usdPerAsset = round[1] ?? 0n;
			const dec = feedDec ?? 0n;
			if (usdPerAsset <= 0n || dec > 36n) return 0n;
			const priceWad = (usdPerAsset * 10n ** 18n) / 10n ** dec;
			if (priceWad === 0n) return 0n;
			return ceilDiv(minDepositUsd * 10n ** BigInt(leg.assetDecimals), priceWad);
		}),
	);
}

/** Like the single-asset basket, each leg's vault pulls the asset from the
 * index, and those approvals start at zero - one permissionless call sets all. */
export async function readIndexReady(x: IndexBasket): Promise<boolean> {
	const ok = await Promise.all(
		x.legs.map(async (_leg, i) => {
			const info = await ethCall(x.chain, x.address, encode(LEG_SIG.legInfo, BigInt(i)));
			const vaultWord = info[0] ?? 0n;
			if (vaultWord === 0n) return false;
			const vault = "0x" + vaultWord.toString(16).padStart(40, "0");
			const [allow] = await ethCall(
				x.chain,
				x.legs[i].asset,
				encode(SIG.allowance, x.address, vault),
			);
			return allow > 0n;
		}),
	);
	return ok.every(Boolean);
}

export function encodeEnsureApprovals(x: IndexBasket): { to: string; data: string } {
	return { to: x.address, data: SIG.ensureApprovals };
}

export function encodeRedeem(x: IndexBasket, shares: bigint): { to: string; data: string } {
	return { to: x.address, data: SIG.redeem + word(shares) };
}
