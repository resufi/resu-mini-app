import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { hexToBytes, toHex, type Hex } from "viem";

/**
 * Self-custodial EVM wallet keystore.
 *
 * The private key is generated on the device (CSPRNG) and stored only in
 * localStorage, encrypted with AES-256-GCM under a key derived from the
 * user's passphrase with PBKDF2-SHA256. The connected TON address and the
 * keystore version are bound into the ciphertext as AAD, so a keystore
 * copied to another TON address or edited on disk fails to decrypt.
 *
 * The plaintext key exists in memory only while the wallet is unlocked.
 * Nothing here ever touches the network.
 */

export const KEYSTORE_VERSION = 1;
export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 8;

const STORAGE_PREFIX = "resu:evm-keystore:";

export type KeystoreErrorCode =
	| "no-keystore"
	| "wrong-passphrase"
	| "corrupted"
	| "unsupported"
	| "invalid-key"
	| "storage";

export class KeystoreError extends Error {
	readonly code: KeystoreErrorCode;

	constructor(code: KeystoreErrorCode, message: string) {
		super(message);
		this.name = "KeystoreError";
		this.code = code;
	}
}

export type EvmKeystore = {
	version: 1;
	tonAddress: string;
	evmAddress: string;
	kdf: "PBKDF2-SHA256";
	iterations: number;
	salt: string;
	iv: string;
	ciphertext: string;
};

export type UnlockedWallet = {
	account: PrivateKeyAccount;
	address: string;
};

export type CreatedWallet = UnlockedWallet & {
	privateKey: Hex;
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

function aadFor(tonAddress: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`resu-evm-keystore-v${KEYSTORE_VERSION}:${tonAddress}`);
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
	privateKey: Hex,
	evmAddress: string,
): Promise<EvmKeystore> {
	const s = subtle();
	const salt = new Uint8Array(new ArrayBuffer(16));
	const iv = new Uint8Array(new ArrayBuffer(12));
	crypto.getRandomValues(salt);
	crypto.getRandomValues(iv);
	const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS, ["encrypt"]);
	const keyBytes = new Uint8Array(new ArrayBuffer(32));
	keyBytes.set(hexToBytes(privateKey));
	const ciphertext = await s.encrypt(
		{ name: "AES-GCM", iv, additionalData: aadFor(tonAddress) },
		key,
		keyBytes,
	);
	return {
		version: KEYSTORE_VERSION,
		tonAddress,
		evmAddress,
		kdf: "PBKDF2-SHA256",
		iterations: PBKDF2_ITERATIONS,
		salt: toBase64(salt),
		iv: toBase64(iv),
		ciphertext: toBase64(new Uint8Array(ciphertext)),
	};
}

export function hasKeystore(tonAddress: string): boolean {
	return readKeystore(tonAddress) !== null;
}

export function readKeystore(tonAddress: string): EvmKeystore | null {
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
		const parsed = JSON.parse(raw) as Partial<EvmKeystore>;
		if (
			parsed.version !== KEYSTORE_VERSION ||
			parsed.tonAddress !== tonAddress ||
			typeof parsed.evmAddress !== "string" ||
			parsed.kdf !== "PBKDF2-SHA256" ||
			typeof parsed.iterations !== "number" ||
			parsed.iterations < 100_000 ||
			typeof parsed.salt !== "string" ||
			typeof parsed.iv !== "string" ||
			typeof parsed.ciphertext !== "string"
		) {
			return null;
		}
		return parsed as EvmKeystore;
	} catch {
		return null;
	}
}

function writeKeystore(keystore: EvmKeystore): void {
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

/** Generate a fresh EVM key, encrypt it and save it for this TON address. */
export async function createKeystore(
	tonAddress: string,
	passphrase: string,
): Promise<CreatedWallet> {
	if (readKeystore(tonAddress)) {
		throw new KeystoreError("unsupported", "A wallet already exists for this TON address.");
	}
	const privateKey = generatePrivateKey();
	const account = privateKeyToAccount(privateKey);
	const keystore = await encryptKeystore(tonAddress, passphrase, privateKey, account.address);
	writeKeystore(keystore);
	return { account, address: account.address, privateKey };
}

/** Validate a pasted private key, encrypt it and save it for this TON address. */
export async function importKeystore(
	tonAddress: string,
	privateKeyInput: string,
	passphrase: string,
): Promise<UnlockedWallet> {
	if (readKeystore(tonAddress)) {
		throw new KeystoreError("unsupported", "A wallet already exists for this TON address.");
	}
	const privateKey = normalizePrivateKey(privateKeyInput);
	let account: PrivateKeyAccount;
	try {
		account = privateKeyToAccount(privateKey);
	} catch {
		throw new KeystoreError("invalid-key", "Invalid private key.");
	}
	const keystore = await encryptKeystore(tonAddress, passphrase, privateKey, account.address);
	writeKeystore(keystore);
	return { account, address: account.address };
}

async function decryptKeystore(
	tonAddress: string,
	passphrase: string,
): Promise<{ account: PrivateKeyAccount; address: string; privateKey: Hex }> {
	const keystore = readKeystore(tonAddress);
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
	const privateKey = toHex(new Uint8Array(plaintext));
	let account: PrivateKeyAccount;
	try {
		account = privateKeyToAccount(privateKey);
	} catch {
		throw new KeystoreError("corrupted", "The stored wallet is corrupted.");
	}
	if (account.address.toLowerCase() !== keystore.evmAddress.toLowerCase()) {
		throw new KeystoreError("corrupted", "The stored wallet is corrupted.");
	}
	return { account, address: account.address, privateKey };
}

/** Decrypt the stored keystore for this TON address. Throws "wrong-passphrase" on bad input. */
export async function unlockKeystore(
	tonAddress: string,
	passphrase: string,
): Promise<UnlockedWallet> {
	const { account, address } = await decryptKeystore(tonAddress, passphrase);
	return { account, address };
}

/** Reveal the stored private key for backup. Throws "wrong-passphrase" on bad input. */
export async function exportEvmKey(
	tonAddress: string,
	passphrase: string,
): Promise<{ address: string; privateKey: Hex }> {
	const { address, privateKey } = await decryptKeystore(tonAddress, passphrase);
	return { address, privateKey };
}

function normalizePrivateKey(input: string): Hex {
	const trimmed = input.trim();
	const hex = trimmed.startsWith("0x") || trimmed.startsWith("0X") ? trimmed.slice(2) : trimmed;
	if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
		throw new KeystoreError("invalid-key", "Invalid private key.");
	}
	return `0x${hex.toLowerCase()}`;
}
