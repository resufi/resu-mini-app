import type { Mandate } from "./config.ts";
import devnet from "../deployments/solana-devnet.json" with { type: "json" };
import mainnet from "../deployments/solana-mainnet.json" with { type: "json" };
import { env } from "./env.ts";

type SolanaDeployment = {
	network: string;
	programId: string | null;
	vault: string | null;
	registry: string | null;
	assetMint: string | null;
	assetVault: string | null;
	trancheMints: string[];
	mandate: Mandate;
};

const NETWORK = (env("VITE_SOLANA_NETWORK") ?? "mainnet") as
	| "devnet"
	| "mainnet";

export const solanaDeployment = (NETWORK === "mainnet"
	? mainnet
	: devnet) as unknown as SolanaDeployment;

const RPC: Record<string, string> = {
	devnet: "https://api.devnet.solana.com",
	// The official mainnet endpoint answers 403 to requests carrying an
	// `Origin` header (i.e. every browser request), so the pool would spin
	// forever. publicnode allows CORS and serves the same chain.
	mainnet: "https://solana-rpc.publicnode.com",
};

const endpoint = () => {
	const custom = env("VITE_SOLANA_RPC");
	if (custom) return custom;
	if (solanaDeployment.network === "mainnet") {
		throw new Error(
			"Set VITE_SOLANA_RPC: the public Solana endpoint rejects browser requests.",
		);
	}
	return RPC[solanaDeployment.network] ?? RPC.devnet;
};

const RPC_TIMEOUT_MS = 15_000;

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
	// A request that never answers used to leave the UI on "Loading balance…"
	// forever, so every call is bounded and HTTP failures surface as errors.
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
	try {
		const res = await fetch(endpoint(), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			signal: ctrl.signal,
		});
		if (!res.ok) {
			throw new Error(
				res.status === 429
					? "Solana RPC rate limit (429)"
					: `Solana RPC HTTP ${res.status}`,
			);
		}
		let body: { result?: T; error?: { message?: string } };
		try {
			body = await res.json();
		} catch {
			throw new Error("Solana RPC returned a non-JSON response");
		}
		if (body.error) throw new Error(body.error.message ?? "RPC error");
		return body.result as T;
	} catch (e) {
		if (ctrl.signal.aborted) throw new Error("Solana RPC timed out");
		throw e;
	} finally {
		clearTimeout(timer);
	}
}

type SolanaTranche = { totalAssets: bigint; totalShares: bigint };

type SolanaVaultState = {
	tranches: SolanaTranche[];
	principalDeposited: bigint;
	cumulativeLoss: bigint;
	mandate: Mandate;
	lastAccrualAt: number;
};

function reader(buf: Uint8Array) {
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	let o = 8;
	return {
		skipPubkey: (n = 1) => {
			o += 32 * n;
		},
		u16: () => {
			const v = view.getUint16(o, true);
			o += 2;
			return v;
		},
		u64: () => {
			const v = view.getBigUint64(o, true);
			o += 8;
			return v;
		},
		i64: () => {
			const v = view.getBigInt64(o, true);
			o += 8;
			return v;
		},
		u8: () => {
			const v = view.getUint8(o);
			o += 1;
			return v;
		},
		bytes: (n: number) => {
			const b = buf.subarray(o, o + n);
			o += n;
			return b;
		},
	};
}

/**
 * Read a pool's state. The vault address is passed in, not taken from the
 * global artifact: Solana has several pools (JitoSOL, the P0 USDC vault) and a
 * fixed address here made every pool after the first read the wrong account -
 * or, when that one was undeployed, show the wrong numbers silently.
 */
export async function readSolanaVault(vaultAddress: string): Promise<SolanaVaultState> {
	const vault = vaultAddress;
	if (!vault) throw new Error("Solana vault is not deployed");

	const res = await rpc<{ value: { data: [string, string] } | null }>(
		"getAccountInfo",
		[vault, { encoding: "base64" }],
	);
	if (!res.value) throw new Error("Vault account not found");

	const raw = Uint8Array.from(atob(res.value.data[0]), (c) => c.charCodeAt(0));
	const r = reader(raw);

	r.skipPubkey(3);
	r.skipPubkey(3);

	const mandate: Mandate = {
		maxLossBps: r.u16(),
		withdrawDelay: Number(r.i64()),
		seniorFeeBps: r.u16(),
		seniorFeeToMezzBps: r.u16(),
		mezzFeeBps: r.u16(),
	};

	const tranches = [0, 1, 2].map(() => ({
		totalAssets: r.u64(),
		totalShares: r.u64(),
	}));

	const principalDeposited = r.u64();
	const cumulativeLoss = r.u64();
	const lastAccrualAt = Number(r.i64());

	// Fields after the ones the books need: bump, metadata_admin, then the
	// optional P0 strategy (program + bank). Reading them lets the page show the
	// yield the lending position has already earned, with no keeper running.
	r.u8();
	r.bytes(32);
	const strategyProgram = r.bytes(32);
	const strategyBank = r.bytes(32);

	await creditLiveYield(tranches, vault, strategyProgram, strategyBank);

	return {
		tranches,
		principalDeposited,
		cumulativeLoss,
		lastAccrualAt,
		mandate,
	};
}

