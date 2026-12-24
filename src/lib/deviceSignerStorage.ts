import {
	DeviceSignerKeyStorage,
	type BiometricPolicy,
	type DeviceKeyAlgorithm,
} from "@crossmint/wallets-sdk";

/**
 * Local device signer storage for the Crossmint embedded wallet.
 *
 * The stock `IframeDeviceSignerKeyStorage` throws `UnsupportedBrowserError`
 * in Telegram's in-app browsers (iOS WKWebView, Android WebView) because their
 * UA does not match the partitioned-storage allowlist, which leaves the wallet
 * provider without a storage and every device signer call fails with
 * "A DeviceSignerKeyStorage must be provided to create a device signer".
 *
 * This implementation keeps P-256 keys in the app's own IndexedDB (same
 * origin as the app, so it is partitioned per Telegram/embedder anyway) and
 * signs with WebCrypto. The key/signature encodings match the official storage:
 * public key is the raw 65-byte point base64-encoded, `signMessage` signs the
 * base64-decoded message with ECDSA/SHA-256 and returns `r`/`s` as 0x-hex.
 */

const DB_NAME = "resu-device-signer";
const DB_VERSION = 1;
const STORE = "keys";
const SIGNER_LOCATOR_PREFIX = "crossmint:device-signer-locator:";
const APPROVING_MEMBERS_PREFIX = "crossmint:device-recovery-approving-members:";
const HINT_PREFIX = "resu:device-signer-hint:";
// Synthetic "address" used to select a stored key that is not bound to any
// wallet address yet (keys created before address binding existed). The SDK's
// createDeviceSigner(address) only calls storage.getKey(address), so any token
// the storage understands works to pick a key by its public key.
const KEY_ADDRESS_PREFIX = "resu-key:";

type KeyRecord = {
	publicKeyBase64: string;
	privateKeyPkcs8: ArrayBuffer;
	addresses: string[];
	createdAt: number;
};

function normalizeAddress(address: string): string {
	return /^0x/i.test(address) ? address.toLowerCase() : address;
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
	const binary = atob(value);
	const bytes = new Uint8Array(new ArrayBuffer(binary.length));
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
	return hex;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () =>
			reject(request.error ?? new Error("Device signer storage request failed"));
	});
}

function transactionDone(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error("Device signer storage transaction failed"));
		tx.onabort = () => reject(tx.error ?? new Error("Device signer storage transaction aborted"));
	});
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(STORE)) {
				const store = db.createObjectStore(STORE, { keyPath: "publicKeyBase64" });
				store.createIndex("addresses", "addresses", { multiEntry: true });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => {
			dbPromise = null;
			reject(request.error ?? new Error("Unable to open device signer storage"));
		};
	});
	return dbPromise;
}

function parseDevice(userAgent: string): string | null {
	if (/iPad/.test(userAgent)) return "iPad";
	if (/iPhone/.test(userAgent)) return "iPhone";
	if (/Macintosh|Mac OS X/.test(userAgent)) return "Mac";
	if (/Windows/.test(userAgent)) return "Windows";
	if (/Android/.test(userAgent)) return "Android";
	if (/Linux/.test(userAgent)) return "Linux";
	if (/CrOS/.test(userAgent)) return "ChromeOS";
	return null;
}

