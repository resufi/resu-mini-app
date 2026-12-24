/**
 * Resu auth worker — Telegram Mini App sign-in that issues RS256 JWTs for
 * Crossmint "Custom tokens" (Bring Your Own Auth) and prepares the user's
 * Crossmint smart wallets (EVM + Solana) via the server-side Wallets API.
 *
 * Endpoints:
 *   POST /auth/v1/telegram        { initData }                                  → { jwt, expiresAt, user }
 *   POST /auth/v1/wallets/ensure  { initData, deviceSigner: { publicKey, name } } → { wallets: { evm, solana } }
 *   GET  /.well-known/jwks.json  and  GET /auth/v1/jwks.json                    → { keys: [jwk] }
 *   GET  /health                                                                → { ok: true }
 *
 * Wallet setup: Crossmint smart wallets are created server-side, owned by
 * `userId:tg_<telegram id>`, with a server signer as recovery/admin signer
 * (derived from CROSSMINT_SERVER_SIGNER_SECRET, held only by this worker) and
 * the client's device signer registered as a delegated signer. Pending
 * approvals for that registration are signed by the server signer here.
 *
 * Bindings / vars (see wrangler.toml):
 *   CROSSMINT_PROJECT_ID            Crossmint project id — JWT `iss`
 *   CROSSMINT_ENVIRONMENT           "production" (default) or "staging"
 *   JWT_KID                         key id advertised in the JWT header and JWKS
 *   JWT_PRIVATE_KEY                 base64 PKCS#8 DER of the RSA private key (secret)
 *   JWT_PUBLIC_KEY                  base64 SPKI DER of the RSA public key (secret)
 *   TELEGRAM_BOT_TOKEN              Telegram bot token used to validate initData (secret)
 *   CROSSMINT_SERVER_API_KEY        Crossmint server API key `sk_...` (secret)
 *   CROSSMINT_SERVER_SIGNER_SECRET  64-hex (or xmsk1_ + 64-hex) server signer secret (secret)
 *   ALLOWED_ORIGINS                 comma-separated origins allowed for CORS
 *   ACCESS_TTL_SECONDS              access JWT lifetime (default 3600)
 *   INITDATA_MAX_AGE_SECONDS        max age of Telegram initData (default 86400)
 */

import { secp256k1 } from "@noble/curves/secp256k1";
import { ed25519 } from "@noble/curves/ed25519";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha2";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes, concatBytes } from "@noble/hashes/utils";
import bs58 from "bs58";

const enc = new TextEncoder();

const WALLET_API_PATH = "api/2025-06-09/wallets";
const INITDATA_FUTURE_SKEW_SEC = 300;
const CROSSMINT_TIMEOUT_MS = 15_000;
const SIGNER_POLL_INTERVAL_MS = 2_000;
const SIGNER_POLL_TIMEOUT_MS = 40_000;
// An already-registered signer that is still not active: wait briefly for an
// in-flight approval/confirmation, then let the client try another device key.
const SIGNER_EXISTING_POLL_TIMEOUT_MS = 15_000;
const SIGNER_STUCK_GRACE_MS = 1_000;
// A stale signer is polled faster than a fresh registration: the client may
// walk through a dozen local keys one by one, so each rejection should be cheap.
const SIGNER_STUCK_POLL_INTERVAL_MS = 400;
const SIGNER_OP_MAX_ATTEMPTS = 3;
const CROSSMINT_ALREADY_APPROVED = "Already has the required number of approvals";
// Crossmint caps combined admin + delegated signers per wallet (16). When a
// new device key hits the cap, stale delegated device signers are removed.
const SIGNER_LIMIT_REMOVAL_POLL_INTERVAL_MS = 1_500;
const SIGNER_LIMIT_REMOVAL_TIMEOUT_MS = 25_000;
const SIGNER_LIMIT_MAX_REMOVALS = 3;

// ---------- small helpers ----------

function b64url(bytes) {
	const bin = String.fromCharCode(...new Uint8Array(bytes));
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlEncodeString(str) {
	return b64url(enc.encode(str));
}

function fromBase64(b64) {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function bytesToBase64(bytes) {
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin);
}

function timingSafeEqual(a, b) {
	if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

function json(body, status = 200, extraHeaders = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
	});
}

function fail(status, code, message, extra = {}) {
	return json({ error: code, message, ...extra }, status);
}

class HttpError extends Error {
	constructor(status, code, message, extra = {}) {
		super(message);
		this.status = status;
		this.code = code;
		this.extra = extra;
	}
}

