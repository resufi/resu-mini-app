// Stand-in for @crossmint/client-sdk-react-ui in the jsdom smoke bundle.
// The real SDK expects a browser wallet/iframe environment and is far too large
// to inline into the single-file smoke IIFE; the smoke test only checks that
// the shell renders before any wallet session exists.
import type * as React from 'react';

export function CrossmintProvider({ children }: { apiKey: string; children: React.ReactNode }) {
	return <>{children}</>;
}

export function CrossmintAuthProvider({
	children,
}: {
	loginMethods?: string[];
	children: React.ReactNode;
}) {
	return <>{children}</>;
}

export function CrossmintWalletProvider({ children }: { children: React.ReactNode }) {
	return <>{children}</>;
}

export function CrossmintWalletBaseProvider({
	children,
}: {
	children: React.ReactNode;
	deviceSignerKeyStorage?: unknown;
}) {
	return <>{children}</>;
}

export function useCrossmint() {
	return {
		crossmint: {},
		setJwt: (_jwt: string | undefined) => undefined,
	};
}

export function useCrossmintAuth() {
	return {
		status: 'logged-out' as const,
		jwt: undefined,
		user: undefined,
		login: () => undefined,
		logout: async () => undefined,
		getUser: async () => undefined,
		loginMethods: ['telegram'],
	};
}

export function useWallet() {
	return {
		wallet: undefined,
		status: 'not-loaded' as const,
		error: null,
		getWallet: async () => undefined,
		createWallet: async () => undefined,
		createDeviceSigner: async () => undefined,
	};
}

export class EVMWallet {
	static from(): never {
		throw new Error('Crossmint stub: EVMWallet is unavailable in the smoke test');
	}
}

export class SolanaWallet {
	static from(): never {
		throw new Error('Crossmint stub: SolanaWallet is unavailable in the smoke test');
	}
}