const I80F48_SCALE = 1n << 96n;
// Marginfi layout offsets, mirroring programs/resu-vault/src/strategy.rs.
// `MarginfiAccount` starts with `authority` (32) + `group` (32), so the
// `balances` array begins at 64 in the struct (72 in account data with the
// 8-byte discriminator).
const BALANCES_OFF = 8 + 64;
const BALANCE_SIZE = 104;
const MAX_BALANCES = 16;
const BALANCE_ACTIVE_OFF = 0;
const BALANCE_BANK_OFF = 1;
const BALANCE_ASSET_SHARES_OFF = 40;
const BANK_GROUP_OFF = 8 + 33;
const BANK_ASSET_SHARE_VALUE_OFF = 8 + 72;

const allZero = (b: Uint8Array): boolean => b.every((x) => x === 0);

/** Read a marginfi `WrappedI80F48` (little-endian, signed) as a bigint. */
function readI128LE(data: Uint8Array, off: number): bigint {
	let v = 0n;
	for (let i = 15; i >= 0; i--) v = (v << 8n) | BigInt(data[off + i] ?? 0);
	if ((data[off + 15] ?? 0) & 0x80) v -= 1n << 128n;
	return v;
}

/** The account's `asset_shares` in `bank`; zero when it has no such balance. */
function accountSharesForBank(data: Uint8Array, bank: Uint8Array): bigint {
	for (let i = 0; i < MAX_BALANCES; i++) {
		const base = BALANCES_OFF + i * BALANCE_SIZE;
		if (base + BALANCE_SIZE > data.length) return 0n;
		if (data[base + BALANCE_ACTIVE_OFF] === 0) continue;
		let same = true;
		for (let j = 0; j < 32; j++) {
			if (data[base + BALANCE_BANK_OFF + j] !== bank[j]) {
				same = false;
				break;
			}
		}
		if (same) return readI128LE(data, base + BALANCE_ASSET_SHARES_OFF);
	}
	return 0n;
}

async function fetchAccountData(address: string): Promise<Uint8Array | null> {
	const res = await rpc<{ value: { data: [string, string] } | null }>(
		"getAccountInfo",
		[address, { encoding: "base64" }],
	);
	return res.value
		? Uint8Array.from(atob(res.value.data[0]), (c) => c.charCodeAt(0))
		: null;
}

/**
 * Bring the tranche totals up to what the marginfi position actually backs.
 *
 * The keeper that ran `sync` every ten minutes is gone. Marginfi raises
 * `asset_share_value` on its own, so the position is worth more than the vault's
 * stored totals until someone touches the pool - and deposits and claims now
 * sync on-chain in their own transaction. For display, the same pro-rata split is
 * computed here, with dust to senior, so the numbers on the page match what the
 * user's next transaction will book.
 *
 * Only surplus is credited: a shortfall is a loss, and only the registry may
 * write one off. Any read failure leaves the booked totals untouched.
 */
async function creditLiveYield(
	tranches: SolanaTranche[],
	vault: string,
	program: Uint8Array,
	bank: Uint8Array,
): Promise<void> {
	if (allZero(program) || allZero(bank)) return;

	try {
		const { PublicKey } = await import("@solana/web3.js");
		const bankKey = new PublicKey(bank);
		const bankData = await fetchAccountData(bankKey.toBase58());
		if (!bankData || bankData.length < BANK_ASSET_SHARE_VALUE_OFF + 16) return;

		const group = new PublicKey(
			bankData.subarray(BANK_GROUP_OFF, BANK_GROUP_OFF + 32),
		);
		const [account] = PublicKey.findProgramAddressSync(
			[
				Buffer.from("marginfi_account"),
				group.toBuffer(),
				new PublicKey(vault).toBuffer(),
				new Uint8Array([0, 0]),
				new Uint8Array([0, 0]),
			],
			new PublicKey(program),
		);
		const accountData = await fetchAccountData(account.toBase58());
		if (!accountData) return;

		const shares = accountSharesForBank(accountData, bankKey.toBytes());
		const shareValue = readI128LE(bankData, BANK_ASSET_SHARE_VALUE_OFF);
		if (shares <= 0n || shareValue <= 0n) return;

		const position = (shares * shareValue) / I80F48_SCALE;
		const accounted = tranches.reduce((sum, t) => sum + t.totalAssets, 0n);
		const surplus = position - accounted;
		if (surplus <= 0n || accounted === 0n) return;

		let left = surplus;
		for (const t of tranches) {
			const add = (surplus * t.totalAssets) / accounted;
			t.totalAssets += add;
			left -= add;
		}
		// Rounding dust to senior, exactly as `distribute_surplus` does on-chain.
		tranches[tranches.length - 1].totalAssets += left;
	} catch {
		// Display-only: a failed read must not break the pool page.
	}
}