function delay(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readJson(request) {
	try {
		return await request.json();
	} catch {
		return null;
	}
}

async function hmacSha256(keyBytes, msgBytes) {
	const key = await crypto.subtle.importKey(
		"raw",
		keyBytes,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return new Uint8Array(await crypto.subtle.sign("HMAC", key, msgBytes));
}

// ---------- JWT ----------

let cachedSignKey = null;
let cachedPrivateKeyB64 = null;
let cachedVerifyKey = null;
let cachedPublicKeyB64 = null;

async function importPrivateKey(b64) {
	const key = await crypto.subtle.importKey(
		"pkcs8",
		fromBase64(b64),
		{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		false,
		["sign"],
	);
	return key;
}

async function importPublicKey(b64) {
	return crypto.subtle.importKey(
		"spki",
		fromBase64(b64),
		{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		true,
		["verify"],
	);
}

async function signJwt(env, { sub, nowSec, ttlSec }) {
	if (!cachedSignKey || cachedPrivateKeyB64 !== env.JWT_PRIVATE_KEY) {
		cachedSignKey = await importPrivateKey(env.JWT_PRIVATE_KEY);
		cachedPrivateKeyB64 = env.JWT_PRIVATE_KEY;
	}
	const kid = env.JWT_KID || "resu-auth-1";
	const header = { alg: "RS256", typ: "JWT", kid };
	const payload = {
		iss: env.CROSSMINT_PROJECT_ID,
		sub,
		aud: "crossmint.com",
		iat: nowSec,
		exp: nowSec + ttlSec,
	};
	const signingInput = `${b64urlEncodeString(JSON.stringify(header))}.${b64urlEncodeString(JSON.stringify(payload))}`;
	const signature = await crypto.subtle.sign(
		"RSASSA-PKCS1-v1_5",
		cachedSignKey,
		enc.encode(signingInput),
	);
	return { jwt: `${signingInput}.${b64url(signature)}`, expiresAt: (nowSec + ttlSec) * 1000 };
}

async function publicJwk(env) {
	if (!cachedVerifyKey || cachedPublicKeyB64 !== env.JWT_PUBLIC_KEY) {
		const key = await importPublicKey(env.JWT_PUBLIC_KEY);
		const jwk = await crypto.subtle.exportKey("jwk", key);
		cachedVerifyKey = { kty: jwk.kty, n: jwk.n, e: jwk.e };
		cachedPublicKeyB64 = env.JWT_PUBLIC_KEY;
	}
	return {
		...cachedVerifyKey,
		alg: "RS256",
		use: "sig",
		kid: env.JWT_KID || "resu-auth-1",
	};
}

// ---------- Telegram initData ----------

function invalidInitData(message = "Telegram sign-in data is invalid.") {
	return new HttpError(401, "invalid_init_data", message);
}

async function verifyInitData(env, initData, nowMs) {
	if (!env.TELEGRAM_BOT_TOKEN) {
		throw new HttpError(500, "server_error", "Telegram sign-in is not configured.");
	}
	if (typeof initData !== "string" || !initData) {
		throw invalidInitData("Telegram sign-in data is missing.");
	}
	if (initData.length > 8192) {
		throw invalidInitData();
	}

	const params = new URLSearchParams(initData);
	const hash = params.get("hash");
	if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
		throw invalidInitData();
	}

	const pairs = [];
	for (const [key, value] of params) {
		if (key === "hash") continue;
		pairs.push(`${key}=${value}`);
	}
	pairs.sort();
	const dataCheckString = pairs.join("\n");

	// secret_key = HMAC_SHA256(key="WebAppData", message=bot_token)
	const secretKey = await hmacSha256(enc.encode("WebAppData"), enc.encode(env.TELEGRAM_BOT_TOKEN));
	const expected = bytesToHex(await hmacSha256(secretKey, enc.encode(dataCheckString)));
	if (!timingSafeEqual(expected, hash.toLowerCase())) {
		throw invalidInitData();
	}

	const authDate = Number(params.get("auth_date"));
	const nowSec = Math.floor(nowMs / 1000);
	const maxAge = Number(env.INITDATA_MAX_AGE_SECONDS) || 86400;
	if (!Number.isFinite(authDate) || !Number.isInteger(authDate) || authDate <= 0) {
		throw invalidInitData();
	}
	if (authDate > nowSec + INITDATA_FUTURE_SKEW_SEC) {
		throw invalidInitData();
	}
	if (nowSec - authDate > maxAge) {
		throw new HttpError(401, "init_data_expired", "Telegram sign-in data has expired.");
	}

	let user = null;
	try {
		user = JSON.parse(params.get("user") || "");
	} catch {
		throw invalidInitData();
	}
	const id = user && user.id != null ? String(user.id) : "";
	if (!/^\d{1,20}$/.test(id)) {
		throw invalidInitData();
	}

	return {
		sub: `tg_${id}`,
		user: {
			id,
			username: typeof user.username === "string" && user.username ? user.username : null,
			firstName: typeof user.first_name === "string" && user.first_name ? user.first_name : null,
		},
		authDate,
	};
}

// ---------- server signer (Crossmint server-side signer secret) ----------

function toChecksumAddress(addrBytes) {
	const lower = bytesToHex(addrBytes).toLowerCase();
	const hash = bytesToHex(keccak_256(enc.encode(lower)));
	let out = "0x";
	for (let i = 0; i < 40; i++) {
		const ch = lower[i];
		out += parseInt(hash[i], 16) >= 8 ? ch.toUpperCase() : ch;
	}
	return out;
}

function crossmintEnvironment(env) {
	return env.CROSSMINT_ENVIRONMENT === "staging" ? "staging" : "production";
}

/**
 * Derives the Crossmint server signer key and address for a chain type,
 * matching the Crossmint SDK:
 *   hkdf(sha256, secret, "crossmint", `${projectId}:${environment}:${chainType}-${curve}`, 32)
 */
function deriveServerSigner(env, chainType) {
	if (!env.CROSSMINT_PROJECT_ID) {
		throw new HttpError(500, "server_error", "CROSSMINT_PROJECT_ID is not configured.");
	}
	const raw = typeof env.CROSSMINT_SERVER_SIGNER_SECRET === "string" ? env.CROSSMINT_SERVER_SIGNER_SECRET.trim() : "";
	const hex = raw.startsWith("xmsk1_") ? raw.slice(6) : raw;
	if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
		throw new HttpError(500, "server_error", "CROSSMINT_SERVER_SIGNER_SECRET is not configured correctly.");
	}
	const curve = chainType === "solana" ? "ed25519" : "secp256k1";
	const info = `${env.CROSSMINT_PROJECT_ID}:${crossmintEnvironment(env)}:${chainType}-${curve}`;
	const keyBytes = hkdf(sha256, hexToBytes(hex.toLowerCase()), "crossmint", info, 32);
	if (chainType === "solana") {
		const address = bs58.encode(ed25519.getPublicKey(keyBytes));
		return { chainType, keyBytes, address, locator: `server:${address}` };
	}
	const pub = secp256k1.getPublicKey(keyBytes, false);
	const address = toChecksumAddress(keccak_256(pub.subarray(1)).slice(-20));
	return { chainType, keyBytes, address, locator: `server:${address}` };
}

function normalizeDevicePublicKey(raw) {
	if (!raw || typeof raw !== "object") return null;
	const x = typeof raw.x === "string" ? raw.x : "";
	const y = typeof raw.y === "string" ? raw.y : "";
	const re = /^(?:0x)?([0-9a-fA-F]{64})$/;
	const mx = re.exec(x);
	const my = re.exec(y);
	if (!mx || !my) return null;
	return { x: `0x${mx[1].toLowerCase()}`, y: `0x${my[1].toLowerCase()}` };
}

function deviceSignerLocator(publicKey) {
	const bytes = concatBytes(
		new Uint8Array([4]),
		hexToBytes(publicKey.x.slice(2)),
		hexToBytes(publicKey.y.slice(2)),
	);
	return `device:${bytesToBase64(bytes)}`;
}

function normalizeSignerLocator(locator, chainType) {
	let s = typeof locator === "string" ? locator : "";
	if (s.startsWith("external-wallet:")) s = `server:${s.slice("external-wallet:".length)}`;
	return chainType === "evm" ? s.toLowerCase() : s;
}

function sameSigner(a, b, chainType) {
	return normalizeSignerLocator(a, chainType) === normalizeSignerLocator(b, chainType);
}

/**
 * Signs a Crossmint approval message with the server signer key.
 *   EVM:    EIP-191 personal_sign over raw bytes → 0x + 65-byte r||s||v (v = 27/28)
 *   Solana: ed25519 over bs58-decoded bytes → bs58 signature
 */
function signApprovalMessage(chainType, keyBytes, message) {
	if (chainType === "evm") {
		if (typeof message !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(message)) {
			throw new HttpError(502, "crossmint_error", "Wallet service returned an unexpected approval request.");
		}
		const raw = hexToBytes(message.slice(2).toLowerCase());
		const prefix = enc.encode(`\x19Ethereum Signed Message:\n${raw.length}`);
		const digest = keccak_256(concatBytes(prefix, raw));
		const sig = secp256k1.sign(digest, keyBytes);
		const out = new Uint8Array(65);
		out.set(sig.toCompactRawBytes(), 0);
		out[64] = 27 + sig.recovery;
		return `0x${bytesToHex(out)}`;
	}
	if (typeof message !== "string" || !message) {
		throw new HttpError(502, "crossmint_error", "Wallet service returned an unexpected approval request.");
	}
	const raw = bs58.decode(message);
	return bs58.encode(ed25519.sign(raw, keyBytes));
}

// ---------- Crossmint Wallets API ----------

function crossmintBase(env) {
	return crossmintEnvironment(env) === "staging" ? "https://staging.crossmint.com" : "https://www.crossmint.com";
}

function crossmintFailure(op, res, chainType) {
	const detail = res.data && typeof res.data === "object" ? res.data.message || res.data.error : null;
	console.error(
		`crossmint ${op} failed`,
		chainType ? `[${chainType}]` : "",
		res.status,
		typeof detail === "string" ? detail.slice(0, 300) : "",
	);
	const status = res.status;
	if (status === 401 || status === 403) {
		return new HttpError(502, "crossmint_auth_error", "Wallet service rejected the request.");
	}
	if (status === 429 || status >= 500 || status === 0) {
		return new HttpError(502, "crossmint_unavailable", "Wallet service is temporarily unavailable. Please try again.", {
			retryable: true,
		});
	}
	return new HttpError(502, "crossmint_error", "Wallet service request failed.");
}

async function cmRequest(env, method, path, body) {
	if (!env.CROSSMINT_SERVER_API_KEY) {
		throw new HttpError(500, "server_error", "Wallet service is not configured.");
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), CROSSMINT_TIMEOUT_MS);
	let res;
	let text;
	try {
		res = await fetch(`${crossmintBase(env)}/${path}`, {
			method,
			headers: {
				"X-API-KEY": env.CROSSMINT_SERVER_API_KEY,
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: controller.signal,
		});
		text = await res.text();
	} catch (error) {
		console.error("crossmint request failed", method, path.split("?")[0], error instanceof Error ? error.name : "error");
		throw new HttpError(502, "crossmint_unavailable", "Wallet service is temporarily unavailable. Please try again.", {
			retryable: true,
		});
	} finally {
		clearTimeout(timer);
	}
	let data = null;
	if (text) {
		try {
			data = JSON.parse(text);
		} catch {
			data = null;
		}
	}
	return { status: res.status, ok: res.ok, data };
}

async function cmGetWallet(env, walletLocator, chainType) {
	const res = await cmRequest(env, "GET", `${WALLET_API_PATH}/${walletLocator}`);
	if (res.ok) {
		if (res.data && typeof res.data === "object" && !("error" in res.data) && typeof res.data.address === "string") {
			return res.data;
		}
		if (res.data && typeof res.data === "object" && "error" in res.data) return null;
		throw crossmintFailure("getWallet", res, chainType);
	}
	if (res.status === 404) return null;
	throw crossmintFailure("getWallet", res, chainType);
}

async function cmCreateWallet(env, payload, chainType) {
	const res = await cmRequest(env, "POST", WALLET_API_PATH, payload);
	if (res.ok && res.data && typeof res.data === "object" && !("error" in res.data)) {
		return res.data;
	}
	// 409: wallet already exists (e.g. created by a concurrent request) — caller re-fetches.
	if (res.status === 409) return null;
	throw crossmintFailure("createWallet", res, chainType);
}

async function cmGetSigner(env, walletLocator, signerLocator, chainType) {
	const res = await cmRequest(
		env,
		"GET",
		`${WALLET_API_PATH}/${walletLocator}/signers/${encodeURIComponent(signerLocator)}`,
	);
	if (res.ok) {
		if (!res.data || typeof res.data !== "object" || "error" in res.data) return null;
		return res.data;
	}
	if (res.status === 404) return null;
	throw crossmintFailure("getSigner", res, chainType);
}

// Crossmint rejects signer registration / approval with 422 when the new wallet
// cannot pay the transaction fee from its own balance (Solana production default:
// fee payer = executing wallet, paid in USDC; a fresh wallet holds 0 USDC).
// The wallet exists and can already receive funds, so instead of failing the
// whole request we tell the client which asset to top up and how much.
const DEFAULT_FUNDING_ASSET = { solana: "USDC", evm: "ETH" };
const DEFAULT_FUNDING_AMOUNT = "0.05";

function fundingRequirement(env, chainType, detail) {
	const upper = String(chainType).toUpperCase();
	const configuredAsset = env[`WALLET_FUNDING_ASSET_${upper}`] || env.WALLET_FUNDING_ASSET;
	const configuredAmount = env[`WALLET_FUNDING_AMOUNT_${upper}`] || env.WALLET_FUNDING_AMOUNT;
	let parsedAsset = null;
	if (typeof detail === "string") {
		const match = detail.match(/insufficient\s+([A-Za-z0-9]{2,12})\s+balance/i);
		if (match) parsedAsset = match[1].toUpperCase();
	}
	return {
		asset: parsedAsset || configuredAsset || DEFAULT_FUNDING_ASSET[chainType] || "USDC",
		amount: String(configuredAmount || DEFAULT_FUNDING_AMOUNT),
	};
}

function insufficientFeeError(env, res, chainType) {
	if (!res || res.status !== 422) return null;
	const detail = res.data && typeof res.data === "object" ? res.data.message : null;
	if (typeof detail !== "string" || !/insufficient .*balance to cover (transaction )?fees/i.test(detail)) {
		return null;
	}
	const funding = fundingRequirement(env, chainType, detail);
	console.warn(`wallet_fee_required [${chainType}]: needs ${funding.amount} ${funding.asset}`);
	return new HttpError(
		502,
		"wallet_fee_required",
		"The wallet could not be activated because its network fee is not covered.",
		{ chainType, funding },
	);
}

function needsFundingWallet(chainType, wallet, locator, funding) {
	return { chainType, address: wallet.address, locator, status: "needs_funding", funding };
}

function registerSignerBody(chainType, deviceSigner) {
	// Mirrors the Crossmint SDK: EVM registers on the concrete chain and deploys
	// immediately; Solana sends only the signer.
	if (chainType === "solana") return { signer: deviceSigner };
	return { signer: deviceSigner, chain: "base", deployImmediately: true };
}

async function cmRegisterSigner(env, walletLocator, body) {
	const res = await cmRequest(env, "POST", `${WALLET_API_PATH}/${walletLocator}/signers`, body);
	if (res.ok && res.data && typeof res.data === "object" && !("error" in res.data)) {
		return res.data;
	}
	return { error: true, res };
}

// ---------- signer registration state (mirrors crossmint wallets-sdk) ----------

function chainKeyFor(chainType) {
	return chainType === "solana" ? null : "base";
}

function unwrapSigner(data) {
	if (!data || typeof data !== "object") return null;
	const inner = data.signer;
	if (inner && typeof inner === "object" && !Array.isArray(inner)) {
		return {
			...inner,
			chains: inner.chains ?? data.chains,
			transaction: inner.transaction ?? data.transaction,
		};
	}
	return data;
}

// Crossmint returns the per-chain state of a signer in `chains`. The documented
// shape is an object keyed by chain name, but older listings used an array of
// entries; accept both so a valid signer is never mistaken for an unknown one.
function chainEntry(signer, chainType, chainKey) {
	if (chainType === "solana") return signer.transaction && typeof signer.transaction === "object" ? signer.transaction : null;
	const chains = signer.chains;
	if (!chains || typeof chains !== "object") return null;
	if (Array.isArray(chains)) {
		const match = chains.find(
			(item) =>
				item &&
				typeof item === "object" &&
				[item.chain, item.chainType, item.chainKey, item.name].some((value) => value === chainKey),
		);
		if (match) return match;
		return chains.length === 1 && chains[0] && typeof chains[0] === "object" ? chains[0] : null;
	}
	const entry = chains[chainKey];
	return entry && typeof entry === "object" ? entry : null;
}

function hasChainState(signer) {
	const chains = signer.chains;
	if (!chains || typeof chains !== "object") return false;
	return Array.isArray(chains) ? chains.length > 0 : Object.keys(chains).length > 0;
}

function signerStatus(data, chainType, chainKey) {
	const s = unwrapSigner(data);
	if (!s) return null;
	const top = typeof s.status === "string" && s.status ? s.status : null;
	if (chainType === "solana") {
		if (s.transaction && typeof s.transaction === "object") {
			const st = s.transaction.status;
			if (st === "cancelled") return "failed";
			if (typeof st === "string" && st) return st;
		}
		return top ?? "success";
	}
	if (hasChainState(s)) {
		const entry = chainEntry(s, chainType, chainKey);
		if (!entry) return null;
		if (typeof entry.status === "string" && entry.status) return entry.status;
		return "success";
	}
	// No per-chain state: mirror the SDK, which treats an installed signer as
	// active unless the record itself reports another state.
	return top ?? "success";
}

function pendingOperation(data, chainType, chainKey) {
	const s = unwrapSigner(data);
	if (!s) return null;
	const c = chainEntry(s, chainType, chainKey);
	if (c && typeof c === "object" && c.id && (c.status === "pending" || c.status === "awaiting-approval")) {
		if (chainType === "solana") return { type: "transaction", id: String(c.id) };
		return { type: "onChain" in c ? "transaction" : "signature", id: String(c.id) };
	}
	return null;
}

function signerApprovalEntries(data, chainType, chainKey) {
	const s = unwrapSigner(data);
	if (!s) return [];
	const source = chainEntry(s, chainType, chainKey);
	const pending = source && source.approvals && Array.isArray(source.approvals.pending) ? source.approvals.pending : [];
	return pending;
}

function describeSignerShape(data, chainType, chainKey) {
	const s = unwrapSigner(data);
	if (!s) return "none";
	const chains = s.chains;
	let chainDesc = typeof chains;
	if (chains && typeof chains === "object") {
		chainDesc = Array.isArray(chains) ? `array(${chains.length})` : `keys(${Object.keys(chains).join(",")})`;
	}
	const entry = chainEntry(s, chainType, chainKey);
	const entryStatus = entry && typeof entry === "object" && typeof entry.status === "string" ? entry.status : "none";
	return `keys(${Object.keys(s).join(",")}) status=${typeof s.status === "string" ? s.status : "none"} chains=${chainDesc} entryStatus=${entryStatus}`;
}

function isApprovedSignerStatus(status) {
	return status === "success" || status === "active";
}

function isFailedSignerStatus(status) {
	return status === "failed" || status === "cancelled" || status === "rejected" || status === "expired";
}

// ---------- signer limit (eviction of stale delegated device signers) ----------

function isSignerLimitFailure(res) {
	if (!res || res.status !== 400) return false;
	const data = res.data && typeof res.data === "object" ? res.data : null;
	if (!data) return false;
	if (data.code === "SIGNER_LIMIT_EXCEEDED") return true;
	const detail = typeof data.message === "string" ? data.message : "";
	return /at most \d+ .*signers/i.test(detail);
}

function delegatedDeviceSigners(wallet, chainType, chainKey) {
	const list =
		wallet && wallet.config && Array.isArray(wallet.config.delegatedSigners) ? wallet.config.delegatedSigners : [];
	const out = [];
	for (const item of list) {
		if (!item || typeof item !== "object") continue;
		const inner = item.signer && typeof item.signer === "object" && !Array.isArray(item.signer) ? item.signer : item;
		if (inner.type !== "device") continue;
		const locator =
			typeof inner.locator === "string" && inner.locator
				? inner.locator
				: typeof item.locator === "string" && item.locator
					? item.locator
					: null;
		if (!locator) continue;
		out.push({ locator, status: signerStatus(item, chainType, chainKey) });
	}
	return out;
}

// Lower rank = removed first: failed registrations, then pending/stuck ones,
// then active signers (last resort; list order is treated as oldest-first).
function signerRemovalRank(status) {
	if (isFailedSignerStatus(status)) return 0;
	if (isApprovedSignerStatus(status)) return 2;
	return 1;
}

async function cmRemoveSigner(env, walletLocator, signerLocator, serverSigner, chainType) {
	const params = new URLSearchParams();
	const chainKey = chainKeyFor(chainType);
	if (chainKey) params.set("chain", chainKey);
	params.set("approver", serverSigner.locator);
	const path = `${WALLET_API_PATH}/${walletLocator}/signers/${encodeURIComponent(signerLocator)}?${params.toString()}`;
	const res = await cmRequest(env, "DELETE", path);
	if (res.ok) {
		const id = res.data && typeof res.data === "object" && typeof res.data.id === "string" ? res.data.id : null;
		return { ok: true, id };
	}
	if (res.status === 404) return { ok: true, id: null, gone: true };
	return { ok: false, res };
}

// Approves a removal transaction with the server signer and waits until it
// settles. Returns "success" | "failed" | "gone" | "timeout".
async function approveAndWaitTransaction(env, { chainType, walletLocator, txId, serverSigner }) {
	const txPath = `${WALLET_API_PATH}/${walletLocator}/transactions/${encodeURIComponent(txId)}`;
	const deadline = Date.now() + SIGNER_LIMIT_REMOVAL_TIMEOUT_MS;
	let submitted = false;
	for (;;) {
		const res = await cmRequest(env, "GET", txPath);
		if (res.status === 404) return "gone";
		if (!res.ok) {
			console.error(
				"crossmint getTransaction failed",
				`[${chainType}]`,
				res.status,
				res.data && typeof res.data === "object" && typeof res.data.message === "string"
					? res.data.message.slice(0, 300)
					: "",
			);
			return "failed";
		}
		const tx = res.data && typeof res.data === "object" ? res.data : {};
		const status = typeof tx.status === "string" ? tx.status : "";
		if (isApprovedSignerStatus(status) || status === "completed") return "success";
		if (isFailedSignerStatus(status)) return "failed";

		const pending = tx.approvals && Array.isArray(tx.approvals.pending) ? tx.approvals.pending : [];
		const mine = pending.filter(
			(entry) =>
				entry &&
				entry.signer &&
				sameSigner(entry.signer.locator, serverSigner.locator, chainType) &&
				typeof entry.message === "string" &&
				entry.message,
		);
		if (!submitted && mine.length > 0) {
			const approvals = mine.map((entry) => ({
				signature: signApprovalMessage(chainType, serverSigner.keyBytes, entry.message),
				signer: entry.signer.locator,
			}));
			const ar = await cmRequest(env, "POST", `${txPath}/approvals`, { approvals });
			const alreadyApproved =
				ar.status === 422 &&
				ar.data &&
				typeof ar.data === "object" &&
				ar.data.message === CROSSMINT_ALREADY_APPROVED;
			if (!ar.ok && !alreadyApproved) {
				console.error(
					"crossmint approve removal failed",
					`[${chainType}]`,
					ar.status,
					ar.data && typeof ar.data === "object" && typeof ar.data.message === "string"
						? ar.data.message.slice(0, 300)
						: "",
				);
				return "failed";
			}
			submitted = true;
		}
		if (Date.now() >= deadline) return "timeout";
		await delay(SIGNER_LIMIT_REMOVAL_POLL_INTERVAL_MS);
	}
}

// Removes delegated device signers (other than the one being registered) until
// at least one signer is freed. Returns the number of removed signers.
async function evictDelegatedSigners(env, { chainType, chainKey, walletLocator, deviceLocator, serverSigner }) {
	const tried = new Set([normalizeSignerLocator(deviceLocator, chainType)]);
	let removed = 0;
	for (let attempt = 0; attempt < SIGNER_LIMIT_MAX_REMOVALS; attempt++) {
		let wallet;
		try {
			wallet = await cmGetWallet(env, walletLocator, chainType);
		} catch (error) {
			console.warn(
				`signer limit [${chainType}]: could not read wallet for cleanup: ${error instanceof Error ? error.message : "error"}`,
			);
			return removed;
		}
		if (!wallet) return removed;
		const candidate = delegatedDeviceSigners(wallet, chainType, chainKey)
			.map((signer, index) => ({ ...signer, index }))
			.filter((signer) => !tried.has(normalizeSignerLocator(signer.locator, chainType)))
			.sort((a, b) => signerRemovalRank(a.status) - signerRemovalRank(b.status) || a.index - b.index)[0];
		if (!candidate) return removed;
		tried.add(normalizeSignerLocator(candidate.locator, chainType));

		let removal;
		try {
			removal = await cmRemoveSigner(env, walletLocator, candidate.locator, serverSigner, chainType);
		} catch (error) {
			console.warn(
				`signer limit [${chainType}]: remove signer request failed: ${error instanceof Error ? error.message : "error"}`,
			);
			return removed;
		}
		if (!removal.ok) {
			const detail =
				removal.res.data && typeof removal.res.data === "object"
					? removal.res.data.message || removal.res.data.error
					: null;
			console.error(
				"crossmint removeSigner failed",
				`[${chainType}]`,
				removal.res.status,
				typeof detail === "string" ? detail.slice(0, 300) : "",
			);
			continue;
		}
		console.warn(`signer limit [${chainType}]: removing stale device signer (status=${candidate.status ?? "unknown"})`);
		if (!removal.id) {
			const still = await cmGetSigner(env, walletLocator, candidate.locator, chainType).catch(() => null);
			if (!still || removal.gone) return removed + 1;
			continue;
		}
		const outcome = await approveAndWaitTransaction(env, {
			chainType,
			walletLocator,
			txId: removal.id,
			serverSigner,
		});
		if (outcome === "success" || outcome === "gone") return removed + 1;
		console.warn(`signer limit [${chainType}]: signer removal ${outcome}`);
		if (outcome === "timeout") return removed;
	}
	return removed;
}

// ---------- wallet setup flows ----------

async function ensureChainWallet(env, { tgUserId, chainType, devicePublicKey, name }) {
	const chainKey = chainKeyFor(chainType);
	const serverSigner = deriveServerSigner(env, chainType);
	const walletLocator = `userId:tg_${tgUserId}:${chainType}:smart`;
	const deviceLocator = deviceSignerLocator(devicePublicKey);
	const deviceSigner = { type: "device", publicKey: devicePublicKey, name };

	let wallet = await cmGetWallet(env, walletLocator, chainType);
	let created = false;
	if (!wallet) {
		created = true;
		await cmCreateWallet(
			env,
			{
				type: "smart",
				chainType,
				config: {
					adminSigner: { type: "server", address: serverSigner.address },
					delegatedSigners: [{ signer: deviceSigner }],
				},
				owner: `userId:tg_${tgUserId}`,
			},
			chainType,
		);
		wallet = await cmGetWallet(env, walletLocator, chainType);
		if (!wallet) {
			throw new HttpError(502, "wallet_setup_failed", "Could not create the wallet. Please try again.", {
				retryable: true,
			});
		}
	}

	let signerData = await cmGetSigner(env, walletLocator, deviceLocator, chainType);
	// A signer embedded at wallet creation is just as fresh as one registered
	// afterwards: if it still needs approval, wait for it instead of bailing out.
	let fresh = created;
	if (!signerData) {
		let reg = await cmRegisterSigner(env, walletLocator, registerSignerBody(chainType, deviceSigner));
		if (reg.error && isSignerLimitFailure(reg.res)) {
			// The wallet is at Crossmint's signer cap (admin + delegated). Remove the
			// stalest delegated device signer and retry registration once.
			const evicted = await evictDelegatedSigners(env, {
				chainType,
				chainKey,
				walletLocator,
				deviceLocator,
				serverSigner,
			});
			if (evicted > 0) {
				signerData = await cmGetSigner(env, walletLocator, deviceLocator, chainType);
				if (signerData) fresh = true;
				else reg = await cmRegisterSigner(env, walletLocator, registerSignerBody(chainType, deviceSigner));
			}
		}
		if (!signerData) {
			if (!reg.error) {
				signerData = reg.data;
				fresh = true;
			} else {
				// Possibly registered concurrently — re-read before giving up.
				signerData = await cmGetSigner(env, walletLocator, deviceLocator, chainType);
				if (!signerData) {
					const fee = insufficientFeeError(env, reg.res, chainType);
					if (fee) return needsFundingWallet(chainType, wallet, walletLocator, fee.extra.funding);
					if (isSignerLimitFailure(reg.res)) {
						console.error(`signer limit [${chainType}]: wallet still at signer cap after cleanup`);
						throw new HttpError(
							502,
							"wallet_signer_limit",
							"This wallet has reached its device key limit. Please contact support.",
							{ retryable: false },
						);
					}
					throw crossmintFailure("registerSigner", reg.res, chainType);
				}
			}
		}
	}

	try {
		await settleSignerRegistration(env, {
			chainType,
			chainKey,
			walletLocator,
			deviceLocator,
			serverSigner,
			signerData,
			fresh,
		});
	} catch (error) {
		if (error instanceof HttpError && error.code === "wallet_fee_required") {
			return needsFundingWallet(chainType, wallet, walletLocator, error.extra.funding);
		}
		throw error;
	}

	return { chainType, address: wallet.address, locator: walletLocator, status: "active" };
}

function signerNotReadyError(chainType, chainKey, status, signerData) {
	console.warn(
		`signer not ready [${chainType}] status=${status == null ? "unknown" : status} ${describeSignerShape(signerData, chainType, chainKey)}: device key is not active on this wallet`,
	);
	return new HttpError(
		409,
		"signer_not_ready",
		"This device key is not active on the wallet.",
		{ retryable: false },
	);
}

async function settleSignerRegistration(
	env,
	{ chainType, chainKey, walletLocator, deviceLocator, serverSigner, signerData, fresh = true },
) {
	const deadline = Date.now() + (fresh ? SIGNER_POLL_TIMEOUT_MS : SIGNER_EXISTING_POLL_TIMEOUT_MS);
	let current = signerData;
	const opAttempts = new Map();
	let stuckSince = 0;

	for (;;) {
		const status = signerStatus(current, chainType, chainKey);
		if (isApprovedSignerStatus(status)) return;
		if (isFailedSignerStatus(status)) {
			console.warn(`signer not ready [${chainType}] status=${status} fresh=${fresh}: failed`);
			throw new HttpError(502, "wallet_setup_failed", "Could not enable the wallet on this chain.");
		}

		const op = pendingOperation(current, chainType, chainKey);
		if (op) {
			stuckSince = 0;
			const opKey = `${op.type}:${op.id}`;
			const attempts = opAttempts.get(opKey) || 0;
			if (attempts < SIGNER_OP_MAX_ATTEMPTS) {
				opAttempts.set(opKey, attempts + 1);
				const opPath = op.type === "transaction" ? "transactions" : "signatures";
				const opRes = await cmRequest(
					env,
					"GET",
					`${WALLET_API_PATH}/${walletLocator}/${opPath}/${encodeURIComponent(op.id)}`,
				);
				const opPending =
					opRes.ok && opRes.data && opRes.data.approvals && Array.isArray(opRes.data.approvals.pending)
						? opRes.data.approvals.pending
						: signerApprovalEntries(current, chainType, chainKey);

				const mine = opPending.filter(
					(entry) =>
						entry &&
						entry.signer &&
						sameSigner(entry.signer.locator, serverSigner.locator, chainType) &&
						typeof entry.message === "string" &&
						entry.message,
				);
				if (mine.length > 0) {
					const approvals = mine.map((entry) => ({
						signature: signApprovalMessage(chainType, serverSigner.keyBytes, entry.message),
						signer: entry.signer.locator,
					}));
					const res = await cmRequest(
						env,
						"POST",
						`${WALLET_API_PATH}/${walletLocator}/${opPath}/${encodeURIComponent(op.id)}/approvals`,
						{ approvals },
					);
					const alreadyApproved =
						res.status === 422 &&
						res.data &&
						typeof res.data === "object" &&
						res.data.message === CROSSMINT_ALREADY_APPROVED;
					if (!res.ok && !alreadyApproved) {
						throw insufficientFeeError(env, res, chainType) || crossmintFailure("approve", res, chainType);
					}
				}
			}
		}

		const now = Date.now();
		// An existing signer with no pending operation we can approve is stuck
		// (e.g. an abandoned registration from an older login). Polling won't
		// change it, so give it one short grace period and let the client move on
		// to another device key instead of hanging for the full timeout.
		if (!fresh && !op) {
			if (!stuckSince) stuckSince = now || 1;
			if (now - stuckSince >= SIGNER_STUCK_GRACE_MS) {
				throw signerNotReadyError(chainType, chainKey, status, current);
			}
		}
		if (now >= deadline) {
			if (!fresh) throw signerNotReadyError(chainType, chainKey, status, current);
			console.warn(
				`signer not ready [${chainType}] status=${status == null ? "unknown" : status} fresh=true op=${op ? op.type : "none"} ${describeSignerShape(current, chainType, chainKey)}: timed out`,
			);
			throw new HttpError(
				504,
				"wallet_setup_timeout",
				"Setting up the wallet is taking longer than expected. Please try again.",
				{ retryable: true },
			);
		}
		await delay(!fresh && !op ? SIGNER_STUCK_POLL_INTERVAL_MS : SIGNER_POLL_INTERVAL_MS);
		const next = await cmGetSigner(env, walletLocator, deviceLocator, chainType);
		if (next) current = next;
	}
}

// ---------- handlers ----------

function issueTelegramSession(env, verified, now) {
	const ttl = Number(env.ACCESS_TTL_SECONDS) || 3600;
	return signJwt(env, { sub: verified.sub, nowSec: Math.floor(now / 1000), ttlSec: ttl }).then(
		({ jwt, expiresAt }) => ({
			jwt,
			expiresAt,
			user: {
				id: verified.user.id,
				username: verified.user.username,
				firstName: verified.user.firstName,
			},
		}),
	);
}

async function handleTelegram(env, request, now) {
	const body = await readJson(request);
	if (!body || typeof body !== "object") return fail(400, "bad_request", "Invalid JSON body.");
	const verified = await verifyInitData(env, body.initData, now);
	return json(await issueTelegramSession(env, verified, now));
}

async function handleEnsureWallets(env, request, now) {
	const body = await readJson(request);
	if (!body || typeof body !== "object") return fail(400, "bad_request", "Invalid JSON body.");
	const verified = await verifyInitData(env, body.initData, now);

	const devicePublicKey = normalizeDevicePublicKey(body.deviceSigner && body.deviceSigner.publicKey);
	if (!devicePublicKey) {
		throw new HttpError(400, "invalid_device_signer", "A valid device signer public key is required.");
	}
	const rawName = body.deviceSigner && typeof body.deviceSigner.name === "string" ? body.deviceSigner.name.trim() : "";
	const name = rawName ? rawName.slice(0, 64) : "Device";

	const [evm, solana] = await Promise.all(
		["evm", "solana"].map((chainType) =>
			ensureChainWallet(env, {
				tgUserId: verified.user.id,
				chainType,
				devicePublicKey,
				name,
			}).catch((error) => {
				if (error instanceof HttpError) {
					error.extra = { ...error.extra, chainType };
				}
				throw error;
			}),
		),
	);

	return json({ wallets: { evm, solana } });
}

// ---------- CORS ----------

function corsHeaders(env, request) {
	const origin = request.headers.get("Origin");
	const allowed = (env.ALLOWED_ORIGINS || "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
	if (origin && allowed.includes(origin)) {
		return {
			"access-control-allow-origin": origin,
			"access-control-allow-methods": "GET, POST, OPTIONS",
			"access-control-allow-headers": "content-type",
			"access-control-max-age": "86400",
			vary: "Origin",
		};
	}
	return { vary: "Origin" };
}

// ---------- entry ----------

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const path = url.pathname.replace(/\/+$/, "") || "/";
		const cors = corsHeaders(env, request);

		if (request.method === "OPTIONS") {
			return new Response(null, { status: 204, headers: cors });
		}

		const withCors = (res) => {
			for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
			return res;
		};

		try {
			if (
				request.method === "GET" &&
				(path === "/.well-known/jwks.json" || path === "/auth/v1/jwks.json")
			) {
				const jwk = await publicJwk(env);
				return withCors(
					json({ keys: [jwk] }, 200, { "cache-control": "public, max-age=600" }),
				);
			}

			if (path === "/health" && request.method === "GET") {
				return withCors(json({ ok: true }));
			}

			if (path === "/auth/v1/telegram" && request.method === "POST") {
				return withCors(await handleTelegram(env, request, Date.now()));
			}
			if (path === "/auth/v1/wallets/ensure" && request.method === "POST") {
				return withCors(await handleEnsureWallets(env, request, Date.now()));
			}

			return withCors(fail(404, "not_found", "Not found."));
		} catch (error) {
			if (error instanceof HttpError) {
				return withCors(fail(error.status, error.code, error.message, error.extra));
			}
			console.error("auth worker error", error);
			return withCors(fail(500, "server_error", "Unexpected server error."));
		}
	},
};
