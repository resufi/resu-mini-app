// Local tests for the auth worker (Telegram initData + Crossmint wallet setup).
//   node test.mjs
//
// Crossmint Wallets API calls are intercepted with a stateful in-process mock.

import { generateKeyPairSync, createPublicKey, verify, createHmac, hkdfSync } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { verifyMessage } from "viem";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import worker from "./src/index.js";

// Speed up polling sleeps inside the worker (2 s poll interval → 10 ms).
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms = 0, ...args) => realSetTimeout(fn, ms > 50 ? 10 : ms, ...args);

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
	publicKeyEncoding: { type: "spki", format: "der" },
	privateKeyEncoding: { type: "pkcs8", format: "der" },
});

const PROJECT_ID = "a68e5d90-65b4-494b-9b09-4d5bb3b8122d";
const BOT_TOKEN = "123456:TEST_bot_token_for_unit_tests";
const SIGNER_SECRET = "11".repeat(32);

const env = {
	CROSSMINT_PROJECT_ID: PROJECT_ID,
	CROSSMINT_ENVIRONMENT: "production",
	JWT_KID: "resu-auth-1",
	JWT_PRIVATE_KEY: privateKey.toString("base64"),
	JWT_PUBLIC_KEY: publicKey.toString("base64"),
	TELEGRAM_BOT_TOKEN: BOT_TOKEN,
	CROSSMINT_SERVER_API_KEY: "sk_test_server_key",
	CROSSMINT_SERVER_SIGNER_SECRET: SIGNER_SECRET,
	ALLOWED_ORIGINS: "https://tg.resu.finance,http://localhost:5173",
	ACCESS_TTL_SECONDS: "3600",
	INITDATA_MAX_AGE_SECONDS: "86400",
};

// ---------- expected server signer (independent derivation) ----------

function expectedServerSigner(chainType) {
	const curve = chainType === "solana" ? "ed25519" : "secp256k1";
	const key = Buffer.from(hkdfSync("sha256", Buffer.from(SIGNER_SECRET, "hex"), "crossmint", `${PROJECT_ID}:production:${chainType}-${curve}`, 32));
	if (chainType === "solana") {
		const pub = Buffer.from(ed25519.getPublicKey(new Uint8Array(key)));
		return { key, address: bs58.encode(pub) };
	}
	return { key, address: privateKeyToAccount("0x" + key.toString("hex")).address };
}

const EVM_SERVER = expectedServerSigner("evm");
const SOL_SERVER = expectedServerSigner("solana");
const EVM_SERVER_LOCATOR = `server:${EVM_SERVER.address}`;
const SOL_SERVER_LOCATOR = `server:${SOL_SERVER.address}`;

function deviceLocator(pub) {
	const bytes = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x.slice(2), "hex"), Buffer.from(pub.y.slice(2), "hex")]);
	return "device:" + bytes.toString("base64");
}

// ---------- initData helper ----------

function signInitData(botToken, fields) {
	const params = new URLSearchParams();
	for (const [k, v] of Object.entries(fields)) params.set(k, v);
	const pairs = [...params.entries()]
		.filter(([k]) => k !== "hash")
		.map(([k, v]) => `${k}=${v}`)
		.sort();
	const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
	const hash = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
	params.set("hash", hash);
	return params.toString();
}

function validInitData(user = { id: 424242, first_name: "Иван", last_name: "Тест", username: "ivan_test" }, authDate = Math.floor(Date.now() / 1000)) {
	return signInitData(BOT_TOKEN, {
		query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
		user: JSON.stringify(user),
		auth_date: String(authDate),
	});
}

// ---------- Crossmint mock ----------

const cm = {
	wallets: new Map(),
	signers: new Map(),
	ops: new Map(),
	requests: [],
	seq: 0,
	// knobs
	failApprovalsWith422: false,
	failApprovalsStatus: null,
	registerReturnsPending: true,
	createWalletSignerPending: false,
	// signer cap (combined admin + delegated); null = unlimited
	signerLimit: null,
	// status the removal transaction settles to after approval
	removeTxStatus: "success",
	// approval signature checks
	signatureChecks: [],
};

function resetCm() {
	cm.wallets.clear();
	cm.signers.clear();
	cm.ops.clear();
	cm.requests.length = 0;
	cm.seq = 0;
	cm.failApprovalsWith422 = false;
	cm.failApprovalsStatus = null;
	cm.registerReturnsPending = true;
	cm.createWalletSignerPending = false;
	cm.signerLimit = null;
	cm.removeTxStatus = "success";
	cm.signatureChecks.length = 0;
}

async function verifyApproval(chainType, message, signature) {
	let sigOk = false;
	if (chainType === "evm") {
		const raw = Buffer.from(message.slice(2), "hex");
		sigOk = await verifyMessage({ address: EVM_SERVER.address, message: { raw }, signature });
	} else {
		try {
			sigOk = ed25519.verify(bs58.decode(signature), bs58.decode(message), ed25519.getPublicKey(new Uint8Array(SOL_SERVER.key)));
		} catch {
			sigOk = false;
		}
	}
	cm.signatureChecks.push({ chainType, sigOk });
	return sigOk;
}

