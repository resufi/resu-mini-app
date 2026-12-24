import { env } from "./env.ts";

export type AuthUser = {
	id: string;
	username?: string;
	firstName?: string;
};

/** Session returned by the auth worker after validating Telegram initData. */
export type AuthSession = {
	jwt: string;
	/** Access token expiry, ms since epoch. */
	expiresAt: number;
	user: AuthUser;
};

/** What the user has to send to a wallet that cannot pay its own network fee yet. */
export type WalletFunding = {
	/** Fee token required on this chain, e.g. "USDC" on Solana or "ETH" on EVM. */
	asset: string;
	/** Suggested top-up amount in human units, e.g. "0.05". */
	amount: string;
};

export type WalletInfo = {
	chainType: "evm" | "solana";
	address: string;
	locator: string;
	/**
	 * "active": the device signer is enabled and the wallet can sign.
	 * "needs_funding": the wallet exists and can receive funds, but activation
	 * waits until the wallet holds the network fee token.
	 * Older workers omit this field; treat it as "active".
	 */
	status?: "active" | "needs_funding";
	funding?: WalletFunding;
};

export type EnsureWalletsResult = {
	wallets: { evm: WalletInfo; solana: WalletInfo };
};

export class AuthApiError extends Error {
	code: string;
	status: number;
	retryable: boolean;

	constructor(code: string, message: string, status = 0, retryable = false) {
		super(message);
		this.name = "AuthApiError";
		this.code = code;
		this.status = status;
		this.retryable = retryable;
	}
}

const REQUEST_TIMEOUT_MS = 20_000;
// The worker polls Crossmint for up to 40 s per chain while enabling wallets.
const ENSURE_WALLETS_TIMEOUT_MS = 90_000;

export function authApiConfigured(): boolean {
	return Boolean(env("VITE_AUTH_API_URL"));
}

function endpoint(path: string): string {
	const base = env("VITE_AUTH_API_URL");
	if (!base) {
		throw new AuthApiError("unavailable", "Auth service is not configured.");
	}
	return `${base.replace(/\/+$/, "")}${path}`;
}

async function request<T>(path: string, body: unknown, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
	const url = endpoint(path);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let res: Response;
	try {
		res = await fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
			signal: controller.signal,
		});
	} catch {
		throw new AuthApiError("network", "Could not reach the server.", 0, true);
	} finally {
		clearTimeout(timer);
	}

	let data: unknown = null;
	try {
		data = await res.json();
	} catch {
		// Non-JSON error page (e.g. Cloudflare 5xx).
	}
	const obj = (data ?? {}) as Record<string, unknown>;

	if (!res.ok) {
		const code = typeof obj.error === "string" ? obj.error : "server_error";
		const message = typeof obj.message === "string" ? obj.message : `HTTP ${res.status}`;
		const retryable = obj.retryable === true || res.status >= 500;
		throw new AuthApiError(code, message, res.status, retryable);
	}
	return data as T;
}

export const authApi = {
	telegramLogin(initData: string): Promise<AuthSession> {
		return request("/auth/v1/telegram", { initData });
	},
	ensureWallets(
		initData: string,
		deviceSigner: { publicKey: { x: string; y: string }; name?: string },
	): Promise<EnsureWalletsResult> {
		return request("/auth/v1/wallets/ensure", { initData, deviceSigner }, ENSURE_WALLETS_TIMEOUT_MS);
	},
};
