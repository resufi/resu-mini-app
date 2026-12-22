import { useCallback, useEffect, useRef, useState } from "react";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import {
	connectStandard,
	disconnectStandard,
	findInstalled,
	isMobile,
	restoreStandard,
	signAndSendStandard,
	watchInstalled,
	WALLETS,
	type WalletDef,
	type WalletId,
} from "../lib/wallets.ts";
import {
	connectWalletConnect,
	restoreWalletConnect,
	type WcSession,
} from "../lib/walletconnect.ts";
import { preflight } from "../lib/solanaTx.ts";
import { rememberAddress } from "../lib/addressMemory.ts";
import { t } from "../i18n/index.ts";
import { TON_ONLY } from "../lib/telegram.ts";
import { useWalletAuthContext, type WalletAuthContextValue } from "../providers/WalletAuthProvider.tsx";

const STORAGE_KEY = "resu:solana-wallet";

export type WalletEntry = WalletDef & { installed: boolean };

const TRANSIENT_AUTH_STATUSES = new Set<WalletAuthContextValue["status"]>([
	"initial",
	"waiting-ton-wallet",
	"unlocking",
]);

export function useSolanaWallet() {
	const telegram = TON_ONLY;
	const auth = useWalletAuthContext();
	const [tick, setTick] = useState(0);
	const [standard, setStandard] = useState<{ wallet: Wallet; account: WalletAccount } | null>(null);
	const [wc, setWc] = useState<WcSession | null>(null);
	const [connecting, setConnecting] = useState<WalletId | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => watchInstalled(() => setTick((t) => t + 1)), []);

	// A reload must not cost the connection. Wallet-standard wallets can be
	// re-authorized silently, and WalletConnect keeps its session in storage;
	// restore once per remembered id and stay disconnected on any failure.
	const attempted = useRef<WalletId | null>(null);

	useEffect(() => {
		if (telegram) return;
		let remembered: string | null = null;
		try {
			remembered = localStorage.getItem(STORAGE_KEY);
		} catch {
		}
		const id = remembered as WalletId | null;
		if (!id || attempted.current === id) return;

		if (id === "walletconnect") {
			attempted.current = id;
			void restoreWalletConnect()
				.then((s) => {
					if (s) setWc(s);
				})
				.catch(() => undefined);
			return;
		}

		// Injected wallets may register after mount; retry as they appear.
		const def = WALLETS.find((w) => w.id === id);
		const installed = def ? findInstalled(def) : null;
		if (!installed) return;

		attempted.current = id;
		void restoreStandard(installed)
			.then((account) => {
				if (account) setStandard({ wallet: installed, account });
			})
			.catch(() => undefined);
	}, [tick, telegram]);

	const entries: WalletEntry[] = WALLETS.map((def) => ({
		...def,
		installed: def.id === "walletconnect" ? true : findInstalled(def) !== null,
	}));
	void tick;

	const embeddedAddress = auth.status === "authorized" ? auth.solanaAddress : null;
	const address = telegram ? embeddedAddress : (standard?.account.address ?? wc?.address ?? null);

	useEffect(() => {
		if (address) rememberAddress("solana", address);
	}, [address]);

	const connect = useCallback(async (id: WalletId) => {
		if (TON_ONLY) return;
		const def = WALLETS.find((w) => w.id === id)!;
		setConnecting(id);
		setError(null);
		try {
			if (id === "walletconnect") {
				setWc(await connectWalletConnect());
			} else {
				const installed = findInstalled(def);
				if (!installed) {
					const url = isMobile() && def.deepLink
						? def.deepLink(window.location.href)
						: def.installUrl;
					if (url) window.open(url, "_blank", "noopener");
					return;
				}
				setStandard({ wallet: installed, account: await connectStandard(installed) });
			}
			try {
				localStorage.setItem(STORAGE_KEY, id);
			} catch {
			}
		} catch (e) {
			const msg = e instanceof Error ? e.message : t("Could not connect");

			setError(/reject|denied|cancel|closed/i.test(msg) ? null : msg);
		} finally {
			setConnecting(null);
		}
	}, []);

	const disconnect = useCallback(async () => {
		if (TON_ONLY) return;
		if (standard) await disconnectStandard(standard.wallet).catch(() => undefined);
		if (wc) await wc.disconnect().catch(() => undefined);
		setStandard(null);
		setWc(null);
		rememberAddress("solana", null);
		try {
			localStorage.removeItem(STORAGE_KEY);
		} catch {
		}
	}, [standard, wc]);

	const signAndSend = useCallback(
		async (transaction: Uint8Array): Promise<string> => {
			if (!wc && !standard) throw new Error("Wallet not connected");

			// Simulate on our side first. When the wallet's own simulation fails it
			// shows a "this dApp may be malicious" screen; catching it here turns
			// that into a readable error. A network hiccup must not block the send -
			// only a real simulation failure does.
			try {
				await preflight(transaction);
			} catch (e) {
				if (e instanceof Error && e.message.startsWith("Transaction would fail")) {
					throw e;
				}
			}

			if (wc) return wc.signAndSend(transaction);
			if (standard) {
				const sig = await signAndSendStandard(
					standard.wallet,
					standard.account,
					transaction,
				);
				return bs58(sig);
			}
			throw new Error("Wallet not connected");
		},
		[standard, wc],
	);

	const embeddedConnect = useCallback(async () => {
		if (auth.status === "unauthorized") {
			await auth.openAuthModal();
		} else if (auth.status === "error") {
			await auth.retry();
		}
	}, [auth]);

	const embeddedDisconnect = useCallback(async () => {
		if (auth.status === "authorized") {
			await auth.logout();
		}
	}, [auth]);

	const embeddedSignAndSend = useCallback(
		async (transaction: Uint8Array): Promise<string> => {
			if (auth.status !== "authorized") {
				throw new Error(t("Wallet is not connected"));
			}
			return auth.solanaSignAndSend(transaction);
		},
		[auth],
	);

	const remembered = (() => {
		try {
			return localStorage.getItem(STORAGE_KEY) as WalletId | null;
		} catch {
			return null;
		}
	})();

	if (telegram) {
		const authorized = auth.status === "authorized";
		return {
			entries: [] as WalletEntry[],
			address: embeddedAddress,
			connecting: TRANSIENT_AUTH_STATUSES.has(auth.status) ? "embedded" : null,
			error: auth.status === "error" ? auth.error.message : null,
			remembered: authorized ? "embedded" : null,
			connect: embeddedConnect,
			disconnect: embeddedDisconnect,
			signAndSend: embeddedSignAndSend,
		};
	}

	return { entries, address, connecting, error, remembered, connect, disconnect, signAndSend };
}

function bs58(bytes: Uint8Array): string {
	const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
	let n = 0n;
	for (const b of bytes) n = n * 256n + BigInt(b);
	let out = "";
	while (n > 0n) {
		out = ALPHABET[Number(n % 58n)] + out;
		n /= 58n;
	}
	for (const b of bytes) {
		if (b !== 0) break;
		out = "1" + out;
	}
	return out;
}
