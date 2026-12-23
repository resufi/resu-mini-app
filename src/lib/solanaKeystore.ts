import { Keypair } from "@solana/web3.js";
import { KEYSTORE_VERSION, KeystoreError, PBKDF2_ITERATIONS } from "./evmKeystore.ts";

/**
 * Self-custodial Solana wallet keystore, mirroring evmKeystore.ts.
 *
 * The ed25519 keypair is generated on the device (CSPRNG) and stored only in
 * localStorage, encrypted with AES-256-GCM under a key derived from the
 * user's passphrase with PBKDF2-SHA256. The connected TON address and the
 * keystore version are bound into the ciphertext as AAD, so a keystore copied
 * to another TON address or edited on disk fails to decrypt.
 *
 * The plaintext key exists in memory only while the wallet is unlocked.
 * Nothing here ever touches the network.
 */

const STORAGE_PREFIX = "resu:solana-keystore:";

const B58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export type SolanaKeystore = {
	version: 1;
	tonAddress: string;
	solanaAddress: string;
	kdf: "PBKDF2-SHA256";
	iterations: number;
	salt: string;
	iv: string;
	ciphertext: string;
};

export type UnlockedSolanaWallet = {
	keypair: Keypair;
	address: string;
};

export type CreatedSolanaWallet = UnlockedSolanaWallet & {
	secretKey: string;
};

function storage(): Storage | null {
	try {
		return typeof localStorage === "undefined" ? null : localStorage;
	} catch {
		return null;
	}
}

function storageKey(tonAddress: string): string {
	return `${STORAGE_PREFIX}${tonAddress}`;
}

function toBase64(bytes: Uint8Array): string {
	let bin = "";
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
	const bin = atob(value);
	const out = new Uint8Array(new ArrayBuffer(bin.length));
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function encodeBase58(bytes: Uint8Array): string {
	let n = 0n;
	for (const b of bytes) n = n * 256n + BigInt(b);
	let out = "";
	while (n > 0n) {
		out = B58_ALPHABET[Number(n % 58n)] + out;
		n /= 58n;
	}
	for (const b of bytes) {
		if (b !== 0) break;
		out = "1" + out;
	}
	return out;
}

function decodeBase58(value: string): Uint8Array {
	let n = 0n;
	for (const ch of value) {
		const idx = B58_ALPHABET.indexOf(ch);
		if (idx < 0) throw new KeystoreError("invalid-key", "Invalid secret key.");
		n = n * 58n + BigInt(idx);
	}
	const bytes: number[] = [];
	while (n > 0n) {
		bytes.unshift(Number(n % 256n));
		n /= 256n;
	}
	for (const ch of value) {
		if (ch !== "1") break;
		bytes.unshift(0);
	}
	return Uint8Array.from(bytes);
}

function aadFor(tonAddress: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`resu-solana-keystore-v${KEYSTORE_VERSION}:${tonAddress}`);
}

function subtle(): SubtleCrypto {
	const s = typeof crypto === "undefined" ? undefined : crypto.subtle;
	if (!s) {
		throw new KeystoreError("unsupported", "WebCrypto is not available on this device.");
	}
	return s;
}

async function deriveKey(
	passphrase: string,
	salt: Uint8Array<ArrayBuffer>,
	iterations: number,
	usage: KeyUsage[],
): Promise<CryptoKey> {
	const s = subtle();
	const base = await s.importKey(
		"raw",
		new TextEncoder().encode(passphrase),
		"PBKDF2",
		false,
		["deriveKey"],
	);
	return s.deriveKey(
		{ name: "PBKDF2", salt, iterations, hash: "SHA-256" },
		base,
		{ name: "AES-GCM", length: 256 },
		false,
		usage,
	);
}

async function encryptKeystore(
	tonAddress: string,
	passphrase: string,
	secretKey: Uint8Array,
	solanaAddress: string,
): Promise<SolanaKeystore> {
	const s = subtle();
	const salt = new Uint8Array(new ArrayBuffer(16));
	const iv = new Uint8Array(new ArrayBuffer(12));
	crypto.getRandomValues(salt);
	crypto.getRandomValues(iv);
	const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS, ["encrypt"]);
	const ciphertext = await s.encrypt(
		{ name: "AES-GCM", iv, additionalData: aadFor(tonAddress) },
		key,
		Uint8Array.from(secretKey),
	);
	return {
		version: KEYSTORE_VERSION,
		tonAddress,
		solanaAddress,
		kdf: "PBKDF2-SHA256",
		iterations: PBKDF2_ITERATIONS,
		salt: toBase64(salt),
		iv: toBase64(iv),
		ciphertext: toBase64(new Uint8Array(ciphertext)),
	};
}

export function hasSolanaKeystore(tonAddress: string): boolean {
	return readSolanaKeystore(tonAddress) !== null;
}

export function readSolanaKeystore(tonAddress: string): SolanaKeystore | null {
	const store = storage();
	if (!store) return null;
	let raw: string | null;
	try {
		raw = store.getItem(storageKey(tonAddress));
	} catch {
		return null;
	}
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<SolanaKeystore>;
		if (
			parsed.version !== KEYSTORE_VERSION ||
			parsed.tonAddress !== tonAddress ||
			typeof parsed.solanaAddress !== "string" ||
			parsed.kdf !== "PBKDF2-SHA256" ||
			typeof parsed.iterations !== "number" ||
			parsed.iterations < 100_000 ||
			typeof parsed.salt !== "string" ||
			typeof parsed.iv !== "string" ||
			typeof parsed.ciphertext !== "string"
		) {
			return null;
		}
		return parsed as SolanaKeystore;
	} catch {
		return null;
	}
}

