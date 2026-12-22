import { encode, evmRpc } from "./evm.ts";
import { readTokenBalance } from "./zap.ts";
import type { TypedDataPayload } from "../hooks/useEvmWallet.ts";

/** Robinhood chain one-transaction entry into the SPY vault (RobinhoodZap.sol). */
export const ZAP = {
	chainId: 4663,
	helper: "0x4C22696659D85F56d51CB79708fd0C19F8502Ad3",
	usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
	spy: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C",
	lifi: "0xB477751B76CF82d00a686A1232f5fCD772414Af3",
} as const;

export const USDG_DECIMALS = 6n;

const SPY_DOMAIN = {
	name: "SPDR S&P 500 ETF Trust • Robinhood Token",
	version: "1",
	chainId: ZAP.chainId,
	verifyingContract: ZAP.spy,
};

const USDG_DOMAIN = {
	name: "Global Dollar",
	version: "1",
	chainId: ZAP.chainId,
	verifyingContract: ZAP.usdg,
};

export function robinhoodZapAvailable(chain: string): boolean {
	return chain === "robinhood" && /^0x[0-9a-fA-F]{40}$/.test(ZAP.helper);
}

/** EIP-2612 permit for SPY: deposit SPY the user already holds in one tx. */
export function spyPermitTypedData(
	owner: string,
	value: bigint,
	nonce: bigint,
	deadline: bigint,
): TypedDataPayload {
	return {
		domain: SPY_DOMAIN,
		types: {
			Permit: [
				{ name: "owner", type: "address" },
				{ name: "spender", type: "address" },
				{ name: "value", type: "uint256" },
				{ name: "nonce", type: "uint256" },
				{ name: "deadline", type: "uint256" },
			],
		},
		primaryType: "Permit",
		message: {
			owner,
			spender: ZAP.helper,
			value,
			nonce,
			deadline,
		},
	};
}

/** EIP-3009 transferWithAuthorization for USDG: the helper pulls USDG itself. */
export function usdgAuthTypedData(
	from: string,
	value: bigint,
	validAfter: bigint,
	validBefore: bigint,
	nonce: string,
): TypedDataPayload {
	return {
		domain: USDG_DOMAIN,
		types: {
			TransferWithAuthorization: [
				{ name: "from", type: "address" },
				{ name: "to", type: "address" },
				{ name: "value", type: "uint256" },
				{ name: "validAfter", type: "uint256" },
				{ name: "validBefore", type: "uint256" },
				{ name: "nonce", type: "bytes32" },
			],
		},
		primaryType: "TransferWithAuthorization",
		message: {
			from,
			to: ZAP.helper,
			value,
			validAfter,
			validBefore,
			nonce,
		},
	};
}

export function randomNonce(): string {
	const b = new Uint8Array(32);
	crypto.getRandomValues(b);
	return "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function splitSignature(sig: string): { v: number; r: string; s: string } {
	const body = sig.replace(/^0x/, "");
	if (body.length !== 130) throw new Error("Invalid signature");
	let v = parseInt(body.slice(128, 130), 16);
	if (v < 27) v += 27;
	return { v, r: "0x" + body.slice(0, 64), s: "0x" + body.slice(64, 128) };
}

const word = (v: bigint | number | string): string => {
	if (typeof v === "string") return v.toLowerCase().replace(/^0x/, "").padStart(64, "0");
	return BigInt(v).toString(16).padStart(64, "0");
};

const SIG_DEPOSIT_WITH_PERMIT = "0xe26c6546"; // depositWithPermit(uint8,uint256,uint256,uint8,bytes32,bytes32)
const SIG_ZAP_WITH_AUTH = "0x507e1f13"; // zapWithAuthorization(uint8,uint256,uint256,bytes,uint256,uint256,bytes32,uint8,bytes32,bytes32)

export function encodeDepositWithPermit(
	tranche: number,
	amount: bigint,
	deadline: bigint,
	v: number,
	r: string,
	s: string,
): string {
	return SIG_DEPOSIT_WITH_PERMIT + encode("0x", tranche, amount, deadline, v, r, s);
}

export function encodeZapWithAuthorization(
	tranche: number,
	amountIn: bigint,
	minOut: bigint,
	swapData: string,
	validAfter: bigint,
	validBefore: bigint,
	nonce: string,
	v: number,
	r: string,
	s: string,
): string {
	const bytes = swapData.replace(/^0x/, "");
	const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
	const head =
		word(tranche) +
		word(amountIn) +
		word(minOut) +
		word(10 * 32) +
		word(validAfter) +
		word(validBefore) +
		word(nonce) +
		word(v) +
		word(r) +
		word(s);
	const tail = word(bytes.length / 2) + padded;
	return SIG_ZAP_WITH_AUTH + head + tail;
}

let nextId = 1;

async function ethCall(to: string, data: string): Promise<bigint> {
	const res = await fetch(evmRpc("robinhood"), {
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
	return BigInt(json.result ?? "0x0");
}

export function readUsdgBalance(owner: string): Promise<bigint> {
	return readTokenBalance("robinhood", ZAP.usdg, owner);
}

/** SPY EIP-2612 nonce for `owner`. */
export function readSpyNonce(owner: string): Promise<bigint> {
	return ethCall(ZAP.spy, encode("0x7ecebe00", owner));
}

export type SpyQuote = {
	buyAmount: bigint;

	minBuyAmount: bigint;

	data: string;

	ok: boolean;
};

type LifiResponse = {
	estimate?: { toAmount?: string; toAmountMin?: string; approvalAddress?: string };
	transactionRequest?: { to?: string; data?: string };
	message?: string;
};

/** USDG -> SPY swap calldata for the helper. Only routes executed by the
 * LI.FI diamond are accepted: that is the only contract the helper approves. */
export async function quoteUsdgToSpy(amountIn: bigint, helper: string): Promise<SpyQuote> {
	const params = new URLSearchParams({
		fromChain: String(ZAP.chainId),
		toChain: String(ZAP.chainId),
		fromToken: ZAP.usdg,
		toToken: ZAP.spy,
		fromAmount: amountIn.toString(),
		fromAddress: helper,
		slippage: "0.01",
		integrator: "resu",
	});
	const res = await fetch(`https://li.quest/v1/quote?${params}`);
	const empty: SpyQuote = { buyAmount: 0n, minBuyAmount: 0n, data: "", ok: false };
	if (res.status === 404) return empty;
	if (!res.ok) throw new Error(`LI.FI ${res.status}`);
	const j = (await res.json()) as LifiResponse;
	const to = j.transactionRequest?.to;
	const data = j.transactionRequest?.data;
	if (!to || !data || to.toLowerCase() !== ZAP.lifi.toLowerCase()) return empty;
	if (!j.estimate?.approvalAddress) return empty;
	if (j.estimate.approvalAddress.toLowerCase() !== ZAP.lifi.toLowerCase()) return empty;
	const buyAmount = BigInt(j.estimate.toAmount ?? "0");
	const minBuyAmount = BigInt(j.estimate.toAmountMin ?? "0");
	if (minBuyAmount <= 0n) return empty;
	return { buyAmount, minBuyAmount, data, ok: true };
}
