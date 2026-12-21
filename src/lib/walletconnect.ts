import { env } from "./env.ts";
import { solanaDeployment } from "./solana.ts";

const CHAIN = {
	mainnet: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
	devnet: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
} as const;

const chainId = () =>
	solanaDeployment.network === "mainnet" ? CHAIN.mainnet : CHAIN.devnet;

export const projectId = () => env("VITE_WALLETCONNECT_PROJECT_ID");

export type WcSession = {
	address: string;
	signAndSend: (transaction: Uint8Array) => Promise<string>;
	disconnect: () => Promise<void>;
};

let cached: { provider: unknown } | null = null;

const metadata = () => ({
	name: "Resu",
	description: "Staking where you pick your place in the loss queue",
	url: window.location.origin,
	icons: [`${window.location.origin}/icon.png`],
});

/** Reuse the provider this tab already has, or init one. UniversalProvider
 * restores the session it stored on the last visit during `init`. */
async function initProvider(id: string) {
	const { default: UniversalProvider } = await import("@walletconnect/universal-provider");
	const provider =
		(cached?.provider as InstanceType<typeof UniversalProvider> | undefined) ??
		(await UniversalProvider.init({ projectId: id, metadata: metadata() }));
	cached = { provider };
	return provider;
}

type SessionNamespaces = {
	solana?: { accounts?: readonly string[]; methods?: readonly string[] };
};

type Provider = {
	session?: { namespaces?: SessionNamespaces } | null;
	request: (args: { method: string; params?: unknown }, chain?: string) => Promise<unknown>;
	disconnect: () => Promise<void>;
};

function makeSession(provider: Provider, chain: string): WcSession | null {
	const ns = provider.session?.namespaces?.solana;
	const accounts = ns?.accounts ?? [];
	if (accounts.length === 0) return null;

	// A CAIP-10 account is "solana:<chain>:<address>".
	const address = accounts[0].split(":").pop()!;
	const methods = ns?.methods ?? [];

	return {
		address,
		async signAndSend(transaction: Uint8Array): Promise<string> {
			const encoded = btoa(String.fromCharCode(...transaction));
			if (methods.includes("solana_signAndSendTransaction")) {
				const res = (await provider.request(
					{ method: "solana_signAndSendTransaction", params: { transaction: encoded } },
					chain,
				)) as { signature: string };
				return res.signature;
			}

			const res = (await provider.request(
				{ method: "solana_signTransaction", params: { transaction: encoded } },
				chain,
			)) as { transaction?: string; signature?: string };
			if (res.signature) return res.signature;
			throw new Error("The wallet does not support sending transactions");
		},
		async disconnect() {
			await provider.disconnect().catch(() => undefined);
			cached = null;
		},
	};
}

export async function connectWalletConnect(): Promise<WcSession> {
	const id = projectId();
	if (!id) {
		throw new Error(
			"WalletConnect is not configured: VITE_WALLETCONNECT_PROJECT_ID is required " +
				"(free at dashboard.reown.com)",
		);
	}

	const [{ WalletConnectModal }] = await Promise.all([
		import("@walletconnect/modal"),
	]);

	const provider = await initProvider(id);

	const chain = chainId();

	const modal = new WalletConnectModal({
		projectId: id,
		chains: [chain],

		explorerRecommendedWalletIds: undefined,
	});

	const onUri = (uri: string) => {
		void modal.openModal({ uri });
	};
	provider.on("display_uri", onUri);

	let cancelled = false;
	let wasOpen = false;
	let onCancel: (e: Error) => void = () => {};
	const closed = new Promise<never>((_, reject) => {
		onCancel = reject;
	});
	const unsubscribe = modal.subscribeModal((state: { open: boolean }) => {
		if (state.open) wasOpen = true;
		else if (wasOpen) {
			cancelled = true;
			onCancel(new Error("Connection cancelled"));
		}
	});

	let session;
	try {
		session = await Promise.race([provider.connect({
			optionalNamespaces: {
				solana: {
					chains: [chain],

					methods: ["solana_signAndSendTransaction", "solana_signTransaction"],
					events: [],
				},
			},
		}), closed]);
	} finally {
		provider.removeListener("display_uri", onUri);
		unsubscribe();
		modal.closeModal();
	}

	if (cancelled && !session) throw new Error("Connection cancelled");

	const built = makeSession(provider as unknown as Provider, chain);
	if (!built) throw new Error("The wallet returned no accounts");
	return built;
}

/**
 * Rebuild a Solana WalletConnect session from the one the provider keeps in
 * storage, without opening the modal. Null when nothing is saved.
 */
export async function restoreWalletConnect(): Promise<WcSession | null> {
	const id = projectId();
	if (!id) return null;

	try {
		const provider = await initProvider(id);
		return makeSession(provider as unknown as Provider, chainId());
	} catch {
		return null;
	}
}