function writeKeystore(keystore: SolanaKeystore): void {
	const store = storage();
	if (!store) {
		throw new KeystoreError("storage", "Local storage is not available on this device.");
	}
	try {
		store.setItem(storageKey(keystore.tonAddress), JSON.stringify(keystore));
	} catch {
		throw new KeystoreError("storage", "Could not save the encrypted wallet on this device.");
	}
}

/** Accept a base58 secret key (Phantom/Solflare) or a JSON byte array, 64 or 32 bytes. */
function normalizeSecretKey(input: string): Uint8Array {
	const trimmed = input.trim();
	let bytes: Uint8Array;
	if (trimmed.startsWith("[")) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			throw new KeystoreError("invalid-key", "Invalid secret key.");
		}
		if (!Array.isArray(parsed) || !parsed.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
			throw new KeystoreError("invalid-key", "Invalid secret key.");
		}
		bytes = Uint8Array.from(parsed as number[]);
	} else {
		try {
			bytes = decodeBase58(trimmed);
		} catch {
			throw new KeystoreError("invalid-key", "Invalid secret key.");
		}
	}
	if (bytes.length !== 32 && bytes.length !== 64) {
		throw new KeystoreError("invalid-key", "Invalid secret key.");
	}
	return bytes;
}

function keypairFromBytes(bytes: Uint8Array): Keypair {
	try {
		return bytes.length === 32
			? Keypair.fromSeed(bytes)
			: Keypair.fromSecretKey(bytes);
	} catch {
		throw new KeystoreError("invalid-key", "Invalid secret key.");
	}
}

/** Validate a pasted Solana secret key without storing it. Throws KeystoreError. */
export function validateSolanaSecretKey(input: string): void {
	keypairFromBytes(normalizeSecretKey(input));
}

/** Generate a fresh Solana keypair, encrypt it and save it for this TON address. */
export async function createSolanaKeystore(
	tonAddress: string,
	passphrase: string,
): Promise<CreatedSolanaWallet> {
	if (readSolanaKeystore(tonAddress)) {
		throw new KeystoreError("unsupported", "A wallet already exists for this TON address.");
	}
	const keypair = Keypair.generate();
	const address = keypair.publicKey.toBase58();
	const secret = Uint8Array.from(keypair.secretKey);
	const keystore = await encryptKeystore(tonAddress, passphrase, secret, address);
	writeKeystore(keystore);
	return { keypair, address, secretKey: encodeBase58(secret) };
}

/** Validate a pasted Solana secret key, encrypt it and save it for this TON address. */
export async function importSolanaKeystore(
	tonAddress: string,
	secretInput: string,
	passphrase: string,
): Promise<UnlockedSolanaWallet> {
	if (readSolanaKeystore(tonAddress)) {
		throw new KeystoreError("unsupported", "A wallet already exists for this TON address.");
	}
	const keypair = keypairFromBytes(normalizeSecretKey(secretInput));
	const address = keypair.publicKey.toBase58();
	const secret = Uint8Array.from(keypair.secretKey);
	const keystore = await encryptKeystore(tonAddress, passphrase, secret, address);
	writeKeystore(keystore);
	return { keypair, address };
}

/** Decrypt the stored Solana keystore for this TON address. Throws "wrong-passphrase" on bad input. */
export async function unlockSolanaKeystore(
	tonAddress: string,
	passphrase: string,
): Promise<UnlockedSolanaWallet> {
	const keystore = readSolanaKeystore(tonAddress);
	if (!keystore) {
		throw new KeystoreError("no-keystore", "No wallet is stored for this TON address.");
	}
	const s = subtle();
	let plaintext: ArrayBuffer;
	try {
		const key = await deriveKey(
			passphrase,
			fromBase64(keystore.salt),
			keystore.iterations,
			["decrypt"],
		);
		plaintext = await s.decrypt(
			{
				name: "AES-GCM",
				iv: fromBase64(keystore.iv),
				additionalData: aadFor(tonAddress),
			},
			key,
			fromBase64(keystore.ciphertext),
		);
	} catch {
		throw new KeystoreError("wrong-passphrase", "Wrong passphrase.");
	}
	let keypair: Keypair;
	try {
		const bytes = new Uint8Array(plaintext);
		keypair = bytes.length === 32 ? Keypair.fromSeed(bytes) : Keypair.fromSecretKey(bytes);
	} catch {
		throw new KeystoreError("corrupted", "The stored wallet is corrupted.");
	}
	if (keypair.publicKey.toBase58() !== keystore.solanaAddress) {
		throw new KeystoreError("corrupted", "The stored wallet is corrupted.");
	}
	return { keypair, address: keypair.publicKey.toBase58() };
}

/** Reveal the stored secret key (base58, 64 bytes, Phantom-compatible) for backup. */
export async function exportSolanaKey(
	tonAddress: string,
	passphrase: string,
): Promise<{ address: string; secretKey: string }> {
	const { keypair, address } = await unlockSolanaKeystore(tonAddress, passphrase);
	return { address, secretKey: encodeBase58(Uint8Array.from(keypair.secretKey)) };
}