function registerState(chainType, walletLocator, device) {
	const loc = deviceLocator(device.publicKey);
	const id = `op_${++cm.seq}`;
	if (chainType === "evm") {
		const op = {
			id,
			status: "awaiting-approval",
			onChain: {},
			approvals: {
				pending: [{ signer: { locator: EVM_SERVER_LOCATOR }, message: "0xdeadbeef" }],
			},
		};
		const state = { type: "device", locator: loc, chains: { base: op } };
		cm.ops.set(`${walletLocator}|${id}`, op);
		return state;
	}
	const op = {
		id,
		status: "awaiting-approval",
		approvals: {
			pending: [{ signer: { locator: SOL_SERVER_LOCATOR }, message: bs58.encode(Buffer.from("solana-message")) }],
		},
	};
	const state = { type: "device", locator: loc, transaction: op };
	cm.ops.set(`${walletLocator}|${id}`, op);
	return state;
}

function finalizeOp(chainType, op) {
	if (op.remove) {
		op.status = op.remove.settleStatus;
		op.approvals = { pending: [] };
		if (op.remove.settleStatus !== "failed") {
			const wallet = cm.wallets.get(op.remove.walletLocator);
			if (wallet && wallet.config && Array.isArray(wallet.config.delegatedSigners)) {
				wallet.config.delegatedSigners = wallet.config.delegatedSigners.filter(
					(s) => (s.signer || s).locator !== op.remove.locator,
				);
			}
			cm.signers.delete(`${op.remove.walletLocator}|${op.remove.locator}`);
		}
		return;
	}
	op.status = "success";
	op.approvals = { pending: [] };
}

function fakeDeviceLocator(i) {
	return "device:" + Buffer.concat([Buffer.from([4]), Buffer.alloc(64, i + 1)]).toString("base64");
}

