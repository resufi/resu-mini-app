import type { Mandate } from "./config.ts";
import { env } from "./env.ts";

export const HYPEREVM = {
	chainId: 999,
	chainIdHex: "0x3e7",
	name: "HyperEVM",
	rpc: "https://rpc.hyperliquid.xyz/evm",
	explorer: "https://hyperevm-explorer.vercel.app",

	nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
} as const;

export const CONTRACTS = {
	vault: "0xa71B73207fB0B76d37413E7F3420AeFAaf22b264",

	asset: "0xb88339CB7199b77E23DB6E890353E22632Ba630f",
	hlp: "0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303",

	trancheTokens: [
		"0xe9A391a5417Cd6fFd4396b2049790E3C8DeD0CC4", // jrHLP
		"0xAF908F4BA0C5722326475aCD6911B1a483A42dB5", // mlHLP
		"0xdD0C964aE11d84e01133B0Ac3E9B12Dd6aF2055B", // srHLP
	],
} as const;

export const SIG = {
	nav: "0xc1590cd7",
	values: "0x971217b7",
	sharePrice: "0x61a9da23",
	coreBalance: "0x7499aff4",
	inTransit: "0xcaf173bc",
	hlpLockedUntil: "0x6a22fa4e",
	totalShares: "0x13f2dad0",
	claims: "0xa888c2cd",
	tickets: "0xdae7a13c",
	deposit: "0xf4d4c9d7",
	requestWithdrawal: "0xa9ac4ddb",
	claim: "0x95d4063f",
	balanceOf: "0x70a08231",
	allowance: "0xdd62ed3e",
	approve: "0x095ea7b3",
} as const;

const endpoint = () => env("VITE_HYPEREVM_RPC") ?? HYPEREVM.rpc;

let nextId = 1;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
	const res = await fetch(endpoint(), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
	});
	if (!res.ok) throw new Error(`HyperEVM RPC ${res.status}`);
	const json = (await res.json()) as { result?: T; error?: { message: string } };
	if (json.error) throw new Error(json.error.message);
	return json.result as T;
}

export const word = (v: bigint | number | string): string => {
	if (typeof v === "string") return v.toLowerCase().replace(/^0x/, "").padStart(64, "0");
	return BigInt(v).toString(16).padStart(64, "0");
};

export const encode = (selector: string, ...args: (bigint | number | string)[]): string =>
	selector + args.map(word).join("");

const words = (hex: string): bigint[] => {
	const body = hex.replace(/^0x/, "");
	const out: bigint[] = [];
	for (let i = 0; i + 64 <= body.length; i += 64) {
		out.push(BigInt("0x" + body.slice(i, i + 64)));
	}
	return out;
};

async function call(to: string, data: string): Promise<bigint[]> {
	return words(await rpc<string>("eth_call", [{ to, data }, "latest"]));
}

export type EvmVaultState = {
	nav: bigint;

	values: [bigint, bigint, bigint];
	totalShares: [bigint, bigint, bigint];

	claims: [bigint, bigint, bigint];
	coreBalance: bigint;
	inTransit: bigint;
	hlpLockedUntil: number;
};

export async function readVault(): Promise<EvmVaultState> {
	const V = CONTRACTS.vault;

	const [nav] = await call(V, SIG.nav);
	const vals = await call(V, SIG.values);
	const shares: bigint[] = [];
	const claims: bigint[] = [];
	for (const i of [0, 1, 2]) {
		shares.push((await call(V, encode(SIG.totalShares, i)))[0]);
		claims.push((await call(V, encode(SIG.claims, i)))[0]);
	}
	const [core] = await call(V, SIG.coreBalance);
	const [transit] = await call(V, SIG.inTransit);
	const [locked] = await call(V, SIG.hlpLockedUntil);

	return {
		nav,
		values: [vals[0], vals[1], vals[2]] as [bigint, bigint, bigint],
		totalShares: shares as [bigint, bigint, bigint],
		claims: claims as [bigint, bigint, bigint],
		coreBalance: core,
		inTransit: transit,
		hlpLockedUntil: Number(locked),
	};
}

export type EvmWalletState = {
	balance: bigint;

	allowance: bigint;
	shares: [bigint, bigint, bigint];
	tickets: { shares: bigint; unlockAt: number }[];
};

export async function readWallet(owner: string): Promise<EvmWalletState> {
	const [balance] = await call(CONTRACTS.asset, encode(SIG.balanceOf, owner));
	const [allowance] = await call(
		CONTRACTS.asset,
		encode(SIG.allowance, owner, CONTRACTS.vault),
	);

	const shares: bigint[] = [];
	const tickets: { shares: bigint; unlockAt: number }[] = [];
	for (const i of [0, 1, 2]) {
		shares.push(
			(await call(CONTRACTS.trancheTokens[i], encode(SIG.balanceOf, owner)))[0],
		);
		const t = await call(CONTRACTS.vault, encode(SIG.tickets, owner, i));
		tickets.push({ shares: t[0], unlockAt: Number(t[1]) });
	}

	return {
		balance,
		allowance,
		shares: shares as [bigint, bigint, bigint],
		tickets,
	};
}

export const MANDATE: Mandate = {
	maxLossBps: 0,
	withdrawDelay: 86400,
	seniorFeeBps: 0,
	seniorFeeToMezzBps: 0,
	mezzFeeBps: 0,
	seniorRateBps: 600,
	mezzRateBps: 1200,
	weights: [35, 35, 30],
	minDeposit: "1000000",
};
