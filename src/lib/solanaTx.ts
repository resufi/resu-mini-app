import {
	ComputeBudgetProgram,
	Connection,
	PublicKey,
	Transaction,
	VersionedTransaction,
	SystemProgram,
} from "@solana/web3.js";
import {
	TOKEN_PROGRAM_ID,
	ASSOCIATED_TOKEN_PROGRAM_ID,
	getAssociatedTokenAddressSync,
	createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";
import { solanaDeployment, type SolanaContracts } from "./solana.ts";
import { env } from "./env.ts";

const RPC: Record<string, string> = {
	devnet: "https://api.devnet.solana.com",
	mainnet: "https://api.mainnet-beta.solana.com",
};

export const connection = () =>
	new Connection(
		env("VITE_SOLANA_RPC") ??
			RPC[solanaDeployment.network] ??
			RPC.devnet,
		"confirmed",
	);

async function discriminator(name: string): Promise<Uint8Array> {
	const data = new TextEncoder().encode(`global:${name}`);
	const hash = await crypto.subtle.digest("SHA-256", data);
	return new Uint8Array(hash).slice(0, 8);
}

const u64 = (v: bigint): Uint8Array => {
	const b = new Uint8Array(8);
	new DataView(b.buffer).setBigUint64(0, v, true);
	return b;
};

const key = (s: string) => new PublicKey(s);

const pda = (seeds: (Buffer | Uint8Array)[], programId: string) =>
	PublicKey.findProgramAddressSync(seeds, key(programId))[0];

export const trancheMint = (id: number, c: SolanaContracts) =>
	key(c.trancheMints[id]);

export const ticketAddress = (
	owner: PublicKey,
	trancheId: number,
	c: SolanaContracts,
) =>
	pda(
		[
			Buffer.from("ticket"),
			key(c.vault).toBuffer(),
			owner.toBuffer(),
			Buffer.from([trancheId]),
		],
		c.programId,
	);

export const assetAccount = (owner: PublicKey, c: SolanaContracts) =>
	getAssociatedTokenAddressSync(key(c.assetMint), owner);

export const shareAccount = (
	owner: PublicKey,
	trancheId: number,
	c: SolanaContracts,
) => getAssociatedTokenAddressSync(trancheMint(trancheId, c), owner);

// Marginfi `Bank` layout, mirroring programs/resu-vault/src/strategy.rs.
const W_ADDR = 32;
const BANK_MINT_OFF = 8;
const BANK_GROUP_OFF = 8 + 33;
const BANK_LIQUIDITY_VAULT_OFF = 8 + 104;
const BANK_ORACLE_KEYS_OFF = 8 + 288 + 314;
const MAX_ORACLE_KEYS = 5;

type StrategyKeys = {
	program: PublicKey;
	marginfiAccount: PublicKey;
	group: PublicKey;
	bank: PublicKey;
	liquidityVault: PublicKey;
	liquidityVaultAuthority: PublicKey;
	oracle: PublicKey;
	bankMint: PublicKey;
};

/**
 * Resolve the accounts the strategy CPI needs. The program and bank come from
 * the pool's artifact; the rest is read from the bank itself, the same way the
 * on-chain program does, so nothing here can drift from the deployment.
 */
async function strategyKeys(
	conn: Connection,
	c: SolanaContracts,
): Promise<StrategyKeys | null> {
	const s = c.strategy;
	if (!s) return null;

	const bank = key(s.bank);
	const info = await conn.getAccountInfo(bank);
	if (!info) throw new Error("Strategy bank account not found");
	const data = info.data;
	if (data.length < BANK_ORACLE_KEYS_OFF + MAX_ORACLE_KEYS * W_ADDR) {
		throw new Error("Strategy bank account is too short");
	}
	const at = (off: number) => new PublicKey(data.subarray(off, off + W_ADDR));

	const group = at(BANK_GROUP_OFF);
	const bankMint = at(BANK_MINT_OFF);
	const liquidityVault = at(BANK_LIQUIDITY_VAULT_OFF);

	let oracle: PublicKey | null = null;
	for (let i = 0; i < MAX_ORACLE_KEYS; i++) {
		const candidate = at(BANK_ORACLE_KEYS_OFF + i * W_ADDR);
		if (candidate.toBuffer().some((b) => b !== 0)) {
			oracle = candidate;
			break;
		}
	}
	if (!oracle) throw new Error("Strategy bank has no oracle");

	return {
		program: key(s.program),
		marginfiAccount: pda(
			[
				Buffer.from("marginfi_account"),
				group.toBuffer(),
				key(c.vault).toBuffer(),
				new Uint8Array([0, 0]),
				new Uint8Array([0, 0]),
			],
			s.program,
		),
		group,
		bank,
		liquidityVault,
		liquidityVaultAuthority: pda(
			[Buffer.from("liquidity_vault_auth"), bank.toBuffer()],
			s.program,
		),
		oracle,
		bankMint,
	};
}

async function ensureAccount(
	conn: Connection,
	tx: Transaction,
	owner: PublicKey,
	mint: PublicKey,
	address: PublicKey,
): Promise<void> {
	if (await conn.getAccountInfo(address)) return;
	tx.add(
		createAssociatedTokenAccountInstruction(owner, address, owner, mint),
	);
}

// Deposits and claims CPI into marginfi on top of the token work, which can
// exceed Solana's 200k default. Wallets simulate before signing, so an
// under-funded budget shows up as a scary "could be malicious" warning rather
// than a compute error - set it explicitly and simulate ourselves first.
const COMPUTE_UNITS = 600_000;

async function finalize(
	conn: Connection,
	tx: Transaction,
	payer: PublicKey,
): Promise<Uint8Array> {
	tx.feePayer = payer;
	tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
	tx.instructions.unshift(
		ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
	);

	return tx.serialize({ requireAllSignatures: false, verifySignatures: false });
}

/**
 * Run the transaction through the RPC before the wallet sees it. Wallets
 * simulate too, and when that simulation fails they show a red "this dApp may
 * be malicious" screen instead of the actual error. Catching it here keeps the
 * scary warning out of the flow and gives the user a readable reason.
 */
export async function preflight(transaction: Uint8Array): Promise<void> {
	const tx = Transaction.from(transaction);
	const sim = await connection().simulateTransaction(
		new VersionedTransaction(tx.compileMessage()),
		{ sigVerify: false, replaceRecentBlockhash: true },
	);
	if (sim.value.err) {
		const tail = (sim.value.logs ?? []).slice(-3).join(" ");
		throw new Error(
			`Transaction would fail: ${JSON.stringify(sim.value.err)}${tail ? ` - ${tail}` : ""}`,
		);
	}
}

export async function buildDeposit(
	owner: PublicKey,
	trancheId: number,
	amount: bigint,
	c: SolanaContracts,
): Promise<Uint8Array> {
	const conn = connection();
	const d = c;
	const tx = new Transaction();

	const shares = shareAccount(owner, trancheId, d);
	const asset = assetAccount(owner, d);
	const [, strategy] = await Promise.all([
		ensureAccount(conn, tx, owner, trancheMint(trancheId, d), shares),
		strategyKeys(conn, d),
	]);
	await ensureAccount(conn, tx, owner, key(d.assetMint), asset);

	const data = new Uint8Array([
		...(await discriminator("deposit")),
		trancheId,
		...u64(amount),
	]);

	tx.add({
		programId: key(d.programId),
		keys: [
			{ pubkey: key(d.vault), isSigner: false, isWritable: true },
			{ pubkey: key(d.assetMint), isSigner: false, isWritable: false },
			{ pubkey: key(d.assetVault), isSigner: false, isWritable: true },
			{ pubkey: trancheMint(trancheId, d), isSigner: false, isWritable: true },
			{ pubkey: owner, isSigner: true, isWritable: true },
			{ pubkey: asset, isSigner: false, isWritable: true },
			{ pubkey: shares, isSigner: false, isWritable: true },
			{ pubkey: strategy?.program ?? SystemProgram.programId, isSigner: false, isWritable: false },
			{ pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
			...(strategy
				? [
						{ pubkey: strategy.marginfiAccount, isSigner: false, isWritable: true },
						{ pubkey: strategy.group, isSigner: false, isWritable: false },
						{ pubkey: strategy.bank, isSigner: false, isWritable: true },
						{ pubkey: strategy.liquidityVault, isSigner: false, isWritable: true },
					]
				: []),
		],
		data: Buffer.from(data),
	});

	return finalize(conn, tx, owner);
}

export async function buildRequestWithdrawal(
	owner: PublicKey,
	trancheId: number,
	shares: bigint,
	c: SolanaContracts,
): Promise<Uint8Array> {
	const conn = connection();
	const d = c;
	const tx = new Transaction();

	const data = new Uint8Array([
		...(await discriminator("request_withdrawal")),
		trancheId,
		...u64(shares),
	]);

	tx.add({
		programId: key(d.programId),
		keys: [
			{ pubkey: key(d.vault), isSigner: false, isWritable: true },
			{ pubkey: key(d.assetMint), isSigner: false, isWritable: false },
			{ pubkey: trancheMint(trancheId, d), isSigner: false, isWritable: true },
			{ pubkey: owner, isSigner: true, isWritable: true },
			{ pubkey: shareAccount(owner, trancheId, d), isSigner: false, isWritable: true },
			{ pubkey: ticketAddress(owner, trancheId, d), isSigner: false, isWritable: true },
			{ pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
			{ pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
		],
		data: Buffer.from(data),
	});

	return finalize(conn, tx, owner);
}

export async function buildClaim(
	owner: PublicKey,
	trancheId: number,
	c: SolanaContracts,
): Promise<Uint8Array> {
	const conn = connection();
	const d = c;
	const tx = new Transaction();

	const asset = assetAccount(owner, d);
	const [, strategy] = await Promise.all([
		ensureAccount(conn, tx, owner, key(d.assetMint), asset),
		strategyKeys(conn, d),
	]);

	tx.add({
		programId: key(d.programId),
		keys: [
			{ pubkey: key(d.vault), isSigner: false, isWritable: true },
			{ pubkey: key(d.assetMint), isSigner: false, isWritable: false },
			{ pubkey: key(d.assetVault), isSigner: false, isWritable: true },
			{ pubkey: owner, isSigner: true, isWritable: true },
			{ pubkey: asset, isSigner: false, isWritable: true },
			{ pubkey: ticketAddress(owner, trancheId, d), isSigner: false, isWritable: true },
			{ pubkey: strategy?.program ?? SystemProgram.programId, isSigner: false, isWritable: false },
			{ pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
			// The program parses the strategy twice: once to accrue, then - because a
			// payout may withdraw from the lending position - with the extra accounts
			// the marginfi withdraw CPI needs.
			...(strategy
				? [
						{ pubkey: strategy.marginfiAccount, isSigner: false, isWritable: true },
						{ pubkey: strategy.group, isSigner: false, isWritable: false },
						{ pubkey: strategy.bank, isSigner: false, isWritable: true },
						{ pubkey: strategy.liquidityVault, isSigner: false, isWritable: true },
						{ pubkey: strategy.liquidityVaultAuthority, isSigner: false, isWritable: false },
						{ pubkey: strategy.oracle, isSigner: false, isWritable: false },
						{ pubkey: strategy.bankMint, isSigner: false, isWritable: false },
					]
				: []),
		],
		data: Buffer.from(await discriminator("claim")),
	});

	return finalize(conn, tx, owner);
}

export { ASSOCIATED_TOKEN_PROGRAM_ID };
