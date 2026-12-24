import type { ChainId } from "./chains.ts";
import { evmRpc, encode } from "./evm.ts";

let nextId = 1;

async function ethCall(chain: ChainId, to: string, data: string): Promise<bigint> {
	const res = await fetch(evmRpc(chain), {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "eth_call", params: [{ to, data }, "latest"] }),
	});
	if (!res.ok) throw new Error(`EVM RPC ${res.status}`);
	const json = (await res.json()) as { result?: string; error?: { message: string } };
	if (json.error) throw new Error(json.error.message);
	return BigInt(json.result ?? "0x0");
}

export function readTokenBalance(chain: ChainId, token: string, owner: string): Promise<bigint> {
	return ethCall(chain, token, encode("0x70a08231", owner));
}
