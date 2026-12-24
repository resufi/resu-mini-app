#!/usr/bin/env node
// Generates an RSA-2048 keypair for signing Crossmint BYOA JWTs (RS256).
//
//   node scripts/gen-jwt-keys.mjs            # print values (base64 PKCS8 / SPKI + kid)
//   node scripts/gen-jwt-keys.mjs --write    # also write them into .dev.vars (local dev, chmod 600)
//
// The other worker secrets are not generated here:
//   TELEGRAM_BOT_TOKEN            — from @BotFather
//   CROSSMINT_SERVER_API_KEY      — Crossmint Console → API Keys (sk_..., server side)
//   CROSSMINT_SERVER_SIGNER_SECRET — Crossmint Console → server signer secret (64 hex or xmsk1_ + 64 hex)
//
// Never commit or paste the private key anywhere public.

import { generateKeyPairSync, createHash } from "node:crypto";
import { writeFileSync, existsSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
	publicKeyEncoding: { type: "spki", format: "der" },
	privateKeyEncoding: { type: "pkcs8", format: "der" },
});

const privB64 = privateKey.toString("base64");
const pubB64 = publicKey.toString("base64");
const kid = "resu-auth-1";

console.log("JWT_KID=" + kid);
console.log("JWT_PRIVATE_KEY=" + privB64);
console.log("JWT_PUBLIC_KEY=" + pubB64);
console.log("");
console.log("Set as worker secrets:");
console.log("  printf '%s' '<value>' | npx wrangler secret put JWT_PRIVATE_KEY");
console.log("  printf '%s' '<value>' | npx wrangler secret put JWT_PUBLIC_KEY");
console.log("  printf '%s' '<bot-token>' | npx wrangler secret put TELEGRAM_BOT_TOKEN");
console.log("  printf '%s' '<sk_...>' | npx wrangler secret put CROSSMINT_SERVER_API_KEY");
console.log("  printf '%s' '<server-signer-secret>' | npx wrangler secret put CROSSMINT_SERVER_SIGNER_SECRET");

if (process.argv.includes("--write")) {
	const target = resolve(root, ".dev.vars");
	if (existsSync(target)) {
		console.error(`\nRefusing to overwrite existing ${target}. Delete it first if you really want to regenerate.`);
		process.exit(1);
	}
	const lines = [
		`JWT_KID=${kid}`,
		`JWT_PRIVATE_KEY=${privB64}`,
		`JWT_PUBLIC_KEY=${pubB64}`,
		`TELEGRAM_BOT_TOKEN=`,
		`CROSSMINT_SERVER_API_KEY=`,
		`CROSSMINT_SERVER_SIGNER_SECRET=`,
		`CROSSMINT_ENVIRONMENT=production`,
		`ALLOWED_ORIGINS=http://localhost:5173`,
	];
	writeFileSync(target, lines.join("\n") + "\n", { mode: 0o600 });
	chmodSync(target, 0o600);
	console.log(`\nWrote ${target} (chmod 600). It is gitignored; fill in TELEGRAM_BOT_TOKEN, CROSSMINT_SERVER_API_KEY and CROSSMINT_SERVER_SIGNER_SECRET.`);
}

// fingerprint to compare keys across environments
const fp = createHash("sha256").update(publicKey).digest("hex").slice(0, 12);
console.error(`\npublic key fingerprint: ${fp}`);