function jsonRes(data, status = 200) {
	return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

globalThis.fetch = async (url, init = {}) => {
	const u = String(url);
	const prefix = "https://www.crossmint.com/api/2025-06-09/wallets";
	if (!u.startsWith(prefix)) throw new Error("unexpected fetch " + u);

	const method = init.method || "GET";
	const body = init.body ? JSON.parse(init.body) : undefined;
	const rawPath = u.slice(prefix.length);
	const qIndex = rawPath.indexOf("?");
	const path = qIndex >= 0 ? rawPath.slice(0, qIndex) : rawPath;
	const query = Object.fromEntries(new URLSearchParams(qIndex >= 0 ? rawPath.slice(qIndex + 1) : ""));
	cm.requests.push({ method, path, query, body, headers: init.headers });

	const parts = path.split("/").filter(Boolean).map(decodeURIComponent);

	// POST / → create wallet
	if (method === "POST" && parts.length === 0) {
		const w = body;
		const locator = `${w.owner}:${w.chainType}:smart`;
		if (cm.wallets.has(locator)) return jsonRes({ error: "wallet already exists" }, 409);
		const address = w.chainType === "evm" ? "0x" + "ab".repeat(20) : "So11111111111111111111111111111111111111112";
		const wallet = { address, chainType: w.chainType, type: w.type, owner: w.owner, config: w.config };
		cm.wallets.set(locator, wallet);
		if (cm.createWalletSignerPending) {
			const dev = w.config && w.config.delegatedSigners && w.config.delegatedSigners[0] && w.config.delegatedSigners[0].signer;
			if (dev) {
				cm.signers.set(`${locator}|${deviceLocator(dev.publicKey)}`, registerState(w.chainType, locator, dev));
			}
		}
		return jsonRes(wallet, 201);
	}

	const walletLocator = parts[0];
	const wallet = cm.wallets.get(walletLocator);
	if (!wallet) return jsonRes({ error: "not found", message: "Wallet not found" }, 404);

	// GET /{locator}
	if (method === "GET" && parts.length === 1) return jsonRes(wallet);

	// /{locator}/signers
	if (parts[1] === "signers" && parts.length === 2 && method === "POST") {
		const delegated = wallet.config && Array.isArray(wallet.config.delegatedSigners) ? wallet.config.delegatedSigners : [];
		if (cm.signerLimit != null && 1 + delegated.length >= cm.signerLimit) {
			return jsonRes(
				{
					error: "bad_request",
					code: "SIGNER_LIMIT_EXCEEDED",
					message: `A wallet supports at most ${cm.signerLimit} combined admin and delegated signers, got ${2 + delegated.length}. Contact sales if you need more.`,
				},
				400,
			);
		}
		const loc = deviceLocator(body.signer.publicKey);
		const key = `${walletLocator}|${loc}`;
		const existing = cm.signers.get(key);
		if (existing) return jsonRes({ error: "already exists" }, 409);
		const state = registerState(wallet.chainType, walletLocator, body.signer);
		cm.signers.set(key, state);
		if (wallet.config && Array.isArray(wallet.config.delegatedSigners)) {
			wallet.config.delegatedSigners.push({ type: "device", locator: loc, publicKey: body.signer.publicKey });
		}
		return jsonRes(state, 201);
	}
	if (parts[1] === "signers" && parts.length === 3 && method === "GET") {
		const state = cm.signers.get(`${walletLocator}|${parts[2]}`);
		if (!state) return jsonRes({ error: "not found" }, 404);
		return jsonRes(state);
	}
	if (parts[1] === "signers" && parts.length === 3 && method === "DELETE") {
		const loc = parts[2];
		const delegated = wallet.config && Array.isArray(wallet.config.delegatedSigners) ? wallet.config.delegatedSigners : [];
		const present = delegated.some((s) => (s.signer || s).locator === loc);
		if (!present) return jsonRes({ error: "not found", message: "Signer not found" }, 404);
		const approver = query.approver;
		if (!approver) return jsonRes({ error: "bad request", message: "approver required" }, 400);
		if (wallet.chainType === "evm" && query.chain !== "base") {
			return jsonRes({ error: "bad request", message: "chain required" }, 400);
		}
		const id = `tx_${++cm.seq}`;
		const op = {
			id,
			status: "pending",
			approvals: {
				pending: [
					{
						signer: { locator: approver },
						message: wallet.chainType === "evm" ? "0xbeef" : bs58.encode(Buffer.from("remove-signer")),
					},
				],
			},
			remove: { walletLocator, locator: loc, settleStatus: cm.removeTxStatus },
		};
		cm.ops.set(`${walletLocator}|${id}`, op);
		return jsonRes({ id }, 201);
	}

	// /{locator}/{transactions|signatures}/{id}
	if ((parts[1] === "transactions" || parts[1] === "signatures") && parts.length === 3 && method === "GET") {
		const op = cm.ops.get(`${walletLocator}|${parts[2]}`);
		if (!op) return jsonRes({ error: "not found" }, 404);
		return jsonRes(op);
	}
	if ((parts[1] === "transactions" || parts[1] === "signatures") && parts.length === 4 && parts[3] === "approvals" && method === "POST") {
		const op = cm.ops.get(`${walletLocator}|${parts[2]}`);
		if (!op) return jsonRes({ error: "not found" }, 404);
		if (cm.failApprovalsStatus) {
			return jsonRes({ error: "boom", message: "Provider down" }, cm.failApprovalsStatus);
		}
		const approvals = body && body.approvals;
		if (!Array.isArray(approvals) || approvals.length === 0) return jsonRes({ error: "bad request" }, 400);
		for (const a of approvals) {
			const pending = op.approvals.pending.find((e) => e.signer.locator === a.signer);
			if (!pending) return jsonRes({ error: "unknown signer" }, 400);
			if (!(await verifyApproval(wallet.chainType, pending.message, a.signature))) {
				return jsonRes({ error: "invalid signature" }, 400);
			}
		}
		finalizeOp(wallet.chainType, op);
		if (cm.failApprovalsWith422) {
			return jsonRes({ error: "unprocessable", message: "Already has the required number of approvals" }, 422);
		}
		return jsonRes({ ok: true });
	}

	return jsonRes({ error: "unexpected " + method + " " + path }, 500);
};

// ---------- harness ----------

const ORIGIN = "https://tg.resu.finance";

async function call(method, path, body, headers = {}) {
	const req = new Request("https://auth.resu.finance" + path, {
		method,
		headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const res = await worker.fetch(req, env);
	const text = await res.text();
	let data = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = text;
	}
	return { status: res.status, data, headers: res.headers };
}

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
	if (cond) {
		passed++;
		console.log("  ok  " + name);
	} else {
		failed++;
		console.log("FAIL  " + name, extra ?? "");
	}
}

function decodeJwt(jwt) {
	const [h, p, s] = jwt.split(".");
	return {
		header: JSON.parse(Buffer.from(h, "base64url").toString()),
		payload: JSON.parse(Buffer.from(p, "base64url").toString()),
		signingInput: h + "." + p,
		signature: Buffer.from(s, "base64url"),
	};
}

// --- JWKS + CORS + health ---
{
	const r = await call("GET", "/.well-known/jwks.json");
	check("jwks 200", r.status === 200);
	check("jwks has one RSA key", r.data.keys.length === 1 && r.data.keys[0].kty === "RSA" && r.data.keys[0].alg === "RS256" && r.data.keys[0].kid === "resu-auth-1");
	check("jwks has no private part", !("d" in r.data.keys[0]));
	check("jwks CORS allowed", r.headers.get("access-control-allow-origin") === ORIGIN);
	const alias = await call("GET", "/auth/v1/jwks.json");
	check("jwks alias 200", alias.status === 200 && alias.data.keys.length === 1);
	const bad = await call("GET", "/.well-known/jwks.json", undefined, { origin: "https://evil.example" });
	check("jwks CORS rejects unknown origin", bad.headers.get("access-control-allow-origin") === null);
	const opt = await call("OPTIONS", "/auth/v1/telegram");
	check("preflight 204 with CORS", opt.status === 204 && opt.headers.get("access-control-allow-origin") === ORIGIN);
	const h = await call("GET", "/health");
	check("health 200", h.status === 200 && h.data.ok === true);
	const nf = await call("GET", "/nope");
	check("unknown route 404", nf.status === 404 && nf.data.error === "not_found");
}

// --- telegram login ---
{
	const badBody = await call("POST", "/auth/v1/telegram", {});
	check("missing initData → 401 invalid_init_data", badBody.status === 401 && badBody.data.error === "invalid_init_data", badBody);

	const badJson = await call("POST", "/auth/v1/telegram");
	check("no body → 400", badJson.status === 400 && badJson.data.error === "bad_request", badJson);

	const initData = validInitData();
	const r = await call("POST", "/auth/v1/telegram", { initData });
	check("telegram login 200", r.status === 200 && typeof r.data.jwt === "string", r);
	check("returns user info", r.data.user && r.data.user.id === "424242" && r.data.user.username === "ivan_test" && r.data.user.firstName === "Иван", r.data.user);
	const jwt = decodeJwt(r.data.jwt);
	check("jwt alg/kid", jwt.header.alg === "RS256" && jwt.header.kid === "resu-auth-1");
	check("jwt iss = project id", jwt.payload.iss === PROJECT_ID);
	check("jwt aud = crossmint.com", jwt.payload.aud === "crossmint.com");
	check("jwt sub = tg_<id>", jwt.payload.sub === "tg_424242");
	check("jwt exp ~ 1h", jwt.payload.exp - jwt.payload.iat === 3600);
	check("expiresAt matches exp", r.data.expiresAt === jwt.payload.exp * 1000);
	check("jwt signature verifies", verify("RSA-SHA256", Buffer.from(jwt.signingInput), createPublicKey({ key: publicKey, format: "der", type: "spki" }), jwt.signature));

	// tampered user → bad hash
	const tampered = initData.replace("424242", "999999");
	const tp = await call("POST", "/auth/v1/telegram", { initData: tampered });
	check("tampered initData rejected", tp.status === 401 && tp.data.error === "invalid_init_data", tp);

	// wrong bot token
	const wrongBot = signInitData("123456:OTHER_TOKEN", { user: JSON.stringify({ id: 1 }), auth_date: String(Math.floor(Date.now() / 1000)) });
	const wb = await call("POST", "/auth/v1/telegram", { initData: wrongBot });
	check("wrong bot token rejected", wb.status === 401 && wb.data.error === "invalid_init_data");

	// expired
	const old = validInitData({ id: 424242, first_name: "Иван" }, Math.floor(Date.now() / 1000) - 86400 - 10);
	const ex = await call("POST", "/auth/v1/telegram", { initData: old });
	check("expired initData → 401 init_data_expired", ex.status === 401 && ex.data.error === "init_data_expired", ex);

	// future
	const future = validInitData({ id: 424242, first_name: "Иван" }, Math.floor(Date.now() / 1000) + 3600);
	const fu = await call("POST", "/auth/v1/telegram", { initData: future });
	check("future auth_date rejected", fu.status === 401 && fu.data.error === "invalid_init_data");

	// missing user / bad user id
	const noUser = signInitData(BOT_TOKEN, { auth_date: String(Math.floor(Date.now() / 1000)) });
	const nu = await call("POST", "/auth/v1/telegram", { initData: noUser });
	check("missing user rejected", nu.status === 401 && nu.data.error === "invalid_init_data");
	const badId = signInitData(BOT_TOKEN, { user: JSON.stringify({ id: "abc" }), auth_date: String(Math.floor(Date.now() / 1000)) });
	const bi = await call("POST", "/auth/v1/telegram", { initData: badId });
	check("non-numeric user id rejected", bi.status === 401 && bi.data.error === "invalid_init_data");
}

// --- ensure wallets: full flow (create, register, approve, poll) ---
const device = {
	publicKey: {
		x: "0x" + "11".repeat(32),
		y: "0x" + "22".repeat(32),
	},
	name: "iPhone",
};
const DEVICE_LOCATOR = deviceLocator(device.publicKey);
const USER_LOCATOR_EVM = "userId:tg_424242:evm:smart";
const USER_LOCATOR_SOL = "userId:tg_424242:solana:smart";

{
	resetCm();
	const initData = validInitData();
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData, deviceSigner: device });
	check("ensure 200", r.status === 200 && r.data.wallets && r.data.wallets.evm && r.data.wallets.solana, r);
	check("evm wallet address", r.data.wallets.evm.address === "0x" + "ab".repeat(20));
	check("evm locator", r.data.wallets.evm.locator === USER_LOCATOR_EVM);
	check("evm active", r.data.wallets.evm.status === "active" && !r.data.wallets.evm.funding, r.data.wallets.evm);
	check("solana wallet address", r.data.wallets.solana.address === "So11111111111111111111111111111111111111112");
	check("solana locator", r.data.wallets.solana.locator === USER_LOCATOR_SOL);
	check("solana active", r.data.wallets.solana.status === "active" && !r.data.wallets.solana.funding, r.data.wallets.solana);

	const creates = cm.requests.filter((q) => q.method === "POST" && q.path === "");
	check("two wallets created", creates.length === 2);
	const evmCreate = creates.find((q) => q.body.chainType === "evm");
	const solCreate = creates.find((q) => q.body.chainType === "solana");
	check("evm create payload", evmCreate && evmCreate.body.type === "smart" && evmCreate.body.owner === "userId:tg_424242", evmCreate?.body);
	check("evm adminSigner = server signer", evmCreate && evmCreate.body.config.adminSigner.type === "server" && evmCreate.body.config.adminSigner.address === EVM_SERVER.address, evmCreate?.body.config);
	check("solana adminSigner = server signer", solCreate && solCreate.body.config.adminSigner.type === "server" && solCreate.body.config.adminSigner.address === SOL_SERVER.address, solCreate?.body.config);
	check("delegated signer matches device", evmCreate && evmCreate.body.config.delegatedSigners[0].signer.type === "device" && evmCreate.body.config.delegatedSigners[0].signer.publicKey.x === device.publicKey.x && evmCreate.body.config.delegatedSigners[0].signer.name === "iPhone");
	check("server key sent in header", creates.every((q) => q.headers["X-API-KEY"] === "sk_test_server_key"));

	const regs = cm.requests.filter((q) => q.method === "POST" && q.path.endsWith("/signers"));
	check("two signers registered", regs.length === 2);
	const evmReg = regs.find((q) => q.path.startsWith("/" + USER_LOCATOR_EVM));
	const solReg = regs.find((q) => q.path.startsWith("/" + USER_LOCATOR_SOL));
	check("evm register body has chain + deployImmediately", evmReg && evmReg.body.chain === "base" && evmReg.body.deployImmediately === true && evmReg.body.signer.type === "device", evmReg?.body);
	check("solana register body only signer", solReg && Object.keys(solReg.body).length === 1 && solReg.body.signer.type === "device", solReg?.body);

	const approvals = cm.requests.filter((q) => q.method === "POST" && q.path.endsWith("/approvals"));
	check("two approval submissions", approvals.length === 2, approvals);
	check("evm signature verified (EIP-191, server signer)", cm.signatureChecks.some((c) => c.chainType === "evm" && c.sigOk));
	check("solana signature verified (ed25519, server signer)", cm.signatureChecks.some((c) => c.chainType === "solana" && c.sigOk));
	const evmApproval = approvals.find((q) => q.path.includes(USER_LOCATOR_EVM));
	check("approval signer locator is the pending entry's", evmApproval && evmApproval.body.approvals[0].signer === EVM_SERVER_LOCATOR);

	// wallet stored with adminSigner server address
	check("evm wallet persisted with server admin", cm.wallets.get(USER_LOCATOR_EVM).config.adminSigner.address === EVM_SERVER.address);
}

