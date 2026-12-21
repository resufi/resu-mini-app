import { env } from "./env.ts";
import type { Eip1193 } from "./evmWallets.ts";

export const projectId = () => env("VITE_WALLETCONNECT_PROJECT_ID");

export type EvmWcSession = {
	address: string;
	/** The chain the wallet actually approved, taken from the session - not from
	 * an `eth_chainId` RPC, which on UniversalProvider returns an unset default. */
	chainId: number;
	provider: Eip1193;
	disconnect: () => Promise<void>;
};

export async function connectEvmWalletConnect(chainId: number): Promise<EvmWcSession> {
	const id = projectId();
	if (!id) {
		throw new Error(
			"WalletConnect is not configured: VITE_WALLETCONNECT_PROJECT_ID is missing.",
		);
	}

	const [{ default: UniversalProvider }, { WalletConnectModal }] = await Promise.all([
		import("@walletconnect/universal-provider"),
		import("@walletconnect/modal"),
	]);

	const provider = await UniversalProvider.init({
		projectId: id,
		metadata: {
			name: "Resu",
			description: "Staking where you pick your place in the loss queue",
			url: globalThis.location?.origin ?? "https://app.resu.finance",
			icons: [`${globalThis.location?.origin ?? ""}/icon-1024.png`],
		},
	});
	const chain = `eip155:${chainId}`;

	// UniversalProvider restores the last session from storage on init. A
	// session approved on another chain cannot serve this one - every request
	// fails with "request() chainId: eip155:<id>" - so drop it and let the
	// wallet approve a fresh one for the chain we actually need.
	const stored = provider.session?.namespaces?.eip155?.accounts ?? [];
	if (stored.length > 0 && !stored.some((a) => a.split(":")[1] === String(chainId))) {
		await provider.disconnect().catch(() => undefined);
	}

	const modal = new WalletConnectModal({ projectId: id, chains: [chain] });
	const onUri = (uri: string) => void modal.openModal({ uri });
	provider.on("display_uri", onUri);

	let cancelled = false;
	let wasOpen = false;
	let onCancel: (e: Error) => void = () => {};
	const closed = new Promise<never>((_, reject) => {
		onCancel = reject;
	});
	const unsubscribe = modal.subscribeModal((s: { open: boolean }) => {
		if (s.open) wasOpen = true;
		else if (wasOpen) {
			cancelled = true;
			onCancel(new Error("Connection cancelled"));
		}
	});

	try {
		await Promise.race([provider.connect({
			optionalNamespaces: {
				eip155: {
					chains: [chain],
					methods: [
						"eth_sendTransaction",
						"personal_sign",
						"wallet_switchEthereumChain",
						"wallet_addEthereumChain",
					],
					events: ["accountsChanged", "chainChanged"],
				},
			},
		}), closed]);
	} finally {
		provider.removeListener("display_uri", onUri);
		unsubscribe();
		modal.closeModal();
	}

	const onTarget = (list: string[]) =>
		list.find((a) => a.split(":")[1] === String(chainId));

	// Wallets may approve a subset of the requested namespaces. If the session
	// has no account on the target chain, request a switch: WalletKit wallets
	// answer with a session_update that adds the chain's accounts, and
	// UniversalProvider also pins its default chain to it.
	if (!onTarget(provider.session?.namespaces?.eip155?.accounts ?? [])) {
		try {
			await provider.request({
				method: "wallet_switchEthereumChain",
				params: [{ chainId: `0x${chainId.toString(16)}` }],
			});
		} catch {
			/* fall through - the caller reports the wallet's actual chain */
		}
	}

	const accounts = provider.session?.namespaces?.eip155?.accounts ?? [];

	// A CAIP-10 account is "eip155:<chainId>:<address>". Prefer an account on
	// the chain we asked for; read the address and the chain from it.
	const chosen = onTarget(accounts) ?? accounts[0];
	const parts = chosen?.split(":") ?? [];
	const address = parts.length === 3 ? parts[2] : null;
	const sessionChainId = parts.length === 3 ? Number(parts[1]) : NaN;
	if (!address) {
		throw new Error(cancelled ? "Connection cancelled" : "The wallet returned no address");
	}

	// Pin the default chain so eth_chainId / eth_sendTransaction route to it rather
	// than to UniversalProvider's unset default (which otherwise reports chain 1).
	const resolvedChainId = Number.isFinite(sessionChainId) ? sessionChainId : chainId;
	try {
		provider.setDefaultChain(`eip155:${resolvedChainId}`);
	} catch {
		/* older provider without setDefaultChain - session is single-chain anyway */
	}

	return {
		address,
		chainId: resolvedChainId,
		provider: provider as unknown as Eip1193,
		disconnect: async () => {
			await provider.disconnect().catch(() => undefined);
		},
	};
}

/**
 * Rebuild a WalletConnect session from the one UniversalProvider keeps in
 * storage, without opening the modal. Returns null when there is nothing to
 * restore - the caller stays disconnected and can still connect by hand.
 */
export async function restoreEvmWalletConnect(): Promise<EvmWcSession | null> {
	const id = projectId();
	if (!id) return null;

	const { default: UniversalProvider } = await import("@walletconnect/universal-provider");

	let provider: InstanceType<typeof UniversalProvider>;
	try {
		provider = await UniversalProvider.init({
			projectId: id,
			metadata: {
				name: "Resu",
				description: "Staking where you pick your place in the loss queue",
				url: globalThis.location?.origin ?? "https://app.resu.finance",
				icons: [`${globalThis.location?.origin ?? ""}/icon-1024.png`],
			},
		});
	} catch {
		return null;
	}

	// A CAIP-10 account is "eip155:<chainId>:<address>". The session may have
	// been approved on a chain other than the one open now; restore it anyway
	// and let the wrong-chain banner offer the switch, so a reload never
	// silently loses the connection.
	const accounts = provider.session?.namespaces?.eip155?.accounts ?? [];
	const parts = accounts[0]?.split(":") ?? [];
	const address = parts.length === 3 ? parts[2] : null;
	const sessionChainId = parts.length === 3 ? Number(parts[1]) : NaN;
	if (!address || !Number.isFinite(sessionChainId)) return null;

	try {
		provider.setDefaultChain(`eip155:${sessionChainId}`);
	} catch {
		/* older provider without setDefaultChain - session is single-chain anyway */
	}

	return {
		address,
		chainId: sessionChainId,
		provider: provider as unknown as Eip1193,
		disconnect: async () => {
			await provider.disconnect().catch(() => undefined);
		},
	};
}