/**
 * The on-chain addresses a Solana pool needs. There is more than one
 * deployment (JitoSOL and the P0 USDC vault), and the global artifact is
 * empty whenever that particular vault was never deployed - so every PDA
 * must be derived from the *pool's own* artifact, never the global one.
 */
export type SolanaContracts = {
	programId: string;
	vault: string;
	assetMint: string;
	assetVault: string;
	trancheMints: string[];
	/**
	 * The lending strategy the vault deposits into, when enabled. The program and
	 * bank come from the artifact; everything else (group, liquidity vault,
	 * oracle, bank mint) is read from the bank account, exactly as the on-chain
	 * program does, so the addresses cannot drift from the deployment.
	 */
	strategy?: { program: string; bank: string };
};

export async function readSolanaWallet(
    owner: string,
    tranches: SolanaTranche[],
    contracts: SolanaContracts,
): Promise<WalletData> {
    const { PublicKey } = await import("@solana/web3.js");
    const { assetAccount, shareAccount, ticketAddress } = await import("./solanaTx");
    const key = new PublicKey(owner);

    const assetAta = assetAccount(key, contracts);
    const shareAtas = [0, 1, 2].map((t) => shareAccount(key, t, contracts));
    const tickets = [0, 1, 2].map((t) => ticketAddress(key, t, contracts));

    const infos = await rpc<{ value: (AccountInfo | null)[] }>("getMultipleAccounts", [
        [assetAta, ...shareAtas, ...tickets].map((a) => a.toBase58()),
        { encoding: "base64" },
    ]);
    const [assetInfo, ...rest] = infos.value;
    const shareInfos = rest.slice(0, 3);
    const ticketInfos = rest.slice(3, 6);

    const positions: SolanaPosition[] = [];
    for (const id of [0, 1, 2]) {
        const shares = tokenAmount(shareInfos[id]);
        const t = parseTicket(ticketInfos[id]);
        const pending = t?.pendingShares ?? 0n;
        if (shares === 0n && pending === 0n) continue;

        const tr = tranches[id];
        const total = shares + pending;
        positions.push({
            trancheId: id,
            shares,
            pendingShares: pending,
            unlockAt: t?.unlockAt ?? 0,
            valueNow:
                tr.totalShares === 0n ? 0n : (total * tr.totalAssets) / tr.totalShares,
        });
    }

    return { balance: tokenAmount(assetInfo), positions };
}

type AccountInfo = { data: [string, string] };

type SolanaPosition = {
    trancheId: number;
    shares: bigint;
    pendingShares: bigint;
    unlockAt: number;
    valueNow: bigint;
};

export type WalletData = { balance: bigint; positions: SolanaPosition[] };

const decode = (info: AccountInfo | null): Uint8Array | null =>
    info ? Uint8Array.from(atob(info.data[0]), (c) => c.charCodeAt(0)) : null;

function tokenAmount(info: AccountInfo | null): bigint {
    const raw = decode(info);
    if (!raw || raw.length < 72) return 0n;
    return new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getBigUint64(64, true);
}

function parseTicket(
    info: AccountInfo | null,
): { pendingShares: bigint; unlockAt: number } | null {
    const raw = decode(info);
    if (!raw) return null;
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

    let o = 8 + 32 + 32 + 1;
    const pendingShares = view.getBigUint64(o, true);
    o += 8;
    const unlockAt = Number(view.getBigInt64(o, true));
    return { pendingShares, unlockAt };
}

/** Pool-asset balance of a Solana owner wallet, read from its associated token account. */
export async function fetchAssetBalance(owner: string, contracts: SolanaContracts): Promise<string> {
	const { PublicKey } = await import("@solana/web3.js");
	const { assetAccount } = await import("./solanaTx");
	const ata = assetAccount(new PublicKey(owner), contracts);
	return (await readTokenBalance(ata.toBase58())).toString();
}

export async function readTokenBalance(address: string): Promise<bigint> {
	try {
		const res = await rpc<{ value: { amount: string } }>(
			"getTokenAccountBalance",
			[address],
		);
		return BigInt(res.value.amount);
	} catch {
		return 0n;
	}
}