// --- ensure wallets: existing wallet + already-active signer is a no-op ---
{
	// state from previous flow: wallets exist, signer status success
	const before = cm.requests.length;
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("ensure 200 on repeat", r.status === 200 && r.data.wallets.evm.address === "0x" + "ab".repeat(20), r);
	const after = cm.requests.slice(before);
	check("repeat: no create, no register, no approvals", after.every((q) => q.method === "GET"));
	check("repeat: reads wallet + signer per chain", after.filter((q) => q.method === "GET" && !q.path.includes("/signers/")).length === 2 && after.filter((q) => q.path.includes("/signers/")).length === 2, after);
}

// --- ensure wallets: 422 already-approved treated as success ---
{
	resetCm();
	cm.failApprovalsWith422 = true;
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("422 already approved treated as ok", r.status === 200 && r.data.wallets.evm && r.data.wallets.solana, r);
}

// --- ensure wallets: 409 on create → re-fetch wallet ---
{
	resetCm();
	// pre-create EVM wallet so create returns 409
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "cd".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("existing wallet reused", r.status === 200 && r.data.wallets.evm.address === "0x" + "cd".repeat(20), r);
	check("only solana created", cm.requests.filter((q) => q.method === "POST" && q.path === "").length === 1);
}

// --- ensure wallets: register failure surfaces crossmint error ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		if (String(url).endsWith("/signers") && init.method === "POST") {
			return jsonRes({ error: "bad", message: "nope" }, 400);
		}
		return realFetch(url, init);
	};
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	globalThis.fetch = realFetch;
	check("register 400 → 502 crossmint_error", r.status === 502 && r.data.error === "crossmint_error", r);
}

