import React from "react";
import { useCrossmint } from "@crossmint/client-sdk-react-ui";
import {
	AuthApiError,
	authApi,
	authApiConfigured,
	type AuthSession,
	type AuthUser,
} from "../lib/authApi.ts";
import { tg } from "../lib/telegram.ts";

const REFRESH_EARLY_MS = 60_000;
const RETRY_AFTER_NETWORK_MS = 30_000;

export type TelegramAuthState = {
	/** Access JWT accepted by Crossmint as a custom token, or null. */
	jwt: string | null;
	user: AuthUser | null;
	status: "loading" | "logged-in" | "logged-out";
	/** Re-authenticates with the Telegram initData currently available. */
	login: () => void;
	logout: () => Promise<void>;
};

const TelegramAuthContext = React.createContext<TelegramAuthState | null>(null);

export function useTelegramAuth(): TelegramAuthState {
	const ctx = React.useContext(TelegramAuthContext);
	if (!ctx) throw new Error("useTelegramAuth must be used within TelegramAuthProvider");
	return ctx;
}

function currentInitData(): string {
	return tg()?.initData?.trim() ?? "";
}

// Telegram Mini App auth backed by our Cloudflare Worker (auth-worker/).
// The worker validates Telegram WebApp initData and hands back a Crossmint
// custom JWT, which we pass to the SDK via setJwt. There is no stored session:
// inside Telegram the initData itself is the credential, and the token is
// renewed before it expires by re-posting the same initData.
export function TelegramAuthProvider({ children }: { children: React.ReactNode }) {
	const { setJwt } = useCrossmint();

	const [session, setSession] = React.useState<AuthSession | null>(null);
	const [status, setStatus] = React.useState<TelegramAuthState["status"]>("loading");

	const sessionRef = React.useRef<AuthSession | null>(null);
	sessionRef.current = session;
	const timerRef = React.useRef<number | null>(null);
	const requestRef = React.useRef(0);
	const mountedRef = React.useRef(true);

	React.useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Keep the Crossmint SDK in sync with our access token.
	React.useEffect(() => {
		setJwt(session?.jwt ?? undefined);
	}, [session?.jwt, setJwt]);

	const clearTimer = React.useCallback(() => {
		if (timerRef.current !== null) {
			window.clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, []);

	const login = React.useCallback(() => {
		const initData = currentInitData();
		if (!authApiConfigured() || !initData) {
			requestRef.current += 1;
			setSession(null);
			setStatus("logged-out");
			return;
		}
		const req = ++requestRef.current;
		setStatus((prev) => (prev === "logged-in" ? prev : "loading"));
		void authApi.telegramLogin(initData).then(
			(next) => {
				if (!mountedRef.current || requestRef.current !== req) return;
				setSession(next);
				setStatus("logged-in");
			},
			(error: unknown) => {
				if (!mountedRef.current || requestRef.current !== req) return;
				if (error instanceof AuthApiError && error.status === 401) {
					setSession(null);
					setStatus("logged-out");
					return;
				}
				if (sessionRef.current === null) {
					setStatus("logged-out");
					return;
				}
				// Network blip during renewal: keep the current token and retry later.
				setSession((s) =>
					s
						? { ...s, expiresAt: Date.now() + RETRY_AFTER_NETWORK_MS + REFRESH_EARLY_MS }
						: s,
				);
			},
		);
	}, []);

	// Auto-renew shortly before the access token expires.
	React.useEffect(() => {
		clearTimer();
		if (!session) return;
		const delay = Math.max(5_000, session.expiresAt - Date.now() - REFRESH_EARLY_MS);
		timerRef.current = window.setTimeout(() => {
			timerRef.current = null;
			login();
		}, delay);
		return clearTimer;
	}, [session, login, clearTimer]);

	// Sign in with the Telegram initData on boot.
	React.useEffect(() => {
		login();
	}, [login]);

	const logout = React.useCallback(async () => {
		requestRef.current += 1;
		setSession(null);
		setStatus("logged-out");
	}, []);

	const value = React.useMemo<TelegramAuthState>(
		() => ({
			jwt: session?.jwt ?? null,
			user: session?.user ?? null,
			status,
			login,
			logout,
		}),
		[session, status, login, logout],
	);

	return <TelegramAuthContext.Provider value={value}>{children}</TelegramAuthContext.Provider>;
}