function parseBrowser(userAgent: string): string | null {
	if (/Edg\//.test(userAgent)) return "Edge";
	if (/OPR\/|Opera/.test(userAgent)) return "Opera";
	if (typeof navigator !== "undefined" && "brave" in navigator) return "Brave";
	if (/Chrome\//.test(userAgent)) return "Chrome";
	if (/Safari\//.test(userAgent) && !/Chrome\//.test(userAgent)) return "Safari";
	if (/Firefox\//.test(userAgent)) return "Firefox";
	return null;
}

class LocalDeviceSignerKeyStorage extends DeviceSignerKeyStorage {
	constructor(apiKey: string) {
		super(apiKey);
	}

	async generateKey(
		params: {
			address?: string;
			algorithms?: DeviceKeyAlgorithm[];
			biometricPolicy?: BiometricPolicy;
			biometricExpirationTime?: number;
		} = {},
	): Promise<string> {
		this.requireP256(params.algorithms);

		const pair = (await crypto.subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			true,
			["sign", "verify"],
		)) as CryptoKeyPair;
		const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
		const privateKeyPkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
		const publicKeyBase64 = bytesToBase64(publicKey);

		await this.putRecord({
			publicKeyBase64,
			privateKeyPkcs8,
			addresses: params.address ? [normalizeAddress(params.address)] : [],
			createdAt: Date.now(),
		});

		return publicKeyBase64;
	}

	async mapAddressToKey(address: string, publicKeyBase64: string): Promise<void> {
		const record = await this.findRecordByPublicKey(publicKeyBase64);
		if (!record) {
			throw new Error("Device signer key not found on this device");
		}
		const normalized = normalizeAddress(address);
		// One wallet address maps to exactly one device key: drop the address
		// from any other key (older logins could leave several mapped to the same
		// wallet) so `getKey(address)` deterministically returns the bound one.
		// All work happens inside request callbacks to keep the transaction alive
		// on iOS WebKit, which auto-commits it when control returns to the loop.
		const db = await openDb();
		const tx = db.transaction(STORE, "readwrite");
		const store = tx.objectStore(STORE);
		const done = transactionDone(tx);
		const allReq = store.getAll();
		allReq.onsuccess = () => {
			const all = (allReq.result as KeyRecord[] | undefined) ?? [];
			for (const item of all) {
				if (item.publicKeyBase64 === publicKeyBase64) continue;
				if (!Array.isArray(item.addresses) || !item.addresses.includes(normalized)) continue;
				item.addresses = item.addresses.filter((value) => value !== normalized);
				store.put(item);
			}
			const target = all.find((item) => item.publicKeyBase64 === publicKeyBase64);
			if (target && !target.addresses.includes(normalized)) {
				target.addresses.push(normalized);
				store.put(target);
			}
		};
		await done;
	}

	async getKey(address: string): Promise<string | null> {
		const record = await this.findRecordByAddress(address);
		return record?.publicKeyBase64 ?? null;
	}

	async hasKey(publicKeyBase64: string): Promise<boolean> {
		return (await this.findRecordByPublicKey(publicKeyBase64)) !== null;
	}

	/**
	 * Addresses of wallet keys that were already bound to a wallet on this device,
	 * newest key first. Used to recover the key a returning user already has
	 * registered as a signer instead of minting a fresh one on every login.
	 */
	async listMappedAddresses(): Promise<string[]> {
		const db = await openDb();
		const tx = db.transaction(STORE, "readonly");
		const records =
			((await requestToPromise(tx.objectStore(STORE).getAll())) as KeyRecord[] | undefined) ?? [];
		records.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
		const out: string[] = [];
		const seen = new Set<string>();
		for (const record of records) {
			if (!Array.isArray(record.addresses)) continue;
			for (const address of record.addresses) {
				if (typeof address !== "string" || !address || seen.has(address)) continue;
				seen.add(address);
				out.push(address);
			}
		}
		return out;
	}

	/**
	 * Public keys of every device key kept on this device, oldest first. Keys
	 * from earlier app versions have no wallet address bound, so they are
	 * invisible to listMappedAddresses(); the oldest one is usually the key
	 * that was approved when the wallet was first created.
	 */
	async listStoredPublicKeys(): Promise<string[]> {
		const db = await openDb();
		const tx = db.transaction(STORE, "readonly");
		const records =
			((await requestToPromise(tx.objectStore(STORE).getAll())) as KeyRecord[] | undefined) ?? [];
		records.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
		return records
			.map((record) => record.publicKeyBase64)
			.filter((value): value is string => typeof value === "string" && value.length > 0);
	}

	async signMessage(address: string, message: string): Promise<{ r: string; s: string }> {
		const record = await this.findRecordByAddress(address);
		if (!record) {
			throw new Error(`No device signer key found for address ${address}`);
		}

		const key = await crypto.subtle.importKey(
			"pkcs8",
			record.privateKeyPkcs8,
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign"],
		);
		const signature = new Uint8Array(
			await crypto.subtle.sign(
				{ name: "ECDSA", hash: "SHA-256" },
				key,
				base64ToBytes(message),
			),
		);

		// WebCrypto ECDSA emits the raw r || s form (IEEE P1363, 64 bytes for P-256).
		return {
			r: `0x${bytesToHex(signature.slice(0, 32))}`,
			s: `0x${bytesToHex(signature.slice(32, 64))}`,
		};
	}

	async deleteKey(address: string): Promise<void> {
		const record = await this.findRecordByAddress(address);
		if (!record) return;

		const normalized = normalizeAddress(address);
		record.addresses = record.addresses.filter((item) => item !== normalized);
		if (record.addresses.length === 0) {
			await this.deleteRecord(record.publicKeyBase64);
		} else {
			await this.putRecord(record);
		}
	}

	getDeviceName(): string {
		if (typeof navigator === "undefined") return "Unknown Device";
		const userAgent = navigator.userAgent;
		const device = parseDevice(userAgent);
		const browser = parseBrowser(userAgent);
		if (device && browser) return `${browser} on ${device}`;
		return device ?? browser ?? "Unknown Device";
	}

	override async saveSignerLocator(address: string, signerLocator: string): Promise<void> {
		try {
			window.localStorage.setItem(`${SIGNER_LOCATOR_PREFIX}${address}`, signerLocator);
		} catch {
			// Storage can be unavailable (private mode / quota); the SDK treats it as optional.
		}
	}

	override async getSavedSignerLocator(address: string): Promise<string | null> {
		try {
			return window.localStorage.getItem(`${SIGNER_LOCATOR_PREFIX}${address}`);
		} catch {
			return null;
		}
	}

	override async saveApprovingMembers(
		address: string,
		memberLocators: string[] | null,
	): Promise<void> {
		try {
			const key = `${APPROVING_MEMBERS_PREFIX}${address}`;
			if (memberLocators == null) window.localStorage.removeItem(key);
			else window.localStorage.setItem(key, JSON.stringify(memberLocators));
		} catch {
			// See saveSignerLocator.
		}
	}

	override async getSavedApprovingMembers(address: string): Promise<string[] | null> {
		try {
			const raw = window.localStorage.getItem(`${APPROVING_MEMBERS_PREFIX}${address}`);
			if (raw == null) return null;
			const parsed: unknown = JSON.parse(raw);
			return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : null;
		} catch {
			return null;
		}
	}

	private async findRecordByPublicKey(publicKeyBase64: string): Promise<KeyRecord | null> {
		const db = await openDb();
		const tx = db.transaction(STORE, "readonly");
		const result = await requestToPromise(tx.objectStore(STORE).get(publicKeyBase64));
		return (result as KeyRecord | undefined) ?? null;
	}

	private async findRecordByAddress(address: string): Promise<KeyRecord | null> {
		if (address.startsWith(KEY_ADDRESS_PREFIX)) {
			return this.findRecordByPublicKey(address.slice(KEY_ADDRESS_PREFIX.length));
		}
		const db = await openDb();
		const tx = db.transaction(STORE, "readonly");
		const index = tx.objectStore(STORE).index("addresses");
		const result = await requestToPromise(index.get(normalizeAddress(address)));
		return (result as KeyRecord | undefined) ?? null;
	}

	private async putRecord(record: KeyRecord): Promise<void> {
		const db = await openDb();
		const tx = db.transaction(STORE, "readwrite");
		tx.objectStore(STORE).put(record);
		await transactionDone(tx);
	}

	private async deleteRecord(publicKeyBase64: string): Promise<void> {
		const db = await openDb();
		const tx = db.transaction(STORE, "readwrite");
		tx.objectStore(STORE).delete(publicKeyBase64);
		await transactionDone(tx);
	}
}

/**
 * Returns a storage when the browser can hold non-extractable-enough P-256 keys
 * and persist them (WebCrypto in a secure context + IndexedDB), otherwise
 * `undefined` so the provider reports a missing device signer instead of crashing.
 */
/** The storage created for the app, or null when this browser cannot hold device keys. */
export type DeviceSignerHandle = {
	mapAddressToKey(address: string, publicKeyBase64: string): Promise<void>;
	listMappedAddresses(): Promise<string[]>;
	getKey(address: string): Promise<string | null>;
	listStoredPublicKeys(): Promise<string[]>;
};

/** Address token that makes createDeviceSigner() reuse a stored key by its public key. */
export function deviceKeyAddress(publicKeyBase64: string): string {
	return `${KEY_ADDRESS_PREFIX}${publicKeyBase64}`;
}

let activeStorage: LocalDeviceSignerKeyStorage | null = null;

export function getDeviceSignerHandle(): DeviceSignerHandle | null {
	return activeStorage;
}

export function createDeviceSignerStorage(apiKey: string): DeviceSignerKeyStorage | undefined {
	if (typeof window === "undefined" || typeof indexedDB === "undefined") return undefined;
	const subtle = globalThis.crypto?.subtle;
	if (
		!subtle ||
		typeof subtle.generateKey !== "function" ||
		typeof subtle.importKey !== "function" ||
		typeof subtle.sign !== "function"
	) {
		return undefined;
	}
	try {
		activeStorage = new LocalDeviceSignerKeyStorage(apiKey);
		return activeStorage;
	} catch {
		return undefined;
	}
}

/**
 * Raw P-256 point (0x04 || x || y) base64-encoded, the same string Crossmint
 * uses as the device signer key id in this storage.
 */
export function devicePublicKeyToBase64(x: string, y: string): string | null {
	const hx = /^0x/i.test(x) ? x.slice(2) : x;
	const hy = /^0x/i.test(y) ? y.slice(2) : y;
	if (!/^[0-9a-fA-F]{64}$/.test(hx) || !/^[0-9a-fA-F]{64}$/.test(hy)) return null;
	const bytes = new Uint8Array(65);
	bytes[0] = 4;
	for (let i = 0; i < 32; i++) {
		bytes[1 + i] = Number.parseInt(hx.slice(i * 2, i * 2 + 2), 16);
		bytes[33 + i] = Number.parseInt(hy.slice(i * 2, i * 2 + 2), 16);
	}
	return bytesToBase64(bytes);
}

/** Wallet address this user last resolved on this device, used to look up the existing key. */
export function loadDeviceSignerHint(userId: string): string | null {
	try {
		const value = window.localStorage.getItem(`${HINT_PREFIX}${userId}`);
		return value && value.trim() ? value.trim() : null;
	} catch {
		return null;
	}
}

export function saveDeviceSignerHint(userId: string, address: string | null): void {
	try {
		if (address) window.localStorage.setItem(`${HINT_PREFIX}${userId}`, address);
		else window.localStorage.removeItem(`${HINT_PREFIX}${userId}`);
	} catch {
		// Storage can be unavailable (private mode / quota); hint recovery is best-effort.
	}
}