// --- ensure wallets: signer cap → evicts stale delegated device signer and retries registration ---
{
	resetCm();
	cm.signerLimit = 16;
	const stale = fakeDeviceLocator(0);
	const delegated = [{ type: "device", locator: stale, chains: { base: { status: "failed" } } }];
	for (let i = 1; i < 15; i++) {
		delegated.push({
			type: "device",
			locator: fakeDeviceLocator(i),
			chains: { base: { status: i === 1 ? "pending" : "success" } },
		});
	}
	cm.wallets.set(USER_LOCATOR_EVM, {
		address: "0x" + "ab".repeat(20),
		chainType: "evm",
		type: "smart",
		owner: "userId:tg_424242",
		config: { adminSigner: { type: "server", address: EVM_SERVER.address }, delegatedSigners: delegated },
	});
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"signer cap: evicts stale signer and registers new key",
		r.status === 200 && r.data.wallets.evm.status === "active" && r.data.wallets.solana.status === "active",
		r,
	);
	const deletes = cm.requests.filter((q) => q.method === "DELETE");
	check(
		"signer cap: exactly one signer removed (the failed one)",
		deletes.length === 1 && decodeURIComponent(deletes[0].path).endsWith(`/${USER_LOCATOR_EVM}/signers/${stale}`),
		deletes.map((q) => q.path),
	);
	check(
		"signer cap: delete carries chain=base and server approver",
		deletes[0] && deletes[0].query.chain === "base" && deletes[0].query.approver === EVM_SERVER_LOCATOR,
		deletes[0]?.query,
	);
	const regs = cm.requests.filter((q) => q.method === "POST" && q.path === `/${USER_LOCATOR_EVM}/signers`);
	check("signer cap: registration retried after eviction", regs.length === 2, regs.length);
	const remaining = cm.wallets.get(USER_LOCATOR_EVM).config.delegatedSigners;
	check(
		"signer cap: evicted signer gone, new device present, still 15",
		remaining.length === 15 && !remaining.some((s) => s.locator === stale) && remaining.some((s) => s.locator === DEVICE_LOCATOR),
		remaining.map((s) => s.locator),
	);
	check("signer cap: removal approval signed by server", cm.signatureChecks.some((c) => c.chainType === "evm" && c.sigOk));
}

