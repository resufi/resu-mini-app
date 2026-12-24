import { createPublicClient, erc20Abi, http, type Address, type Chain } from "viem";
import { arbitrum, base } from "viem/chains";
import { env } from "./env.ts";
import { t } from "../i18n/index.ts";
import { parseAmount } from "./format.ts";
import { EVM_CHAINS } from "./evm.ts";

/**
 * TON USDT (jetton master). The same token Omniston quotes on the TON side.
 */
export const TON_USDT = {
	id: {
		chain: {
			$case: "ton",
			value: {
				kind: {
					$case: "jetton",
					value: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
				},
			},
		},
	},
	meta: { symbol: "USDT", decimals: 6, display_name: "Tether USD" },
} as const;

/** Arbitrum USD₮0 with an EIP-2612 permit (used for withdrawals). */
const ARB_USDT0 = {
	id: {
		chain: {
			$case: "arbitrum",
			value: {
				kind: {
					$case: "erc20",
					value: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
				},
			},
		},
	},
	meta: { symbol: "USD₮0", decimals: 6, display_name: "USD₮0" },
	permit: {
		kind: "eip2612",
		domain: {
			name: "USD₮0",
			version: "1",
			chainId: 42161,
			verifyingContract: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9" as Address,
		},
	},
} as const;

/** Base USDC. No permit config: usable as a deposit target only. */
const BASE_USDC = {
	id: {
		chain: {
			$case: "base",
			value: {
				kind: {
					$case: "erc20",
					value: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
				},
			},
		},
	},
	meta: { symbol: "USDC", decimals: 6, display_name: "USD Coin" },
} as const;

export type BridgeAsset = typeof TON_USDT | typeof ARB_USDT0 | typeof BASE_USDC;

export type EvmBridgeChain = "arbitrum" | "base";

export type BridgeTarget = {
	chain: EvmBridgeChain;
	name: string;
	asset: BridgeAsset;
	token: string;
	address: Address;
	viemChain: Chain;
	rpc: string;
};

export const DEPOSIT_TARGETS: BridgeTarget[] = [
	{
		chain: "arbitrum",
		name: "Arbitrum",
		asset: ARB_USDT0,
		token: ARB_USDT0.meta.symbol,
		address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
		viemChain: arbitrum,
		rpc: EVM_CHAINS.arbitrum!.rpc,
	},
	{
		chain: "base",
		name: "Base",
		asset: BASE_USDC,
		token: BASE_USDC.meta.symbol,
		address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
		viemChain: base,
		rpc: EVM_CHAINS.base!.rpc,
	},
];

/** Only Arbitrum USD₮0 has a verified EIP-2612 permit config. */
export const WITHDRAW_SOURCES: BridgeTarget[] = [DEPOSIT_TARGETS[0]];

export const OMNISTON_INTEGRATOR_FEE_PIPS = 10_000;

/** Our own floor for deposits, set to the smallest pool minimum ($1). */
export const MIN_BRIDGE_USD = 1;
export const MIN_BRIDGE_UNITS = BigInt(MIN_BRIDGE_USD) * 10n ** 6n;

/** Withdrawals keep a higher floor so provider fees do not eat the transfer. */
export const MIN_WITHDRAW_USD = 10;
export const MIN_WITHDRAW_UNITS = BigInt(MIN_WITHDRAW_USD) * 10n ** 6n;

export function omnistonApiUrl(): string {
	return env("VITE_OMNISTON_API_URL") ?? "wss://omni-ws.ston.fi";
}

export function integratorAddressOnTon(): string | undefined {
	return env("VITE_OMNISTON_INTEGRATOR_ADDRESS_ON_TON");
}

export function integratorAddressOnEvm(): string | undefined {
	return env("VITE_OMNISTON_INTEGRATOR_ADDRESS_ON_EVM");
}

function stonApiBaseUrl(): string {
	return env("VITE_STON_API_BASE_URL") ?? "https://api.ston.fi";
}

export function shortAddress(address: string): string {
	return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Full-precision decimal string from base units, trailing zeros trimmed. */
export function formatAssetInputAmount(raw: string, decimals: number): string {
	let units: bigint;
	try {
		units = BigInt(raw);
	} catch {
		return "";
	}
	if (units <= 0n) return "";
	const one = 10n ** BigInt(decimals);
	const whole = units / one;
	const frac = (units % one).toString().padStart(decimals, "0").replace(/0+$/, "");
	return frac ? `${whole}.${frac}` : whole.toString();
}

export function formatAssetAmount(raw: string | bigint, decimals: number, maxFractionDigits = 2): string {
	let units: bigint;
	try {
		units = BigInt(raw);
	} catch {
		return `0`;
	}
	if (units <= 0n) return "0";
	const one = 10n ** BigInt(decimals);
	const whole = units / one;
	const frac = (units % one)
		.toString()
		.padStart(decimals, "0")
		.slice(0, maxFractionDigits)
		.replace(/0+$/, "");
	const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
	return frac ? `${wholeStr}.${frac}` : wholeStr;
}

export function validateBridgeAmount(
	amount: string,
	decimals: number,
	balance?: string | null,
	minUsd: number = MIN_BRIDGE_USD,
): string | null {
	if (!amount.trim()) return null;
	const units = parseAmount(amount, BigInt(decimals));
	if (units === null) return t("Invalid amount");
	if (units < BigInt(minUsd) * 10n ** BigInt(decimals))
		return t("Minimum amount is ${min}", { min: minUsd });
	if (balance !== undefined && balance !== null && units > BigInt(balance))
		return t("Exceeds your balance");
	return null;
}

/** Price impact as a decimal fraction (0.012 = 1.2%), derived from the quote itself. */
export function quotePriceImpact(quote: {
	inputUnits: string;
	outputUnits: string;
}): number {
	const input = Number(quote.inputUnits);
	const output = Number(quote.outputUnits);
	if (!Number.isFinite(input) || !Number.isFinite(output) || input <= 0 || output <= 0) return 0;
	return Math.max(0, 1 - output / input);
}

export function quoteFeeUnits(quote: {
	integratorFeeUnits?: string;
	protocolFeeUnits?: string;
}): bigint {
	try {
		const integrator = BigInt(quote.integratorFeeUnits ?? "0");
		const protocol = BigInt(quote.protocolFeeUnits ?? "0");
		return (integrator > 0n ? integrator : 0n) + (protocol > 0n ? protocol : 0n);
	} catch {
		return 0n;
	}
}

export async function fetchTonUsdtBalance(walletAddress: string): Promise<string> {
	const res = await fetch(
		`${stonApiBaseUrl()}/v1/wallets/${encodeURIComponent(walletAddress)}/assets/${encodeURIComponent(TON_USDT.id.chain.value.kind.value)}`,
	);
	if (!res.ok) throw new Error(`STON.fi API request failed with status ${res.status}.`);
	const json = (await res.json()) as { asset?: { balance?: string | null } };
	return json.asset?.balance ?? "0";
}

export async function fetchEvmTokenBalance(target: BridgeTarget, walletAddress: string): Promise<string> {
	const client = createPublicClient({ chain: target.viemChain, transport: http(target.rpc) });
	const balance = await client.readContract({
		address: target.address,
		abi: erc20Abi,
		functionName: "balanceOf",
		args: [walletAddress as Address],
	});
	return balance.toString();
}