// --- ensure wallets: solana signer cap → evicts failed device signer, delete without chain param ---
{
	resetCm();
	cm.signerLimit = 16;
	const stale = fakeDeviceLocator(3);
	const delegated = [];
	for (let i = 0; i < 15; i++) {
		delegated.push({ type: "device", locator: fakeDeviceLocator(i), status: i === 3 ? "cancelled" : "success" });
	}
	cm.wallets.set(USER_LOCATOR_SOL, {
		address: "So11111111111111111111111111111111111111112",
		chainType: "solana",
		type: "smart",
		owner: "userId:tg_424242",
		config: { adminSigner: { type: "server", address: SOL_SERVER.address }, delegatedSigners: delegated },
	});
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"solana signer cap: evicts failed signer and registers",
		r.status === 200 && r.data.wallets.solana.status === "active" && r.data.wallets.evm.status === "active",
		r,
	);
	const del = cm.requests.find((q) => q.method === "DELETE");
	check(
		"solana signer cap: delete has no chain, server approver, right signer",
		del &&
			decodeURIComponent(del.path).endsWith(`/${USER_LOCATOR_SOL}/signers/${stale}`) &&
			del.query.chain === undefined &&
			del.query.approver === SOL_SERVER_LOCATOR,
		del,
	);
	check("solana signer cap: removal approval signed by server", cm.signatureChecks.some((c) => c.chainType === "solana" && c.sigOk));
}

// --- ensure wallets: signer cap with failing removals → wallet_signer_limit (no pointless retries) ---
{
	resetCm();
	cm.signerLimit = 16;
	cm.removeTxStatus = "failed";
	const delegated = [];
	for (let i = 0; i < 15; i++) {
		delegated.push({ type: "device", locator: fakeDeviceLocator(i), chains: { base: { status: "pending" } } });
	}
	cm.wallets.set(USER_LOCATOR_EVM, {
		address: "0x" + "ab".repeat(20),
		chainType: "evm",
		type: "smart",
		owner: "userId:tg_424242",
		config: { adminSigner: { type: "server", address: EVM_SERVER.address }, delegatedSigners: delegated },
	});
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"failed removals → 502 wallet_signer_limit non-retryable",
		r.status === 502 && r.data.error === "wallet_signer_limit" && r.data.retryable === false,
		r,
	);
	const deletes = cm.requests.filter((q) => q.method === "DELETE");
	check("failed removals: tries 3 candidates", deletes.length === 3, deletes.length);
	check(
		"failed removals: new key registered only once",
		cm.requests.filter((q) => q.method === "POST" && q.path === `/${USER_LOCATOR_EVM}/signers`).length === 1,
	);
	check("failed removals: wallet still at cap in mock", cm.wallets.get(USER_LOCATOR_EVM).config.delegatedSigners.length === 15);
}

// --- ensure wallets: signer cap with no removable candidates → wallet_signer_limit ---
{
	resetCm();
	cm.signerLimit = 1;
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("cap with no removable signers → 502 wallet_signer_limit", r.status === 502 && r.data.error === "wallet_signer_limit", r);
	check("cap with no removable signers: no DELETE attempted", cm.requests.every((q) => q.method !== "DELETE"));
}

// --- ensure wallets: register 422 insufficient fee → 200 with solana needs_funding, then retry after top-up ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	let feeRejected = false;
	let blockFee = true;
	globalThis.fetch = async (url, init) => {
		if (String(url).endsWith("/signers") && init.method === "POST" && String(url).includes(USER_LOCATOR_SOL) && blockFee) {
			feeRejected = true;
			return jsonRes(
				{ error: "unprocessable", message: "Insufficient USDC balance to cover transaction fees. Required: 0.000955 USDC, available: 0.000000 USDC." },
				422,
			);
		}
		return realFetch(url, init);
	};
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	let retry;
	if (feeRejected) {
		check("register insufficient fee → 200", r.status === 200, r);
		check("solana needs_funding with address", r.data.wallets.solana.status === "needs_funding" && r.data.wallets.solana.address === "So11111111111111111111111111111111111111112", r.data.wallets.solana);
		check("solana funding asset + amount", r.data.wallets.solana.funding && r.data.wallets.solana.funding.asset === "USDC" && r.data.wallets.solana.funding.amount === "0.05", r.data.wallets.solana.funding);
		check("evm stays active while solana needs funding", r.data.wallets.evm.status === "active", r.data.wallets.evm);
		// user tops up: registration now succeeds and the wallet becomes active
		blockFee = false;
		retry = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
		check("after top-up retry → solana active", retry.status === 200 && retry.data.wallets.solana.status === "active" && !retry.data.wallets.solana.funding, retry);
		check("after top-up evm still active", retry.data.wallets.evm.status === "active", retry.data.wallets.evm);
	}
	globalThis.fetch = realFetch;
	check("register insufficient fee path exercised", feeRejected);
}

// --- ensure wallets: approve 422 insufficient fee → needs_funding with asset parsed from Crossmint message ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	let feeRejected = false;
	let blockFee = true;
	globalThis.fetch = async (url, init) => {
		if (String(url).includes(USER_LOCATOR_SOL) && url.endsWith("/approvals") && init.method === "POST" && blockFee) {
			feeRejected = true;
			return jsonRes(
				{ error: "unprocessable", message: "Insufficient SOL balance to cover transaction fees. Required: 0.0001 SOL, available: 0.000000 SOL." },
				422,
			);
		}
		return realFetch(url, init);
	};
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	if (feeRejected) {
		check("approve insufficient fee → 200 solana needs_funding", r.status === 200 && r.data.wallets.solana.status === "needs_funding", r);
		check("approve funding asset parsed from message", r.data.wallets.solana.funding && r.data.wallets.solana.funding.asset === "SOL" && r.data.wallets.solana.funding.amount === "0.05", r.data.wallets.solana.funding);
		blockFee = false;
		const retry = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
		check("approve after top-up retry → solana active", retry.status === 200 && retry.data.wallets.solana.status === "active", retry);
	}
	globalThis.fetch = realFetch;
	check("approve insufficient fee path exercised", feeRejected);
}

// --- ensure wallets: funding amount/asset overridable via env ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		if (String(url).endsWith("/signers") && init.method === "POST" && String(url).includes(USER_LOCATOR_SOL)) {
			return jsonRes(
				{ error: "unprocessable", message: "Insufficient SOL balance to cover transaction fees. Required: 0.0001 SOL, available: 0.000000 SOL." },
				422,
			);
		}
		return realFetch(url, init);
	};
	const r = await worker.fetch(
		new Request("https://auth.resu.finance/auth/v1/wallets/ensure", {
			method: "POST",
			headers: { "content-type": "application/json", Origin: "https://tg.resu.finance" },
			body: JSON.stringify({ initData: validInitData(), deviceSigner: device }),
		}),
		{ ...env, WALLET_FUNDING_AMOUNT: "0.1", WALLET_FUNDING_ASSET_SOLANA: "SOL" },
	);
	const body = await r.json();
	globalThis.fetch = realFetch;
	check("funding env override applies", r.status === 200 && body.wallets.solana.funding && body.wallets.solana.funding.amount === "0.1" && body.wallets.solana.funding.asset === "SOL", body.wallets?.solana);
}

// --- ensure wallets: 401 from Crossmint → crossmint_auth_error ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	globalThis.fetch = async () => jsonRes({ error: "unauthorized", message: "bad key" }, 401);
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	globalThis.fetch = realFetch;
	check("crossmint 401 → 502 crossmint_auth_error", r.status === 502 && r.data.error === "crossmint_auth_error", r);
}

// --- ensure wallets: 503 → crossmint_unavailable + retryable ---
{
	resetCm();
	const realFetch = globalThis.fetch;
	globalThis.fetch = async () => jsonRes({ error: "unavailable" }, 503);
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	globalThis.fetch = realFetch;
	check("crossmint 503 → 502 crossmint_unavailable retryable", r.status === 502 && r.data.error === "crossmint_unavailable" && r.data.retryable === true, r);
}

// --- ensure wallets: failed signer status → wallet_setup_failed ---
{
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR, chains: { base: { id: "x", status: "failed" } } });
	// let solana succeed quickly? It will register/pending/approve; evm fails immediately.
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("failed signer → 502 wallet_setup_failed", r.status === 502 && r.data.error === "wallet_setup_failed", r);

	// solana cancelled
	resetCm();
	cm.wallets.set(USER_LOCATOR_SOL, { address: "So11111111111111111111111111111111111111112", chainType: "solana", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_SOL}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR, transaction: { id: "y", status: "cancelled" } });
	const r2 = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("cancelled solana tx → 502 wallet_setup_failed", r2.status === 502 && r2.data.error === "wallet_setup_failed", r2);
}

// --- ensure wallets: invalid input ---
{
	// let the parallel EVM setup from the previous (failing Solana) case finish
	await new Promise((r) => realSetTimeout(r, 300));
	resetCm();
	const noInit = await call("POST", "/auth/v1/wallets/ensure", { deviceSigner: device });
	check("ensure without initData → 401", noInit.status === 401 && noInit.data.error === "invalid_init_data");
	const badInit = await call("POST", "/auth/v1/wallets/ensure", { initData: "user=%7B%7D&hash=" + "0".repeat(64), deviceSigner: device });
	check("ensure bad initData → 401", badInit.status === 401 && badInit.data.error === "invalid_init_data");
	const badDev = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: { publicKey: { x: "0x12", y: "0x34" } } });
	check("ensure bad device key → 400 invalid_device_signer", badDev.status === 400 && badDev.data.error === "invalid_device_signer", badDev);
	const noDev = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData() });
	check("ensure missing device key → 400", noDev.status === 400 && noDev.data.error === "invalid_device_signer");
	check("no crossmint calls on invalid input", cm.requests.length === 0, cm.requests);
}

// --- ensure wallets: auth-only signer status (device approval pending, server signer not listed) does not stall ---
{
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, {
		type: "device",
		locator: DEVICE_LOCATOR,
		chains: { base: { id: "z", status: "awaiting-approval", approvals: { pending: [{ signer: { locator: "server:0x0000000000000000000000000000000000000000" }, message: "0x01" }] } } },
	});
	// Solana will complete normally; EVM op has no entry for our server signer → the
	// existing signer can never be approved here, so it fails fast with 409
	// signer_not_ready (client then tries another device key).
	const realNow = Date.now;
	let fakeOffset = 0;
	Date.now = () => realNow() + (fakeOffset += 1000);
	let r;
	try {
		r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	} finally {
		Date.now = realNow;
	}
	check("existing unapprovable signer → 409 signer_not_ready", r.status === 409 && r.data.error === "signer_not_ready" && r.data.retryable === false, r);
	check("did not submit foreign approval", !cm.requests.some((q) => q.method === "POST" && q.path.endsWith("/approvals") && q.path.includes(USER_LOCATOR_EVM)));
}

// --- ensure wallets: existing pending signer without an actionable op fails fast ---
{
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, {
		type: "device",
		locator: DEVICE_LOCATOR,
		chains: { base: { status: "pending" } },
	});
	const started = Date.now();
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("existing pending signer (no op) → 409 signer_not_ready", r.status === 409 && r.data.error === "signer_not_ready", r);
	check("fails fast (well under the 40 s poll timeout)", Date.now() - started < 5000, Date.now() - started);

	// Signer with an unrecognised status shape (missing chain entry) also fails fast.
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, {
		type: "device",
		locator: DEVICE_LOCATOR,
		chains: { polygon: { status: "success" } },
	});
	const r2 = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check("existing signer without base chain entry → 409 signer_not_ready", r2.status === 409 && r2.data.error === "signer_not_ready", r2);
}

// --- ensure wallets: installed signer shapes without per-chain entries are active ---
{
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.wallets.set(USER_LOCATOR_SOL, { address: "So11111111111111111111111111111111111111112", chainType: "solana", type: "smart", owner: "userId:tg_424242" });
	// GET signer for an approved EVM signer may omit `chains` entirely.
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR });
	cm.signers.set(`${USER_LOCATOR_SOL}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR });
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"signer without chains field → accepted as active",
		r.status === 200 && r.data.wallets && r.data.wallets.evm && r.data.wallets.evm.status === "active" && r.data.wallets.solana && r.data.wallets.solana.status === "active",
		r,
	);

	// Legacy list-style `chains` array keeps working too.
	resetCm();
	cm.wallets.set(USER_LOCATOR_EVM, { address: "0x" + "ab".repeat(20), chainType: "evm", type: "smart", owner: "userId:tg_424242" });
	cm.wallets.set(USER_LOCATOR_SOL, { address: "So11111111111111111111111111111111111111112", chainType: "solana", type: "smart", owner: "userId:tg_424242" });
	cm.signers.set(`${USER_LOCATOR_EVM}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR, chains: [{ chain: "base", status: "success" }] });
	cm.signers.set(`${USER_LOCATOR_SOL}|${DEVICE_LOCATOR}`, { type: "device", locator: DEVICE_LOCATOR, status: "success" });
	const r2 = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"chains array shape → accepted as active",
		r2.status === 200 && r2.data.wallets && r2.data.wallets.evm && r2.data.wallets.evm.status === "active",
		r2,
	);
}

// --- ensure wallets: brand-new wallet whose embedded signer needs approval ---
{
	resetCm();
	cm.createWalletSignerPending = true;
	const r = await call("POST", "/auth/v1/wallets/ensure", { initData: validInitData(), deviceSigner: device });
	check(
		"new wallet with pending embedded signer → approved and active",
		r.status === 200 && r.data.wallets && r.data.wallets.evm && r.data.wallets.evm.status === "active" && r.data.wallets.solana && r.data.wallets.solana.status === "active",
		r,
	);
	check(
		"new wallet signer approval submitted",
		cm.requests.some((q) => q.method === "POST" && q.path.endsWith("/approvals")),
		cm.requests,
	);
}

globalThis.setTimeout = realSetTimeout;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
